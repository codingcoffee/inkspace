package inkspace

import (
	"bufio"
	"crypto/sha1"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// A minimal RFC 6455 server: binary messages, fragmentation, ping/pong and the
// closing handshake. No extensions or subprotocols, which the inkspace provider
// doesn't use.

const (
	opContinuation = 0x0
	opBinary       = 0x2
	opClose        = 0x8
	opPing         = 0x9
	opPong         = 0xA

	websocketGUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
	sendQueue     = 1024 // frames a connection may have waiting before it is dropped
	writeTimeout  = 10 * time.Second
	closeTimeout  = 3 * time.Second
)

var (
	errPeerClosed = errors.New("peer closed the connection")
	errTooBig     = errors.New("message too big")
	errProtocol   = errors.New("websocket protocol error")
)

// isUpgrade reports whether r asks for a WebSocket connection.
func isUpgrade(r *http.Request) bool {
	return r.Method == http.MethodGet && r.Header.Get("Sec-WebSocket-Key") != "" &&
		r.Header.Get("Sec-WebSocket-Version") == "13" &&
		headerHasToken(r.Header, "Connection", "upgrade") && headerHasToken(r.Header, "Upgrade", "websocket")
}

// upgrade completes the handshake and takes over the connection.
func upgrade(w http.ResponseWriter, r *http.Request, maxMessage int64, idle time.Duration) (*wsConn, error) {
	conn, rw, err := http.NewResponseController(w).Hijack()
	if err != nil {
		return nil, err
	}
	conn.SetDeadline(time.Time{}) // clear the HTTP server's timeouts
	// SHA-1 is the handshake's fixed formula (RFC 6455), not a security measure.
	sum := sha1.Sum([]byte(r.Header.Get("Sec-WebSocket-Key") + websocketGUID))
	rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + base64.StdEncoding.EncodeToString(sum[:]) + "\r\n\r\n")
	if err := rw.Flush(); err != nil {
		conn.Close()
		return nil, err
	}
	ws := &wsConn{
		conn: conn, r: rw.Reader, maxMessage: maxMessage, idle: idle,
		out: make(chan []byte, sendQueue), dead: make(chan struct{}), flushed: make(chan struct{}),
	}
	go ws.writeLoop()
	return ws, nil
}

func headerHasToken(h http.Header, name, token string) bool {
	for _, v := range h.Values(name) {
		for _, part := range strings.Split(v, ",") {
			if strings.EqualFold(strings.TrimSpace(part), token) {
				return true
			}
		}
	}
	return false
}

// wsConn is one WebSocket. Reads happen on the connection's own goroutine; writes
// are queued and sent in order by writeLoop, so a slow client never blocks a board.
type wsConn struct {
	conn       net.Conn
	r          *bufio.Reader
	maxMessage int64
	idle       time.Duration
	out        chan []byte // whole frames
	dead       chan struct{}
	flushed    chan struct{} // closed once our close frame has been written
	closeSent  atomic.Bool
	killOnce   sync.Once
	skip       uint64 // payload left unread after errTooBig
}

func (ws *wsConn) writeLoop() {
	for {
		select {
		case frame := <-ws.out:
			ws.conn.SetWriteDeadline(time.Now().Add(writeTimeout))
			if _, err := ws.conn.Write(frame); err != nil {
				ws.kill()
				return
			}
			if frame[0]&0x0f == opClose {
				close(ws.flushed)
				return
			}
		case <-ws.dead:
			return
		}
	}
}

func (ws *wsConn) send(frame []byte) {
	if ws.closeSent.Load() && frame[0]&0x0f != opClose {
		return // nothing may follow a close frame
	}
	select {
	case ws.out <- frame:
	case <-ws.dead:
	default:
		ws.kill() // the client isn't reading; drop it rather than buffer forever
	}
}

func (ws *wsConn) sendBinary(msg []byte) { ws.send(encodeFrame(opBinary, msg)) }

// sendBinaries queues several messages as one item, so a long replay doesn't fill
// the queue and get the connection dropped as a slow reader.
func (ws *wsConn) sendBinaries(msgs [][]byte) {
	size := 0
	for _, m := range msgs {
		size += 10 + len(m)
	}
	frames := make([]byte, 0, size)
	for _, m := range msgs {
		frames = append(frames, encodeFrame(opBinary, m)...)
	}
	ws.send(frames)
}

// close starts the closing handshake: send a close frame, then give the client a
// moment to answer with its own. The read loop ends when it does.
func (ws *wsConn) close(code uint16, reason string) {
	if ws.closeSent.Swap(true) {
		return
	}
	if len(reason) > 123 {
		reason = reason[:123]
	}
	ws.conn.SetReadDeadline(time.Now().Add(closeTimeout))
	select {
	case ws.out <- encodeFrame(opClose, append(binary.BigEndian.AppendUint16(nil, code), reason...)):
	default:
		ws.kill()
	}
}

// finish ends the connection. If we sent a close frame, it waits for it to go out
// and, unless the client already answered, reads until the client's close arrives.
func (ws *wsConn) finish(peerClosed bool) {
	if ws.closeSent.Load() {
		select {
		case <-ws.flushed:
		case <-ws.dead:
		case <-time.After(closeTimeout):
		}
		if !peerClosed {
			ws.drain()
		}
	}
	ws.kill()
}

func (ws *wsConn) kill() {
	ws.killOnce.Do(func() {
		close(ws.dead)
		ws.conn.Close()
	})
}

type frameHeader struct {
	fin    bool
	op     byte
	length uint64
	mask   [4]byte
	masked bool
}

func (ws *wsConn) readHeader() (h frameHeader, err error) {
	var b [8]byte
	if _, err = io.ReadFull(ws.r, b[:2]); err != nil {
		return
	}
	if b[0]&0x70 != 0 { // reserved bits: no extensions were negotiated
		return h, errProtocol
	}
	h.fin, h.op, h.masked = b[0]&0x80 != 0, b[0]&0x0f, b[1]&0x80 != 0
	h.length = uint64(b[1] & 0x7f)
	switch h.length {
	case 126:
		if _, err = io.ReadFull(ws.r, b[:2]); err != nil {
			return
		}
		h.length = uint64(binary.BigEndian.Uint16(b[:2]))
	case 127:
		if _, err = io.ReadFull(ws.r, b[:8]); err != nil {
			return
		}
		h.length = binary.BigEndian.Uint64(b[:8])
	}
	if h.masked {
		_, err = io.ReadFull(ws.r, h.mask[:])
	}
	return
}

func (ws *wsConn) readPayload(h frameHeader) ([]byte, error) {
	p := make([]byte, h.length)
	if _, err := io.ReadFull(ws.r, p); err != nil {
		return nil, err
	}
	for i := range p {
		p[i] ^= h.mask[i%4]
	}
	return p, nil
}

// readMessage returns the next binary message, joining fragments and answering
// pings and closes along the way. Text messages are skipped: the protocol is binary.
func (ws *wsConn) readMessage() ([]byte, error) {
	var msg []byte
	var msgOp byte
	inMessage := false
	for {
		if !ws.closeSent.Load() {
			ws.conn.SetReadDeadline(time.Now().Add(ws.idle)) // drop silent peers
			if ws.closeSent.Load() {                         // close() ran meanwhile; keep its shorter deadline
				ws.conn.SetReadDeadline(time.Now().Add(closeTimeout))
			}
		}
		h, err := ws.readHeader()
		if err != nil {
			return nil, err
		}
		if !h.masked { // clients must mask every frame
			return nil, errProtocol
		}
		if h.op >= opClose { // control frames: short, unfragmented, allowed mid-message
			if h.length > 125 || !h.fin {
				return nil, errProtocol
			}
			p, err := ws.readPayload(h)
			if err != nil {
				return nil, err
			}
			switch h.op {
			case opPing:
				ws.send(encodeFrame(opPong, p))
			case opClose:
				code := uint16(1000)
				if len(p) >= 2 {
					code = binary.BigEndian.Uint16(p)
				}
				if code < 1000 || code == 1005 || code == 1006 || code == 1015 {
					code = 1000 // codes that must not be sent back
				}
				ws.close(code, "")
				return nil, errPeerClosed
			}
			continue
		}
		switch {
		case h.op == opContinuation && !inMessage, h.op != opContinuation && inMessage:
			return nil, errProtocol
		case h.op != opContinuation:
			msgOp, inMessage = h.op, true
		}
		if h.length > uint64(ws.maxMessage) || uint64(len(msg))+h.length > uint64(ws.maxMessage) {
			ws.skip = h.length
			return nil, errTooBig
		}
		p, err := ws.readPayload(h)
		if err != nil {
			return nil, err
		}
		msg = append(msg, p...)
		if h.fin {
			if msgOp == opBinary {
				return msg, nil
			}
			msg, inMessage = nil, false
		}
	}
}

// drain discards frames until the client's close frame, or the read deadline set
// by close. Closing the TCP connection with unread data would reset it, and the
// client could lose our close frame.
func (ws *wsConn) drain() {
	if _, err := io.CopyN(io.Discard, ws.r, int64(ws.skip)); err != nil {
		return
	}
	for {
		h, err := ws.readHeader()
		if err != nil || h.op == opClose {
			return
		}
		if _, err := io.CopyN(io.Discard, ws.r, int64(h.length)); err != nil {
			return
		}
	}
}

// encodeFrame builds one unmasked, final frame: servers never mask.
func encodeFrame(op byte, payload []byte) []byte {
	frame := make([]byte, 0, 10+len(payload))
	frame = append(frame, 0x80|op)
	switch n := len(payload); {
	case n < 126:
		frame = append(frame, byte(n))
	case n <= 0xffff:
		frame = binary.BigEndian.AppendUint16(append(frame, 126), uint16(n))
	default:
		frame = binary.BigEndian.AppendUint64(append(frame, 127), uint64(n))
	}
	return append(frame, payload...)
}
