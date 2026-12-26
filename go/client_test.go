package inkspace

import (
	"bufio"
	"crypto/rand"
	"encoding/base64"
	"encoding/binary"
	"errors"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// testClient is a minimal WebSocket client speaking raw protocol messages.
type testClient struct {
	t    *testing.T
	conn net.Conn
	r    *bufio.Reader
}

type closeError struct {
	code   uint16
	reason string
}

func (e *closeError) Error() string { return "closed " + e.reason }

func dial(t *testing.T, srv *httptest.Server, path string, header http.Header) (*testClient, *http.Response) {
	t.Helper()
	conn, err := net.Dial("tcp", strings.TrimPrefix(srv.URL, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { conn.Close() })
	key := make([]byte, 16)
	rand.Read(key)
	req, _ := http.NewRequest("GET", srv.URL+path, nil)
	req.Header.Set("Connection", "Upgrade")
	req.Header.Set("Upgrade", "websocket")
	req.Header.Set("Sec-WebSocket-Version", "13")
	req.Header.Set("Sec-WebSocket-Key", base64.StdEncoding.EncodeToString(key))
	for k, v := range header {
		req.Header[k] = v
	}
	if err := req.Write(conn); err != nil {
		t.Fatal(err)
	}
	r := bufio.NewReader(conn)
	res, err := http.ReadResponse(r, req)
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusSwitchingProtocols {
		return nil, res
	}
	return &testClient{t: t, conn: conn, r: r}, res
}

func mustDial(t *testing.T, srv *httptest.Server, path string) *testClient {
	t.Helper()
	c, res := dial(t, srv, path, nil)
	if c == nil {
		t.Fatalf("dial %s: %s", path, res.Status)
	}
	return c
}

func (c *testClient) writeFrame(op byte, fin bool, payload []byte) {
	c.t.Helper()
	b0 := op
	if fin {
		b0 |= 0x80
	}
	frame := []byte{b0}
	switch n := len(payload); {
	case n < 126:
		frame = append(frame, 0x80|byte(n))
	case n <= 0xffff:
		frame = binary.BigEndian.AppendUint16(append(frame, 0x80|126), uint16(n))
	default:
		frame = binary.BigEndian.AppendUint64(append(frame, 0x80|127), uint64(n))
	}
	mask := []byte{1, 2, 3, 4}
	frame = append(frame, mask...)
	for i, b := range payload {
		frame = append(frame, b^mask[i%4])
	}
	if _, err := c.conn.Write(frame); err != nil {
		c.t.Fatal(err)
	}
}

func (c *testClient) send(msg []byte) { c.t.Helper(); c.writeFrame(opBinary, true, msg) }

// next returns the next binary message, or a *closeError when the server closes.
func (c *testClient) next() ([]byte, error) {
	c.conn.SetReadDeadline(time.Now().Add(3 * time.Second))
	var b [8]byte
	for {
		if _, err := io.ReadFull(c.r, b[:2]); err != nil {
			return nil, err
		}
		op, n := b[0]&0x0f, uint64(b[1]&0x7f)
		switch n {
		case 126:
			io.ReadFull(c.r, b[:2])
			n = uint64(binary.BigEndian.Uint16(b[:2]))
		case 127:
			io.ReadFull(c.r, b[:8])
			n = binary.BigEndian.Uint64(b[:8])
		}
		p := make([]byte, n)
		if _, err := io.ReadFull(c.r, p); err != nil {
			return nil, err
		}
		switch op {
		case opBinary:
			return p, nil
		case opClose:
			e := &closeError{}
			if len(p) >= 2 {
				e.code, e.reason = binary.BigEndian.Uint16(p), string(p[2:])
			}
			c.writeFrame(opClose, true, p[:min(2, len(p))])
			return nil, e
		}
	}
}

func (c *testClient) expect(want []byte) {
	c.t.Helper()
	got, err := c.next()
	if err != nil {
		c.t.Fatalf("waiting for %v: %v", want, err)
	}
	if string(got) != string(want) {
		c.t.Fatalf("got %v, want %v", got, want)
	}
}

// expectClose reads until the server closes, and returns the close code.
func (c *testClient) expectClose() *closeError {
	c.t.Helper()
	for {
		_, err := c.next()
		var ce *closeError
		if errors.As(err, &ce) {
			return ce
		}
		if err != nil {
			c.t.Fatalf("waiting for close: %v", err)
		}
	}
}

// expectSilence checks that nothing arrives for a moment.
func (c *testClient) expectSilence() {
	c.t.Helper()
	c.conn.SetReadDeadline(time.Now().Add(150 * time.Millisecond))
	if _, err := c.r.Peek(1); err == nil {
		msg, _ := c.next()
		c.t.Fatalf("expected nothing, got %v", msg)
	}
}

// Message builders.

func syncMsg(kind uint64, payload []byte) []byte {
	return appendBytes(appendUint([]byte{msgSync}, kind), payload)
}

func savedMsg(n uint64) []byte { return appendUint([]byte{msgSaved}, n) }

func awarenessMsg(entries ...any) []byte { // id, clock, state, ...
	u := appendUint(nil, uint64(len(entries)/3))
	for i := 0; i < len(entries); i += 3 {
		u = appendUint(u, uint64(entries[i].(int)))
		u = appendUint(u, uint64(entries[i+1].(int)))
		u = appendBytes(u, []byte(entries[i+2].(string)))
	}
	return appendBytes([]byte{msgAwareness}, u)
}

// join connects and does the opening handshake: session, our step 1, the replay.
// It returns the session JSON.
func (c *testClient) join(stored ...[]byte) string {
	c.t.Helper()
	session, err := c.next()
	if err != nil || session[0] != msgSession {
		c.t.Fatalf("expected the session, got %v %v", session, err)
	}
	d := decoder{buf: session[1:]}
	info := string(d.bytes())
	c.send(syncMsg(syncStep1, []byte{0}))
	for _, u := range stored {
		c.expect(syncMsg(syncUpdate, u))
	}
	c.expect(emptyStep2)
	if strings.Contains(info, `"readOnly":false`) {
		c.expect(emptyStep1)
	}
	return info
}
