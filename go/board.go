package inkspace

import (
	"context"
	"sync"
)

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
		b.broadcast(c, msg)
		c.rememberClocks(d.bytes())
	case msgQueryAwareness:
		// The others answer with their presence, which is relayed back as awareness.
		b.broadcast(c, msg)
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
