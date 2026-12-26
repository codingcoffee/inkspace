package inkspace

import (
	"context"
	"encoding/json"
	"errors"
	"hash/fnv"
	"log/slog"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"sync"
	"time"
)

// User is who a connection belongs to. The browser adopts it, so cursors and new
// comments carry the name your app knows, not one typed into the canvas.
type User struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color,omitempty"` // a CSS colour for the cursor; optional
}

// Access is what Authorize grants a connection.
type Access struct {
	User User
	// CanWrite lets the connection change the board. Without it the board is read
	// only: the connection sees live changes, and its edits are ignored.
	CanWrite bool
	// CanComment shows the comment tool on a read-only board. Set it only if your
	// app stores comments itself, through the SDK's comments adapter: comments made
	// on the board by a read-only connection would be ignored like any other edit.
	// Writers can always comment.
	CanComment bool
}

// Errors Authorize returns to refuse a connection. The browser gets the matching
// close code and stops reconnecting. Any other error closes the connection as a
// server error (1011), and the browser tries again later.
var (
	ErrUnauthorized = errors.New("inkspace: not signed in") // close code 4401
	ErrForbidden    = errors.New("inkspace: access denied") // close code 4403
	ErrNotFound     = errors.New("inkspace: no such board") // close code 4404
)

// Options configure a Server. Storage and Authorize are required.
type Options struct {
	// Storage keeps the boards. See FileStorage, SQLStorage and MemoryStorage.
	Storage Storage

	// Authorize decides who may open a board, with your app's own sessions and
	// permissions. It runs once per connection, before the WebSocket is accepted,
	// with the original request: cookies, headers and the query string the provider
	// was given in its sync.params (browsers can't set headers on a WebSocket).
	// Return one of ErrUnauthorized, ErrForbidden or ErrNotFound to refuse.
	Authorize func(r *http.Request, docID string) (Access, error)

	// DocID picks the board id out of the request. By default it is the last path
	// segment, which must match [A-Za-z0-9_-]{1,128}; with Go 1.22 route patterns,
	// use func(r *http.Request) (string, error) { return r.PathValue("id"), nil }.
	// Return an error to answer 400 Bad Request.
	DocID func(r *http.Request) (string, error)

	// AllowedOrigins lists the browser origins (scheme://host[:port]) that may
	// connect from another site, or "*" for any. Pages on the server's own host are
	// always allowed, and so are clients that send no Origin (not browsers). This
	// stops other websites from opening boards with your users' cookies.
	AllowedOrigins []string

	// OnChange is called after a writer's edit to a board is stored, from that
	// connection's goroutine. Use it to note "last edited by" or to notify people;
	// keep it quick, or start a goroutine.
	OnChange func(docID string, user User)

	// MaxMessageSize is the largest message a browser may send, in bytes (default
	// 16 MiB). Larger ones close the connection with code 1009.
	MaxMessageSize int64
	// IdleTimeout drops connections that send nothing for this long (default 90s).
	// The provider sends something at least every 30 seconds.
	IdleTimeout time.Duration
	// StorageTimeout bounds each Storage call (default 15s).
	StorageTimeout time.Duration
	// Logger receives storage failures and other server errors (default slog.Default()).
	Logger *slog.Logger
}

// defaultDocID is the pattern the default DocID accepts.
var defaultDocID = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

// Server is an http.Handler that runs the inkspace sync protocol over WebSockets.
// Each board is loaded from Storage when the first person opens it and kept in
// memory while anyone has it open.
//
// Every connection to a board must reach the same Server: run one instance, or
// route each board id to one instance. Two instances serving the same board
// would neither see each other's edits live nor compact its storage safely.
type Server struct {
	opts Options
	log  *slog.Logger

	mu      sync.Mutex
	boards  map[string]*board
	clients map[*client]struct{}
	closed  bool
	wg      sync.WaitGroup
}

// New returns a Server. Mount it wherever the provider's sync.url points, e.g.
//
//	mux.Handle("/sync/", sync)  // the provider's url "wss://app.example.com/sync"
func New(opts Options) (*Server, error) {
	if opts.Storage == nil {
		return nil, errors.New("inkspace: Options.Storage is required")
	}
	if opts.Authorize == nil {
		return nil, errors.New("inkspace: Options.Authorize is required")
	}
	if opts.MaxMessageSize <= 0 {
		opts.MaxMessageSize = 16 << 20
	}
	if opts.IdleTimeout <= 0 {
		opts.IdleTimeout = 90 * time.Second
	}
	if opts.StorageTimeout <= 0 {
		opts.StorageTimeout = 15 * time.Second
	}
	log := opts.Logger
	if log == nil {
		log = slog.Default()
	}
	return &Server{opts: opts, log: log, boards: map[string]*board{}, clients: map[*client]struct{}{}}, nil
}

func (s *Server) docID(r *http.Request) (string, error) {
	if s.opts.DocID != nil {
		return s.opts.DocID(r)
	}
	path := r.URL.EscapedPath()
	id, err := url.PathUnescape(path[strings.LastIndexByte(path, '/')+1:])
	if err != nil || !defaultDocID.MatchString(id) {
		return "", ErrInvalidDocID
	}
	return id, nil
}

func (s *Server) originAllowed(r *http.Request) bool {
	origin := r.Header.Get("Origin")
	if origin == "" {
		return true
	}
	for _, o := range s.opts.AllowedOrigins {
		if o == "*" || strings.EqualFold(o, origin) {
			return true
		}
	}
	u, err := url.Parse(origin)
	return err == nil && u.Host != "" && strings.EqualFold(u.Host, r.Host)
}

// ServeHTTP accepts a WebSocket connection to one board.
func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	docID, err := s.docID(r)
	if err != nil || docID == "" {
		http.Error(w, "invalid board id", http.StatusBadRequest)
		return
	}
	if !isUpgrade(r) {
		w.Header().Set("Upgrade", "websocket")
		http.Error(w, "expected a WebSocket connection", http.StatusUpgradeRequired)
		return
	}
	if !s.originAllowed(r) {
		http.Error(w, "origin not allowed", http.StatusForbidden)
		return
	}
	s.mu.Lock()
	closed := s.closed
	if !closed {
		s.wg.Add(1)
	}
	s.mu.Unlock()
	if closed {
		http.Error(w, "shutting down", http.StatusServiceUnavailable)
		return
	}
	defer s.wg.Done()

	access, authErr := s.opts.Authorize(r, docID)
	ws, err := upgrade(w, r, s.opts.MaxMessageSize, s.opts.IdleTimeout)
	if err != nil {
		s.log.Warn("inkspace: websocket upgrade failed", "doc", docID, "err", err)
		return
	}
	if authErr != nil {
		s.refuse(ws, docID, authErr)
		return
	}
	s.serve(ws, docID, access)
}

// refuse tells the browser why it can't open the board, so it stops retrying.
func (s *Server) refuse(ws *wsConn, docID string, err error) {
	var code uint16
	switch {
	case errors.Is(err, ErrUnauthorized):
		code = 4401
	case errors.Is(err, ErrForbidden):
		code = 4403
	case errors.Is(err, ErrNotFound):
		code = 4404
	default:
		s.log.Error("inkspace: authorize failed", "doc", docID, "err", err)
		ws.close(1011, "server error")
		ws.finish(false)
		return
	}
	reason := strings.TrimPrefix(err.Error(), "inkspace: ")
	ws.sendBinary(appendBytes(appendUint(appendUint(nil, msgAuthDenied), 0), []byte(reason)))
	ws.close(code, reason)
	ws.finish(false)
}

func (s *Server) serve(ws *wsConn, docID string, access Access) {
	c := &client{
		ws: ws, docID: docID, user: access.User, canWrite: access.CanWrite,
		clocks: map[uint64]uint64{}, owned: map[uint64]bool{},
	}
	session := map[string]any{"docId": docID, "readOnly": !c.canWrite, "canComment": c.canWrite || access.CanComment}
	if access.User.ID != "" {
		session["user"] = access.User
	}
	info, _ := json.Marshal(session)
	ws.sendBinary(appendBytes(appendUint(nil, msgSession), info)) // before anything relayed

	b, err := s.join(c)
	if err != nil {
		if b != nil {
			s.leave(b, c)
		}
		if errors.Is(err, ErrNotFound) {
			ws.close(4404, "board deleted")
		} else {
			s.log.Error("inkspace: loading a board failed", "doc", docID, "err", err)
			ws.close(1011, "server error")
		}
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
				ws.close(1009, "message too big")
			case errors.Is(err, errProtocol):
				ws.close(1002, "protocol error")
			}
			break
		}
		changed, err := b.handle(s, c, msg)
		if err != nil {
			s.log.Error("inkspace: storing an update failed", "doc", docID, "err", err)
			ws.close(1011, "server error") // not acknowledged; the browser resends on reconnect
			break
		}
		if changed && s.opts.OnChange != nil {
			s.opts.OnChange(docID, c.user)
		}
	}
	s.leave(b, c)
	ws.finish(peerClosed)
}

// join adds c to its board, loading the board first if nobody has it open.
func (s *Server) join(c *client) (*board, error) {
	s.mu.Lock()
	s.clients[c] = struct{}{}
	s.mu.Unlock()
	b, err := s.open(c.docID)
	if err != nil {
		s.mu.Lock()
		delete(s.clients, c)
		s.mu.Unlock()
		return nil, err
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.deleted {
		return b, ErrNotFound
	}
	b.clients[c] = struct{}{}
	return b, nil
}

func (s *Server) leave(b *board, c *client) {
	s.mu.Lock()
	delete(s.clients, c)
	s.mu.Unlock()
	s.release(b) // the last one out unloads it; the next person to open it loads it again
	b.mu.Lock()  // after releasing Server.mu: the board may be busy storing
	defer b.mu.Unlock()
	if _, ok := b.clients[c]; !ok {
		return
	}
	delete(b.clients, c)
	// Tell the others this connection's cursors are gone, rather than letting them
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
}

// open returns a board, loaded, with a reference held; call release when done.
func (s *Server) open(docID string) (*board, error) {
	s.mu.Lock()
	b := s.boards[docID]
	if b == nil {
		b = &board{id: docID, clients: map[*client]struct{}{}}
		s.boards[docID] = b
	}
	b.refs++
	s.mu.Unlock()
	b.loadOnce.Do(func() {
		ctx, cancel := context.WithTimeout(context.Background(), s.opts.StorageTimeout)
		defer cancel()
		b.updates, b.loadErr = s.opts.Storage.Load(ctx, b.id)
	})
	if b.loadErr != nil {
		s.release(b)
		return nil, b.loadErr
	}
	return b, nil
}

func (s *Server) release(b *board) {
	s.mu.Lock()
	defer s.mu.Unlock()
	b.refs--
	if b.refs == 0 && s.boards[b.id] == b {
		delete(s.boards, b.id)
	}
}

// Updates returns a board's current Yjs updates, oldest first: what a browser
// opening it now would receive. Use them to read the board on the server, e.g.
// with the github.com/codingcoffee/inkspace/go/engine module.
func (s *Server) Updates(ctx context.Context, docID string) ([][]byte, error) {
	b, err := s.open(docID)
	if err != nil {
		return nil, err
	}
	defer s.release(b)
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.deleted {
		return nil, ErrNotFound
	}
	return append([][]byte(nil), b.updates...), nil
}

// Edit changes a board from the server. fn gets the board's current updates and
// returns one Yjs update to add (or nil for no change). The update is stored, sent
// live to everyone on the board, and reported to OnChange as made by user. fn runs
// while the board is locked, so no edit can land in between; keep it quick.
//
// The github.com/codingcoffee/inkspace/go/engine module builds on this to apply
// agent operations and Mermaid diagrams.
func (s *Server) Edit(ctx context.Context, docID string, user User, fn func(updates [][]byte) ([]byte, error)) error {
	b, err := s.open(docID)
	if err != nil {
		return err
	}
	defer s.release(b)
	changed, err := func() (bool, error) {
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.deleted {
			return false, ErrNotFound
		}
		update, err := fn(append([][]byte(nil), b.updates...))
		if err != nil || len(update) == 0 || isEmptyUpdate(update) {
			return false, err
		}
		ctx, cancel := context.WithTimeout(ctx, s.opts.StorageTimeout)
		defer cancel()
		if err := s.opts.Storage.Append(ctx, b.id, update); err != nil {
			return false, err
		}
		b.updates = append(b.updates, update)
		b.broadcast(nil, appendBytes([]byte{msgSync, syncUpdate}, update))
		return true, nil
	}()
	if changed && s.opts.OnChange != nil {
		s.opts.OnChange(docID, user)
	}
	return err
}

// Announce shows a presence that isn't a browser's, such as an agent's cursor, to
// everyone who has the board open, for ttl (30 seconds if 0). key names it, e.g.
// "agent:assistant": announcing the same key again moves it. state is presence
// JSON as the browser SDK uses it, e.g.
//
//	{"user":{"id":"agent:assistant","name":"Assistant","isAgent":true},"pageId":"page:main","cursor":{"x":120,"y":80}}
//
// Nothing happens if nobody has the board open.
func (s *Server) Announce(docID, key string, state []byte, ttl time.Duration) {
	if ttl <= 0 {
		ttl = 30 * time.Second
	}
	s.mu.Lock()
	b := s.boards[docID]
	s.mu.Unlock()
	if b == nil || len(state) == 0 {
		return
	}
	h := fnv.New32a()
	h.Write([]byte(key))
	id := uint64(h.Sum32())
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.deleted || b.presenceOwner(id) != nil {
		return
	}
	if b.announced == nil {
		b.announced = map[uint64]*announcement{}
	}
	a := b.announced[id]
	if a == nil {
		a = &announcement{}
		b.announced[id] = a
	} else {
		a.timer.Stop()
	}
	a.clock++
	a.state = append([]byte(nil), state...)
	b.broadcast(nil, presenceMsg(id, a.clock, a.state))
	a.timer = time.AfterFunc(ttl, func() {
		b.mu.Lock()
		defer b.mu.Unlock()
		if b.announced[id] != a {
			return
		}
		delete(b.announced, id)
		b.broadcast(nil, presenceMsg(id, a.clock+1, []byte("null")))
	})
}

func presenceMsg(id, clock uint64, state []byte) []byte {
	return appendBytes([]byte{msgAwareness}, appendBytes(appendUint(appendUint(appendUint(nil, 1), id), clock), state))
}

// Disconnect closes every connection to a board. The browsers reconnect at once
// and Authorize runs again, so call it after changing who may see or edit a board.
func (s *Server) Disconnect(docID string) {
	s.mu.Lock()
	b := s.boards[docID]
	s.mu.Unlock()
	if b == nil {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	for c := range b.clients {
		c.ws.close(1012, "access changed")
	}
}

// Delete deletes a board from Storage and closes its connections with code 4404,
// so the browsers stop reconnecting and don't upload their copy again.
func (s *Server) Delete(ctx context.Context, docID string) error {
	s.mu.Lock()
	defer s.mu.Unlock() // nobody may load the board until it is gone from Storage
	if b := s.boards[docID]; b != nil {
		delete(s.boards, docID)
		b.mu.Lock()
		b.deleted = true
		b.updates = nil
		for c := range b.clients {
			c.ws.close(4404, "board deleted")
		}
		b.mu.Unlock()
	}
	return s.opts.Storage.Delete(ctx, docID)
}

// Close closes every connection (code 1001, so browsers reconnect, to another
// instance if there is one) and waits for them to finish, or for ctx. Connections
// handed to the Server are not tracked by http.Server, so call it from
// http.Server.RegisterOnShutdown or after http.Server.Shutdown returns. Every
// acknowledged edit is already in Storage; Close waits for any write in progress.
func (s *Server) Close(ctx context.Context) error {
	s.mu.Lock()
	s.closed = true
	for c := range s.clients {
		c.ws.close(1001, "server shutting down")
	}
	s.mu.Unlock()
	done := make(chan struct{})
	go func() { s.wg.Wait(); close(done) }()
	select {
	case <-done:
		return nil
	case <-ctx.Done():
		s.mu.Lock()
		for c := range s.clients {
			c.ws.kill()
		}
		s.mu.Unlock()
		return ctx.Err()
	}
}
