// Command inkspace-sync-example is a small inkspace sync server using only the Go
// standard library. It relays Yjs updates and presence between the browsers on a
// board and stores each board as a log of updates, without decoding them.
//
//	go -C examples/sync-server/go run .
//
// The protocol is described in docs/sync-protocol.md, and the exact behaviour in
// examples/sync-server/README.md.
package main

import (
	"bufio"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"
)

// Access -------------------------------------------------------------------------

type access int

const (
	readAccess access = iota
	writeAccess
)

// authorize decides what a connection may do with a board. Replace it with your app's
// session check: browsers can't set headers on a WebSocket, so the provider sends
// credentials as query parameters (sync.params), and token is ?token=.
//
// With neither WRITE_TOKEN nor READ_TOKEN set, everyone may write, which is fine on
// your own machine and nowhere else.
func authorize(docID, token string) (access, bool) {
	writeToken, readToken := os.Getenv("WRITE_TOKEN"), os.Getenv("READ_TOKEN")
	switch {
	case writeToken == "" && readToken == "":
		return writeAccess, true
	case tokenMatches(token, writeToken):
		return writeAccess, true
	case tokenMatches(token, readToken):
		return readAccess, true
	}
	return 0, false
}

func tokenMatches(given, want string) bool {
	return want != "" && subtle.ConstantTimeCompare([]byte(given), []byte(want)) == 1
}

func main() {
	port := envOr("PORT", "8790")
	dataDir = envOr("DATA_DIR", "./data")
	if err := os.MkdirAll(dataDir, 0o755); err != nil {
		log.Fatal(err)
	}

	ln, err := net.Listen("tcp", ":"+port)
	if err != nil {
		log.Fatal(err)
	}
	// A bare handler rather than http.ServeMux: the mux would turn "/sync/../x" into
	// a redirect before we could refuse it.
	srv := &http.Server{Handler: http.HandlerFunc(serveHTTP), ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	log.Printf("inkspace sync server on ws://localhost:%s/sync/<docId>, data in %s", port, dataDir)

	stop := make(chan os.Signal, 1)
	signal.Notify(stop, syscall.SIGINT, syscall.SIGTERM)
	<-stop
	srv.Close() // stop accepting; upgraded sockets are ours, not the server's

	// Wait for any write in progress to reach the disk. Every acknowledged update is
	// already synced, so nothing else needs flushing.
	boardsMu.Lock()
	for _, b := range boards {
		b.mu.Lock()
	}
	log.Print("shut down")
}

func envOr(name, fallback string) string {
	if v := os.Getenv(name); v != "" {
		return v
	}
	return fallback
}

// Storage ------------------------------------------------------------------------

// A board id becomes a file name, so it is limited to characters that can't leave
// DATA_DIR.
var docIDPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)

var dataDir string

// boardLog holds a board's Yjs updates, in memory and in DATA_DIR/<docId>.log as
// records of a 4-byte big-endian length followed by the update.
type boardLog struct {
	path    string
	file    *os.File // opened for appending on the first write
	records [][]byte
}

func openLog(path string) (*boardLog, error) {
	data, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return nil, err
	}
	l := &boardLog{path: path}
	end := 0
	for end+4 <= len(data) {
		size := int(binary.BigEndian.Uint32(data[end:]))
		if end+4+size > len(data) {
			break
		}
		l.records = append(l.records, data[end+4:end+4+size])
		end += 4 + size
	}
	if end < len(data) {
		// A crash in the middle of an append left part of a record. Drop it, so the
		// next append starts on a record boundary.
		log.Printf("%s: dropping %d bytes of a partial record", path, len(data)-end)
		if err := os.Truncate(path, int64(end)); err != nil {
			return nil, err
		}
	}
	return l, nil
}

func record(update []byte) []byte {
	rec := make([]byte, 4, 4+len(update))
	binary.BigEndian.PutUint32(rec, uint32(len(update)))
	return append(rec, update...)
}

// append stores one update, syncing it to disk before returning.
func (l *boardLog) append(update []byte) error {
	if l.file == nil {
		f, err := os.OpenFile(l.path, os.O_WRONLY|os.O_APPEND|os.O_CREATE, 0o644)
		if err != nil {
			return err
		}
		l.file = f
	}
	if _, err := l.file.Write(record(update)); err != nil {
		return err
	}
	if err := l.file.Sync(); err != nil {
		return err
	}
	l.records = append(l.records, update)
	return nil
}

// compact replaces the first n records with one snapshot. The new file is written
// beside the old one and renamed over it, so a crash leaves one or the other.
func (l *boardLog) compact(n int, snapshot []byte) error {
	records := append([][]byte{snapshot}, l.records[n:]...)
	tmp := l.path + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return err
	}
	w := bufio.NewWriter(f)
	for _, r := range records {
		w.Write(record(r)) // errors resurface in Flush
	}
	err = errors.Join(w.Flush(), f.Sync(), f.Close())
	if err == nil {
		err = os.Rename(tmp, l.path)
	}
	if err != nil {
		os.Remove(tmp)
		return err
	}
	syncDir(filepath.Dir(l.path)) // make the rename itself durable
	if l.file != nil {
		l.file.Close() // it points at the old file
		l.file = nil
	}
	l.records = records
	return nil
}

func syncDir(dir string) {
	if d, err := os.Open(dir); err == nil {
		d.Sync()
		d.Close()
	}
}

// Boards and clients -------------------------------------------------------------

// A board is loaded while anyone has it open. Its mutex serializes everything that
// happens on it, so records are stored in the order updates are forwarded.
type board struct {
	mu          sync.Mutex
	id          string
	log         *boardLog
	compactions int // bumped on every compaction, so stale marks can be spotted
	clients     map[*client]bool
}

var (
	boardsMu sync.Mutex
	boards   = map[string]*board{}
)

type client struct {
	ws       *wsConn
	canWrite bool
	answered bool // has had its first step 1 answered
	// When we sent our step 1: how many records were stored (-1 once used), and how
	// many compactions had happened.
	mark            int
	markCompactions int
	received        uint64            // step 2 and update frames received, for "saved"
	clocks          map[uint64]uint64 // awareness client id -> latest clock seen here
}

func join(docID string, c *client) (*board, error) {
	boardsMu.Lock()
	defer boardsMu.Unlock()
	b := boards[docID]
	if b == nil {
		l, err := openLog(filepath.Join(dataDir, docID+".log"))
		if err != nil {
			return nil, err
		}
		b = &board{id: docID, log: l, clients: map[*client]bool{}}
		boards[docID] = b
	}
	b.mu.Lock()
	b.clients[c] = true
	b.mu.Unlock()
	return b, nil
}

func (b *board) leave(c *client) {
	boardsMu.Lock()
	defer boardsMu.Unlock()
	b.mu.Lock()
	defer b.mu.Unlock()
	delete(b.clients, c)
	// Tell the others this client's cursors are gone, rather than letting them
	// linger until they time out.
	if len(c.clocks) > 0 {
		update := appendUint(nil, uint64(len(c.clocks)))
		for id, clock := range c.clocks {
			update = appendUint(update, id)
			update = appendUint(update, clock+1)
			update = appendBytes(update, []byte("null"))
		}
		b.broadcast(c, appendBytes(appendUint(nil, msgAwareness), update))
	}
	if len(b.clients) == 0 {
		if b.log.file != nil {
			b.log.file.Close()
		}
		delete(boards, b.id)
	}
}

func (b *board) broadcast(from *client, msg []byte) {
	for other := range b.clients {
		if other != from {
			other.ws.sendBinary(msg)
		}
	}
}

// Protocol -----------------------------------------------------------------------

const (
	msgSync           = 0
	msgAwareness      = 1
	msgAuthDenied     = 2
	msgQueryAwareness = 3
	msgSession        = 4
	msgSaved          = 5

	syncStep1  = 0
	syncStep2  = 1
	syncUpdate = 2
)

var (
	emptyStep2 = []byte{0, 1, 2, 0, 0} // step 2 carrying an empty Yjs update
	emptyStep1 = []byte{0, 0, 1, 0}    // step 1 with an empty state vector: "send me everything"
)

// serveBoard runs one connection, after the WebSocket handshake.
func serveBoard(ws *wsConn, docID, token string) {
	level, ok := authorize(docID, token)
	if !ok {
		msg := appendUint(nil, msgAuthDenied)
		msg = appendUint(msg, 0)
		msg = appendBytes(msg, []byte("access denied"))
		ws.sendBinary(msg)
		ws.close(4403) // the provider stops reconnecting on 44xx
		ws.finish(false)
		return
	}
	c := &client{ws: ws, canWrite: level == writeAccess, mark: -1, clocks: map[uint64]uint64{}}

	// The session goes first, before anything relayed from the board.
	session, _ := json.Marshal(map[string]any{"docId": docID, "readOnly": !c.canWrite, "canComment": c.canWrite})
	ws.sendBinary(appendBytes(appendUint(nil, msgSession), session))

	b, err := join(docID, c)
	if err != nil {
		log.Printf("%s: %v", docID, err)
		ws.close(1011)
		ws.finish(false)
		return
	}
	peerClosed := false
	for {
		msg, err := ws.readMessage()
		if err != nil {
			peerClosed = errors.Is(err, errPeerClosed)
			switch {
			case errors.Is(err, errTooBig):
				ws.close(1009)
			case errors.Is(err, errProtocol):
				ws.close(1002)
			}
			break
		}
		b.mu.Lock()
		err = b.handle(c, msg)
		b.mu.Unlock()
		if err != nil {
			log.Printf("%s: %v", docID, err)
			ws.close(1011) // not acknowledged; the client resends on reconnect
			break
		}
	}
	b.leave(c)
	ws.finish(peerClosed)
}

// handle processes one message. The caller holds b.mu.
func (b *board) handle(c *client, msg []byte) error {
	d := decoder{buf: msg}
	switch d.uint() {
	case msgSync:
		kind, payload := d.uint(), d.bytes()
		if d.bad {
			return nil
		}
		switch kind {
		case syncStep1:
			b.answerStep1(c)
		case syncStep2, syncUpdate:
			c.received++
			if c.canWrite { // a reader's edits are counted and acknowledged, never stored
				if err := b.store(c, kind, payload, msg); err != nil {
					return err
				}
			}
			c.ws.sendBinary(appendUint(appendUint(nil, msgSaved), c.received))
		}
	case msgAwareness:
		b.broadcast(c, msg)
		c.rememberClocks(d.bytes())
	case msgQueryAwareness:
		// The others answer with their presence, which is relayed back as awareness.
		b.broadcast(c, msg)
	}
	return nil // unknown message types are ignored
}

// answerStep1 replies to a client's step 1. Without running Yjs we can't compute
// what the client lacks, so the first time we send everything. Later step 1s (the
// provider's 30-second heartbeat) come from a client that has it all already, and
// get an empty step 2.
func (b *board) answerStep1(c *client) {
	if c.answered {
		c.ws.sendBinary(emptyStep2)
		return
	}
	c.answered = true
	for _, update := range b.log.records {
		c.ws.sendBinary(appendBytes([]byte{msgSync, syncUpdate}, update))
	}
	c.ws.sendBinary(emptyStep2)
	if c.canWrite {
		// Ask for the client's whole document. Its reply contains every record sent
		// above, so it can replace them: that is how the log stays short.
		c.ws.sendBinary(emptyStep1)
		c.mark, c.markCompactions = len(b.log.records), b.compactions
	}
}

// store saves a writer's step 2 or update and forwards it to the others.
func (b *board) store(c *client, kind uint64, update, msg []byte) error {
	answersOurStep1 := kind == syncStep2 && c.mark >= 0
	mark := c.mark
	if answersOurStep1 {
		c.mark = -1
	}
	// If another writer compacted since the mark was taken, the mark no longer counts
	// the records this snapshot covers, so it is stored as a plain update instead.
	if answersOurStep1 && c.markCompactions == b.compactions {
		if err := b.log.compact(mark, update); err != nil {
			return err
		}
		b.compactions++
	} else if err := b.log.append(update); err != nil {
		return err
	}
	if kind == syncStep2 {
		msg = appendBytes([]byte{msgSync, syncUpdate}, update) // others get it as an update
	}
	b.broadcast(c, msg)
	return nil
}

// rememberClocks records the latest clock of each awareness client id this
// connection speaks for, so we can announce their removal when it closes.
func (c *client) rememberClocks(update []byte) {
	d := decoder{buf: update}
	for n := d.uint(); n > 0 && !d.bad; n-- {
		id, clock, state := d.uint(), d.uint(), d.bytes()
		if d.bad {
			return
		}
		if string(state) == "null" {
			delete(c.clocks, id) // already announced as gone
		} else if prev, seen := c.clocks[id]; !seen || clock > prev {
			c.clocks[id] = clock
		}
	}
}

// lib0 encoding: varuints are unsigned LEB128, and byte strings carry a varuint length.

func appendUint(buf []byte, v uint64) []byte {
	for v >= 0x80 {
		buf = append(buf, byte(v)|0x80)
		v >>= 7
	}
	return append(buf, byte(v))
}

func appendBytes(buf, b []byte) []byte {
	return append(appendUint(buf, uint64(len(b))), b...)
}

type decoder struct {
	buf []byte
	bad bool // set on malformed input; later reads return zero values
}

func (d *decoder) uint() uint64 {
	var v uint64
	for shift := 0; shift < 64 && len(d.buf) > 0; shift += 7 {
		b := d.buf[0]
		d.buf = d.buf[1:]
		v |= uint64(b&0x7f) << shift
		if b < 0x80 {
			return v
		}
	}
	d.bad = true
	return 0
}

func (d *decoder) bytes() []byte {
	n := d.uint()
	if d.bad || n > uint64(len(d.buf)) {
		d.bad = true
		return nil
	}
	b := d.buf[:n]
	d.buf = d.buf[n:]
	return b
}

// WebSocket (RFC 6455) -----------------------------------------------------------

const (
	opContinuation = 0x0
	opBinary       = 0x2
	opClose        = 0x8
	opPing         = 0x9
	opPong         = 0xA

	maxMessage  = 16 << 20 // larger messages are refused with close code 1009
	idleTimeout = 90 * time.Second
	websocketID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
)

var (
	errPeerClosed = errors.New("peer closed the connection")
	errTooBig     = errors.New("message too big")
	errProtocol   = errors.New("websocket protocol error")
)

func serveHTTP(w http.ResponseWriter, r *http.Request) {
	rawID, ok := strings.CutPrefix(r.URL.EscapedPath(), "/sync/")
	if !ok {
		http.NotFound(w, r)
		return
	}
	docID, err := url.PathUnescape(rawID)
	if err != nil || !docIDPattern.MatchString(docID) {
		http.Error(w, "invalid board id", http.StatusBadRequest)
		return
	}
	key := r.Header.Get("Sec-WebSocket-Key")
	if r.Method != http.MethodGet || key == "" || r.Header.Get("Sec-WebSocket-Version") != "13" ||
		!headerHasToken(r.Header, "Connection", "upgrade") || !headerHasToken(r.Header, "Upgrade", "websocket") {
		http.Error(w, "expected a WebSocket upgrade", http.StatusBadRequest)
		return
	}

	conn, rw, err := http.NewResponseController(w).Hijack()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	conn.SetDeadline(time.Time{}) // clear the HTTP server's timeouts
	// SHA-1 is the handshake's fixed formula here, not a security measure.
	sum := sha1.Sum([]byte(key + websocketID))
	rw.WriteString("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
		"Sec-WebSocket-Accept: " + base64.StdEncoding.EncodeToString(sum[:]) + "\r\n\r\n")
	if err := rw.Flush(); err != nil {
		conn.Close()
		return
	}

	ws := &wsConn{conn: conn, r: rw.Reader, out: make(chan []byte, 1024), dead: make(chan struct{}), flushed: make(chan struct{})}
	go ws.writeLoop()
	serveBoard(ws, docID, r.URL.Query().Get("token"))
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
	conn      net.Conn
	r         *bufio.Reader
	out       chan []byte // whole frames
	dead      chan struct{}
	flushed   chan struct{} // closed once our close frame has been written
	closeSent atomic.Bool
	killOnce  sync.Once
	skip      uint64 // payload left unread after errTooBig
}

func (ws *wsConn) writeLoop() {
	for {
		select {
		case frame := <-ws.out:
			ws.conn.SetWriteDeadline(time.Now().Add(10 * time.Second))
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
	select {
	case ws.out <- frame:
	default:
		ws.kill() // the client isn't reading; drop it rather than buffer forever
	}
}

func (ws *wsConn) sendBinary(msg []byte) { ws.send(encodeFrame(opBinary, msg)) }

// close starts the closing handshake: send a close frame, then give the client a
// moment to answer with its own.
func (ws *wsConn) close(code uint16) {
	if ws.closeSent.Swap(true) {
		return
	}
	ws.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	ws.send(encodeFrame(opClose, binary.BigEndian.AppendUint16(nil, code)))
}

// finish ends the connection. If we sent a close frame, it waits for it to go out
// and, unless the client already answered, reads until the client's close arrives.
func (ws *wsConn) finish(peerClosed bool) {
	if ws.closeSent.Load() {
		select {
		case <-ws.flushed:
		case <-ws.dead:
		case <-time.After(3 * time.Second):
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
			ws.conn.SetReadDeadline(time.Now().Add(idleTimeout)) // drop silent peers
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
				if code == 1005 || code == 1006 || code == 1015 {
					code = 1000 // reserved codes that must not be sent
				}
				ws.close(code)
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
		if uint64(len(msg))+h.length > maxMessage {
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
	frame := []byte{0x80 | op}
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
