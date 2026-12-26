package inkspace

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

// newTestServer serves boards at /sync/<id>. The token query parameter picks the
// access: "w" writes, "r" reads, "c" reads and comments, anything else is refused
// with the error named by ?deny=.
func newTestServer(t *testing.T, store Storage, edit func(*Options)) (*Server, *httptest.Server) {
	t.Helper()
	opts := Options{
		Storage: store,
		Logger:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		Authorize: func(r *http.Request, docID string) (Access, error) {
			user := User{ID: r.URL.Query().Get("user"), Name: "Person " + r.URL.Query().Get("user")}
			switch r.URL.Query().Get("token") {
			case "w":
				return Access{User: user, CanWrite: true}, nil
			case "r":
				return Access{User: user}, nil
			case "c":
				return Access{User: user, CanComment: true}, nil
			}
			switch r.URL.Query().Get("deny") {
			case "401":
				return Access{}, ErrUnauthorized
			case "404":
				return Access{}, ErrNotFound
			case "500":
				return Access{}, errors.New("database is down")
			}
			return Access{}, fmt.Errorf("no role: %w", ErrForbidden)
		},
	}
	if edit != nil {
		edit(&opts)
	}
	s, err := New(opts)
	if err != nil {
		t.Fatal(err)
	}
	mux := http.NewServeMux()
	mux.Handle("/sync/", s)
	srv := httptest.NewServer(mux)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		s.Close(ctx)
		srv.Close()
	})
	return s, srv
}

func loaded(t *testing.T, store Storage, id string) [][]byte {
	t.Helper()
	updates, err := store.Load(context.Background(), id)
	if err != nil {
		t.Fatal(err)
	}
	return updates
}

func TestNewRequiresStorageAndAuthorize(t *testing.T) {
	if _, err := New(Options{Authorize: func(*http.Request, string) (Access, error) { return Access{}, nil }}); err == nil {
		t.Error("expected an error without Storage")
	}
	if _, err := New(Options{Storage: MemoryStorage()}); err == nil {
		t.Error("expected an error without Authorize")
	}
}

func TestSessionCarriesAccessAndUser(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	for token, want := range map[string]string{
		"w": `{"canComment":true,"docId":"b1","readOnly":false,"user":{"id":"ada","name":"Person ada"}}`,
		"r": `{"canComment":false,"docId":"b1","readOnly":true,"user":{"id":"ada","name":"Person ada"}}`,
		"c": `{"canComment":true,"docId":"b1","readOnly":true,"user":{"id":"ada","name":"Person ada"}}`,
	} {
		c := mustDial(t, srv, "/sync/b1?user=ada&token="+token)
		if got := c.join(); got != want {
			t.Errorf("token %s: session %s, want %s", token, got, want)
		}
	}
	// No user id: no user in the session, so the browser keeps its own.
	c := mustDial(t, srv, "/sync/b1?token=w")
	if got := c.join(); strings.Contains(got, "user") {
		t.Errorf("session without a user id: %s", got)
	}
}

func TestRefusals(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	for deny, want := range map[string]uint16{"401": 4401, "403": 4403, "404": 4404, "500": 1011} {
		c := mustDial(t, srv, "/sync/b1?deny="+deny)
		if want != 1011 {
			msg, err := c.next()
			if err != nil || msg[0] != msgAuthDenied {
				t.Fatalf("deny %s: expected the auth-denied message, got %v %v", deny, msg, err)
			}
		}
		if got := c.expectClose(); got.code != want {
			t.Errorf("deny %s: close code %d (%s), want %d", deny, got.code, got.reason, want)
		}
	}
}

func TestHTTPErrors(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	for path, want := range map[string]int{
		"/sync/bad%2Fid":                    http.StatusBadRequest,
		"/sync/":                            http.StatusBadRequest,
		"/sync/" + strings.Repeat("x", 129): http.StatusBadRequest,
	} {
		if _, res := dial(t, srv, path, nil); res.StatusCode != want {
			t.Errorf("%s: %s, want %d", path, res.Status, want)
		}
	}
	res, err := http.Get(srv.URL + "/sync/b1")
	if err != nil {
		t.Fatal(err)
	}
	if res.StatusCode != http.StatusUpgradeRequired {
		t.Errorf("plain GET: %s", res.Status)
	}
}

func TestOrigins(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), func(o *Options) { o.AllowedOrigins = []string{"https://app.example.com"} })
	host := strings.TrimPrefix(srv.URL, "http://")
	for origin, ok := range map[string]bool{
		"":                         true, // not a browser
		"http://" + host:           true, // same host
		"https://app.example.com":  true, // listed
		"https://evil.example.com": false,
		"null":                     false,
	} {
		h := http.Header{}
		if origin != "" {
			h.Set("Origin", origin)
		}
		c, res := dial(t, srv, "/sync/b1?token=w", h)
		if (c != nil) != ok {
			t.Errorf("origin %q: %s", origin, res.Status)
		}
	}
}

func TestSyncRelayAndSaved(t *testing.T) {
	store := MemoryStorage()
	_, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	b := mustDial(t, srv, "/sync/b1?token=w")
	b.join()

	a.send(syncMsg(syncUpdate, []byte("edit-1")))
	a.expect(savedMsg(1))
	b.expect(syncMsg(syncUpdate, []byte("edit-1")))
	a.send(syncMsg(syncUpdate, []byte("edit-2")))
	a.expect(savedMsg(2))
	b.expect(syncMsg(syncUpdate, []byte("edit-2")))

	// A late joiner gets everything stored.
	c := mustDial(t, srv, "/sync/b1?token=r")
	c.join([]byte("edit-1"), []byte("edit-2"))

	// Heartbeat step 1s get an empty step 2.
	c.send(syncMsg(syncStep1, []byte{0}))
	c.expect(emptyStep2)

	// A reader's edits are acknowledged but neither stored nor relayed.
	c.send(syncMsg(syncUpdate, []byte("sneaky")))
	c.expect(savedMsg(1))
	a.expectSilence()
	if got := len(loaded(t, store, "b1")); got != 2 {
		t.Errorf("stored %d updates, want 2", got)
	}

	// Empty updates are acknowledged and not stored.
	a.send(syncMsg(syncUpdate, []byte{0, 0}))
	a.expect(savedMsg(3))
	b.expectSilence()
}

func TestCompactionOnConnect(t *testing.T) {
	store := MemoryStorage()
	for _, u := range []string{"u1", "u2", "u3"} {
		store.Append(context.Background(), "b1", []byte(u))
	}
	_, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join([]byte("u1"), []byte("u2"), []byte("u3"))
	b := mustDial(t, srv, "/sync/b1?token=w")
	b.join([]byte("u1"), []byte("u2"), []byte("u3"))

	// An edit lands between b's mark and its reply; it must survive compaction.
	a.send(syncMsg(syncUpdate, []byte("u4")))
	a.expect(savedMsg(1))
	b.expect(syncMsg(syncUpdate, []byte("u4")))

	b.send(syncMsg(syncStep2, []byte("snapshot-b")))
	b.expect(savedMsg(1))
	a.expect(syncMsg(syncUpdate, []byte("snapshot-b"))) // relayed as an update
	got := loaded(t, store, "b1")
	if want := [][]byte{[]byte("snapshot-b"), []byte("u4")}; !equalUpdates(got, want) {
		t.Fatalf("after b's snapshot: %q, want %q", got, want)
	}

	// a's reply comes after b compacted, so its mark is stale: append, don't compact.
	a.send(syncMsg(syncStep2, []byte("snapshot-a")))
	a.expect(savedMsg(2))
	b.expect(syncMsg(syncUpdate, []byte("snapshot-a")))
	got = loaded(t, store, "b1")
	if want := [][]byte{[]byte("snapshot-b"), []byte("u4"), []byte("snapshot-a")}; !equalUpdates(got, want) {
		t.Fatalf("after a's stale snapshot: %q, want %q", got, want)
	}

	// Only the reply to our step 1 compacts; a later step 2 is appended.
	b.send(syncMsg(syncStep2, []byte("later")))
	b.expect(savedMsg(2))
	if got := len(loaded(t, store, "b1")); got != 4 {
		t.Errorf("a later step 2 compacted: %d updates", got)
	}
}

func TestLongReplay(t *testing.T) {
	store := MemoryStorage()
	var want [][]byte
	for i := range 3000 { // more than the send queue holds as separate items
		u := []byte(fmt.Sprintf("u%d", i))
		store.Append(context.Background(), "b1", u)
		want = append(want, u)
	}
	_, srv := newTestServer(t, store, nil)
	c := mustDial(t, srv, "/sync/b1?token=r")
	c.join(want...)
}

func TestEmptyBoardIsNotCompacted(t *testing.T) {
	store := MemoryStorage()
	_, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	a.send(syncMsg(syncStep2, []byte("first")))
	a.expect(savedMsg(1))
	if got := loaded(t, store, "b1"); !equalUpdates(got, [][]byte{[]byte("first")}) {
		t.Errorf("stored %q", got)
	}
}

func TestPresence(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	b := mustDial(t, srv, "/sync/b1?token=r")
	b.join()

	b.send([]byte{msgQueryAwareness})
	a.expect([]byte{msgQueryAwareness})
	hello := awarenessMsg(7, 3, `{"user":"a"}`)
	a.send(hello)
	b.expect(hello)

	a.conn.Close() // dropped, not closed politely
	b.expect(awarenessMsg(7, 4, "null"))
}

func TestPresenceIsOwned(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	ada := mustDial(t, srv, "/sync/b1?token=w&user=ada")
	ada.join()
	bob := mustDial(t, srv, "/sync/b1?token=w&user=bob")
	bob.join()
	anon := mustDial(t, srv, "/sync/b1?token=w")
	anon.join()

	// The user in a signed-in person's presence is always theirs; other fields stay.
	ada.send(awarenessMsg(7, 1, `{"user":{"id":"bob","name":"Bob","color":"#f00"},"cursor":{"x":1.5,"y":2}}`))
	want := awarenessMsg(7, 1, `{"cursor":{"x":1.5,"y":2},"user":{"color":"#f00","id":"ada","name":"Person ada"}}`)
	bob.expect(want)
	anon.expect(want)

	// Bob can't speak for ada's client id, so nothing is relayed.
	bob.send(awarenessMsg(7, 2, `{"user":{"id":"bob","name":"Bob"}}`))
	ada.expectSilence()
	anon.expectSilence()

	// Only the entries bob may send survive a mixed update.
	bob.send(awarenessMsg(7, 3, `{"user":{}}`, 8, 1, `{"user":{}}`))
	ada.expect(awarenessMsg(8, 1, `{"user":{"id":"bob","name":"Person bob"}}`))
	anon.expect(awarenessMsg(8, 1, `{"user":{"id":"bob","name":"Person bob"}}`))

	// States that aren't JSON objects are dropped for signed-in people.
	bob.send(awarenessMsg(8, 2, `"just a string"`))
	ada.expectSilence()

	// Without a user id (anonymous), states are relayed unchanged.
	anon.send(awarenessMsg(9, 1, `{"user":{"id":"x","name":"Anyone"}}`))
	ada.expect(awarenessMsg(9, 1, `{"user":{"id":"x","name":"Anyone"}}`))
	bob.expect(awarenessMsg(9, 1, `{"user":{"id":"x","name":"Anyone"}}`))

	// Once ada leaves, her id is free again.
	ada.conn.Close()
	bob.expect(awarenessMsg(7, 2, "null"))
	anon.expect(awarenessMsg(7, 2, "null"))
	bob.send(awarenessMsg(7, 9, `{"user":{}}`))
	anon.expect(awarenessMsg(7, 9, `{"user":{"id":"bob","name":"Person bob"}}`))
}

func TestPresenceIDCap(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	b := mustDial(t, srv, "/sync/b1?token=w")
	b.join()
	for i := 1; i <= maxPresenceIDs; i++ {
		a.send(awarenessMsg(i, 1, "{}"))
		b.expect(awarenessMsg(i, 1, "{}"))
	}
	a.send(awarenessMsg(maxPresenceIDs+1, 1, "{}"))
	b.expectSilence()
}

func TestAnnounce(t *testing.T) {
	s, srv := newTestServer(t, MemoryStorage(), nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	state := []byte(`{"user":{"id":"agent:bot","name":"Bot","isAgent":true},"cursor":{"x":1,"y":2}}`)
	s.Announce("b1", "agent:bot", state, 200*time.Millisecond)
	msg, err := a.next()
	if err != nil || msg[0] != msgAwareness {
		t.Fatalf("expected presence, got %v %v", msg, err)
	}
	d := decoder{buf: msg[1:]}
	u := decoder{buf: d.bytes()}
	n, id, clock, got := u.uint(), u.uint(), u.uint(), u.bytes()
	if n != 1 || clock != 1 || string(got) != string(state) {
		t.Fatalf("presence %d %d %d %s", n, id, clock, got)
	}

	// A browser can't take over the agent's id, and newcomers asking for presence see it.
	b := mustDial(t, srv, "/sync/b1?token=w")
	b.join()
	b.send(awarenessMsg(int(id), 5, `{"user":{}}`))
	a.expectSilence()
	b.send([]byte{msgQueryAwareness})
	a.expect([]byte{msgQueryAwareness})
	b.expect(presenceMsg(id, 1, state))

	// It goes away after the ttl.
	a.expect(presenceMsg(id, 2, []byte("null")))
	b.expect(presenceMsg(id, 2, []byte("null")))

	// Boards nobody has open are left alone.
	s.Announce("nobody-here", "agent:bot", state, time.Second)
}

func TestOnChange(t *testing.T) {
	var mu sync.Mutex
	var changes []string
	_, srv := newTestServer(t, MemoryStorage(), func(o *Options) {
		o.OnChange = func(docID string, user User) {
			mu.Lock()
			changes = append(changes, docID+":"+user.ID)
			mu.Unlock()
		}
	})
	a := mustDial(t, srv, "/sync/b1?token=w&user=ada")
	a.join()
	a.send(syncMsg(syncUpdate, []byte("x")))
	a.expect(savedMsg(1))
	r := mustDial(t, srv, "/sync/b1?token=r&user=bob")
	r.join([]byte("x"))
	r.send(syncMsg(syncUpdate, []byte("y")))
	r.expect(savedMsg(1))
	mu.Lock()
	defer mu.Unlock()
	if fmt.Sprint(changes) != "[b1:ada]" {
		t.Errorf("changes %v", changes)
	}
}

func TestServerSideEdits(t *testing.T) {
	store := MemoryStorage()
	var changes []string
	s, srv := newTestServer(t, store, func(o *Options) {
		o.OnChange = func(docID string, user User) { changes = append(changes, docID+":"+user.ID) }
	})
	ctx := context.Background()

	// A board nobody has open is loaded for the edit and stored.
	err := s.Edit(ctx, "b1", User{ID: "bot"}, func(updates [][]byte) ([]byte, error) {
		if len(updates) != 0 {
			t.Errorf("a new board has updates: %q", updates)
		}
		return []byte("from-server"), nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Updates(ctx, "b1"); !equalUpdates(got, [][]byte{[]byte("from-server")}) {
		t.Fatalf("Updates: %q", got)
	}

	// Open boards get the edit live, and see what the server stored.
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join([]byte("from-server"))
	if err := s.Edit(ctx, "b1", User{ID: "bot"}, func(updates [][]byte) ([]byte, error) {
		if len(updates) != 1 {
			t.Errorf("edit saw %d updates", len(updates))
		}
		return []byte("second"), nil
	}); err != nil {
		t.Fatal(err)
	}
	a.expect(syncMsg(syncUpdate, []byte("second")))

	// No update, an empty update or an error change nothing.
	s.Edit(ctx, "b1", User{}, func([][]byte) ([]byte, error) { return nil, nil })
	s.Edit(ctx, "b1", User{}, func([][]byte) ([]byte, error) { return []byte{0, 0}, nil })
	if err := s.Edit(ctx, "b1", User{}, func([][]byte) ([]byte, error) { return []byte("x"), errors.New("bad ops") }); err == nil {
		t.Error("the error was lost")
	}
	a.expectSilence()
	if got := loaded(t, store, "b1"); len(got) != 2 {
		t.Errorf("stored %q", got)
	}
	if fmt.Sprint(changes) != "[b1:bot b1:bot]" {
		t.Errorf("OnChange: %v", changes)
	}

	// After Delete the board starts empty.
	if err := s.Delete(ctx, "b1"); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Updates(ctx, "b1"); len(got) != 0 {
		t.Errorf("deleted board has %q", got)
	}
}

func TestDisconnectAndDelete(t *testing.T) {
	store := MemoryStorage()
	s, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	a.send(syncMsg(syncUpdate, []byte("x")))
	a.expect(savedMsg(1))

	s.Disconnect("b1")
	if got := a.expectClose(); got.code != 1012 {
		t.Errorf("Disconnect: close code %d", got.code)
	}

	b := mustDial(t, srv, "/sync/b1?token=w")
	b.join([]byte("x"))
	if err := s.Delete(context.Background(), "b1"); err != nil {
		t.Fatal(err)
	}
	if got := b.expectClose(); got.code != 4404 {
		t.Errorf("Delete: close code %d", got.code)
	}
	if got := loaded(t, store, "b1"); len(got) != 0 {
		t.Errorf("deleted board still stored: %q", got)
	}
	// Opening it again starts an empty board.
	c := mustDial(t, srv, "/sync/b1?token=w")
	c.join()
}

func TestClose(t *testing.T) {
	s, srv := newTestServer(t, MemoryStorage(), nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	done := make(chan error)
	go func() { done <- s.Close(context.Background()) }()
	if got := a.expectClose(); got.code != 1001 {
		t.Errorf("close code %d", got.code)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	if _, res := dial(t, srv, "/sync/b1?token=w", nil); res.StatusCode != http.StatusServiceUnavailable {
		t.Errorf("after Close: %s", res.Status)
	}
}

func TestMessageTooBig(t *testing.T) {
	_, srv := newTestServer(t, MemoryStorage(), func(o *Options) { o.MaxMessageSize = 1000 })
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	a.send(syncMsg(syncUpdate, bytes.Repeat([]byte{1}, 2000)))
	if got := a.expectClose(); got.code != 1009 {
		t.Errorf("close code %d", got.code)
	}
}

func TestFragmentsAndPings(t *testing.T) {
	store := MemoryStorage()
	_, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	msg := syncMsg(syncUpdate, []byte("fragmented"))
	a.writeFrame(opBinary, false, msg[:4])
	a.writeFrame(opPing, true, []byte("hi")) // allowed between fragments
	a.writeFrame(opContinuation, true, msg[4:])
	// The pong comes back as a control frame, which next() skips.
	a.expect(savedMsg(1))
	if got := loaded(t, store, "b1"); !equalUpdates(got, [][]byte{[]byte("fragmented")}) {
		t.Errorf("stored %q", got)
	}
}

type failingStorage struct {
	Storage
	fail bool
}

func (f *failingStorage) Append(ctx context.Context, id string, u []byte) error {
	if f.fail {
		return errors.New("disk full")
	}
	return f.Storage.Append(ctx, id, u)
}

func TestStorageFailureIsNotAcknowledged(t *testing.T) {
	store := &failingStorage{Storage: MemoryStorage(), fail: true}
	_, srv := newTestServer(t, store, nil)
	a := mustDial(t, srv, "/sync/b1?token=w")
	a.join()
	a.send(syncMsg(syncUpdate, []byte("x")))
	if got := a.expectClose(); got.code != 1011 {
		t.Errorf("close code %d", got.code)
	}
}

func equalUpdates(a, b [][]byte) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if !bytes.Equal(a[i], b[i]) {
			return false
		}
	}
	return true
}
