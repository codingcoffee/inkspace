package inkspace

import (
	"bytes"
	"context"
	"encoding/json"
	"sync"
	"time"
)

// maxPresenceIDs caps the presence (awareness) client ids one connection may speak
// for. The provider uses one per board; the cap only stops a client from making the
// server remember unbounded ids.
const maxPresenceIDs = 16

// A board is loaded while anyone has it open. Its mutex serializes everything that
// happens on it, so updates are stored in the order they are forwarded.
type board struct {
	id string

	refs int // connections joining or joined; guarded by Server.mu

	loadOnce sync.Once
	loadErr  error

	mu          sync.Mutex
	updates     [][]byte // what Storage holds, in the same order
	compactions int      // bumped on every compaction, so stale marks can be spotted
	deleted     bool
	clients     map[*client]struct{}
	announced   map[uint64]*announcement // presence the server shows itself, by client id
}

// announcement is a presence shown by the server rather than a browser, such as an
// agent's cursor (Server.Announce).
type announcement struct {
	clock uint64
	state []byte
	timer *time.Timer
}

type client struct {
	ws       *wsConn
	docID    string
	user     User
	canWrite bool
	answered bool // has had its first step 1 answered
	// When we sent our step 1: how many updates were stored, and how many
	// compactions had happened. hasMark is cleared when the reply arrives.
	hasMark         bool
	mark            int
	markCompactions int
	received        uint64            // step 2 and update frames received, for "saved"
	clocks          map[uint64]uint64 // awareness client id -> latest clock seen here
	owned           map[uint64]bool   // awareness client ids this connection has claimed
}

func (b *board) broadcast(from *client, msg []byte) {
	for other := range b.clients {
		if other != from {
			other.ws.sendBinary(msg)
		}
	}
}

// handle processes one message from c. It reports whether the board changed.
func (b *board) handle(s *Server, c *client, msg []byte) (changed bool, err error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if b.deleted {
		return false, nil
	}
	d := decoder{buf: msg}
	switch d.uint() {
	case msgSync:
		kind, payload := d.uint(), d.bytes()
		if d.bad {
			return false, nil
		}
		switch kind {
		case syncStep1:
			b.answerStep1(c)
		case syncStep2, syncUpdate:
			c.received++
			switch {
			case !c.canWrite: // a reader's edits are counted and acknowledged, never stored
			case isEmptyUpdate(payload):
				if kind == syncStep2 {
					c.hasMark = false // nothing to store, and no snapshot to compact with
				}
			default:
				if err := b.store(s, c, kind, payload, msg); err != nil {
					return false, err
				}
				changed = true
			}
			c.ws.sendBinary(appendUint(appendUint(nil, msgSaved), c.received))
		}
	case msgAwareness:
		update := b.ownPresence(c, d.bytes())
		if update == nil {
			return false, nil
		}
		b.broadcast(c, appendBytes([]byte{msgAwareness}, update))
		c.rememberClocks(update)
	case msgQueryAwareness:
		// The others answer with their presence, which is relayed back as awareness.
		b.broadcast(c, msg)
		if len(b.announced) > 0 {
			update := appendUint(nil, uint64(len(b.announced)))
			for id, a := range b.announced {
				update = appendBytes(appendUint(appendUint(update, id), a.clock), a.state)
			}
			c.ws.sendBinary(appendBytes([]byte{msgAwareness}, update))
		}
	}
	return changed, nil // unknown message types are ignored
}

// isEmptyUpdate reports whether a Yjs update changes nothing: no structs, no deletes.
func isEmptyUpdate(update []byte) bool {
	return len(update) == 2 && update[0] == 0 && update[1] == 0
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
	msgs := make([][]byte, 0, len(b.updates)+2)
	for _, update := range b.updates {
		msgs = append(msgs, appendBytes([]byte{msgSync, syncUpdate}, update))
	}
	msgs = append(msgs, emptyStep2)
	if c.canWrite {
		// Ask for the client's whole document. Its reply contains every update sent
		// above, so it can replace them: that is how storage stays small.
		msgs = append(msgs, emptyStep1)
		c.hasMark, c.mark, c.markCompactions = true, len(b.updates), b.compactions
	}
	c.ws.sendBinaries(msgs)
}

// store saves a writer's step 2 or update and forwards it to the others.
func (b *board) store(s *Server, c *client, kind uint64, update, msg []byte) error {
	ctx, cancel := context.WithTimeout(context.Background(), s.opts.StorageTimeout)
	defer cancel()
	answersOurStep1 := kind == syncStep2 && c.hasMark
	c.hasMark = false
	// If another writer compacted since the mark was taken, the mark no longer counts
	// the updates this snapshot covers, so it is stored as a plain update instead.
	if answersOurStep1 && c.mark > 0 && c.markCompactions == b.compactions {
		if err := s.opts.Storage.Compact(ctx, b.id, c.mark, update); err != nil {
			return err
		}
		b.updates = append([][]byte{update}, b.updates[c.mark:]...)
		b.compactions++
	} else {
		if err := s.opts.Storage.Append(ctx, b.id, update); err != nil {
			return err
		}
		b.updates = append(b.updates, update)
	}
	if kind == syncStep2 {
		msg = appendBytes([]byte{msgSync, syncUpdate}, update) // others get it as an update
	}
	b.broadcast(c, msg)
	return nil
}

// ownPresence filters a presence (awareness) update from c before it is relayed:
// it drops entries for client ids another connection on the board has claimed, and
// for a signed-in user it sets the state's user id and name (and colour, if the
// app gave one) to the ones Authorize returned, so nobody can show up under someone
// else's name. It returns nil if nothing is left.
func (b *board) ownPresence(c *client, update []byte) []byte {
	d := decoder{buf: update}
	n := d.uint()
	if d.bad {
		return nil
	}
	var out []byte
	kept := uint64(0)
	for ; n > 0; n-- {
		id, clock, state := d.uint(), d.uint(), d.bytes()
		if d.bad {
			return nil
		}
		if !c.owned[id] {
			if len(c.owned) >= maxPresenceIDs || b.presenceOwner(id) != nil || b.announced[id] != nil {
				continue
			}
			c.owned[id] = true
		}
		if c.user.ID != "" && string(state) != "null" {
			var ok bool
			if state, ok = withUser(state, c.user); !ok {
				continue
			}
		}
		out = appendUint(out, id)
		out = appendUint(out, clock)
		out = appendBytes(out, state)
		kept++
	}
	if kept == 0 {
		return nil
	}
	return append(appendUint(nil, kept), out...)
}

// presenceOwner returns the connection on the board that claimed a presence id.
func (b *board) presenceOwner(id uint64) *client {
	for other := range b.clients {
		if other.owned[id] {
			return other
		}
	}
	return nil
}

// withUser sets state.user.id and .name (and .color when given) in a presence
// state, keeping its other fields. It reports false for a state that isn't a JSON
// object.
func withUser(state []byte, u User) ([]byte, bool) {
	dec := json.NewDecoder(bytes.NewReader(state))
	dec.UseNumber()
	var parsed map[string]any
	if err := dec.Decode(&parsed); err != nil || parsed == nil {
		return nil, false
	}
	user, _ := parsed["user"].(map[string]any)
	if user == nil {
		user = map[string]any{}
	}
	user["id"], user["name"] = u.ID, u.Name
	if u.Color != "" {
		user["color"] = u.Color
	}
	parsed["user"] = user
	out, err := json.Marshal(parsed)
	return out, err == nil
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
