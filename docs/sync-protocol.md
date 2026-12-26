# Without the Bun server: storage, sync and the wire protocol

`@inkspace/server` is one way to load, save and sync boards. You don't need it. This guide
covers the other ways:

1. [Save and load boards yourself](#save-and-load-boards-yourself), with no live
   collaboration and any backend.
2. [Sync over your own transport](#sync-over-your-own-transport), when your app already
   has a real-time channel.
3. [Use the Go package](#go-backends) on a Go backend: live sync inside your existing
   HTTP server, with your login and your database.
4. [Speak the wire protocol](#the-wire-protocol), so the built-in provider (`sync: { url,
   docId }`) talks to a server you write in any language. There are
   [example servers](#example-servers) in Go, Python, Rust and Bun/Node, with no
   dependencies.

A board is a [Yjs](https://yjs.dev) document (`Y.Doc`). Everything below comes down to
moving Yjs updates, which are opaque byte strings, between browsers and your storage. Your
server doesn't need to understand them.

- [Save and load boards yourself](#save-and-load-boards-yourself)
- [The default page](#the-default-page)
- [Sync over your own transport](#sync-over-your-own-transport)
- [Go backends](#go-backends)
- [The wire protocol](#the-wire-protocol)
- [Writing a server](#writing-a-server)
- [Example servers](#example-servers)

## Save and load boards yourself

Pass your own `Y.Doc`, filled from your storage, and save what changes:

```ts
import * as Y from 'yjs'
import { createInkspace } from '@inkspace/core'

const doc = new Y.Doc()
const saved = await fetch(`/api/boards/${id}`).then((r) => r.arrayBuffer())
if (saved.byteLength) Y.applyUpdate(doc, new Uint8Array(saved), 'load')

const inkspace = createInkspace(el, { doc })

// Every change is a small binary update. Store them all, in order.
doc.on('update', (update: Uint8Array, origin: unknown) => {
  if (origin === 'load') return
  void fetch(`/api/boards/${id}/updates`, { method: 'POST', body: update })
})
```

On the server, keep an append-only list of updates per board and return them joined
together. Yjs applies updates in any order and ignores duplicates, so the list can be
replayed safely. When it grows, replace it with one snapshot. Either have a browser
upload `Y.encodeStateAsUpdate(doc)` and swap it for the updates it has seen, or merge the
list with a Yjs implementation (`Y.mergeUpdates` in JavaScript; `yrs` in Rust; `pycrdt` in
Python).

Two rules keep a self-stored board healthy:

- **Store every update.** Don't filter or edit them. Each update can depend on earlier
  ones, so dropping one can make later edits from the same browser fail to apply. That
  includes the [default page](#the-default-page).
- **Don't save JSON for boards people edit together.** `editor.store.toJSON()` and
  `loadSnapshot()` are fine for exports, templates and backups. A board rebuilt from JSON
  is a new document, so edits made against the old one won't merge into it.

To render a board read-only from JSON (a preview, say), `loadSnapshot` into a fresh store
and pass `readOnly: true`.

## The default page

Every board needs a page. When a board has none, the first editor to open it creates
`page:main`. inkspace writes that page under a fixed Yjs client id
(`DEFAULT_PAGE_CLIENT_ID`, which is 1), so every browser produces the same update, byte
for byte. Ten browsers opening an empty board make one page, not ten competing ones.

If your server only stores updates that came from "real" edits and skips this one, nothing
breaks: every browser recreates the identical page, and later edits that depend on it
still apply. You can also store it up front when you create a board:
`getDefaultPageUpdate()` returns the bytes.

When you load a board yourself, create the editor after the saved state is in the doc. An
editor created on an empty doc adds the default page straight away. To wait for your
data, pass `createDefaultPage: false` and call `editor.store.ensureDefaultPage()` once it
has loaded.

## Sync over your own transport

If your app already has a WebSocket, a WebRTC mesh or a pub/sub channel, connect the
`Y.Doc` to it like any Yjs document:

```ts
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness'

const doc = new Y.Doc()
const awareness = new Awareness(doc) // cursors, selections, names
const inkspace = createInkspace(el, { doc, awareness })

doc.on('update', (update, origin) => {
  if (origin !== 'remote') channel.send({ type: 'update', update })
})
awareness.on('update', ({ added, updated, removed }, origin) => {
  if (origin === 'remote') return
  channel.send({ type: 'presence', update: encodeAwarenessUpdate(awareness, [...added, ...updated, ...removed]) })
})
channel.onmessage = (msg) => {
  if (msg.type === 'update') Y.applyUpdate(doc, msg.update, 'remote')
  if (msg.type === 'presence') applyAwarenessUpdate(awareness, msg.update, 'remote')
}
```

When a peer joins, send it the full state (`Y.encodeStateAsUpdate(doc)`), and send it
your awareness state too. Any existing Yjs provider works as well (`y-websocket`,
`y-webrtc`, Liveblocks, Hocuspocus and so on). inkspace only needs the `doc` and
`awareness`.

## Go backends

[`github.com/codingcoffee/inkspace/go`](../go/README.md) is the sync server as a Go package, using
only the standard library. It's an `http.Handler`, so it mounts in your router. Your
sessions decide access in one function, and boards are stored in your database through
`database/sql` (Postgres, SQLite, MySQL) or in files:

```go
store, _ := inkspace.SQLStorage(db, inkspace.Postgres, "")
store.CreateTable(ctx)

boards, _ := inkspace.New(inkspace.Options{
	Storage: store,
	Authorize: func(r *http.Request, boardID string) (inkspace.Access, error) {
		user, ok := sessionUser(r)
		if !ok {
			return inkspace.Access{}, inkspace.ErrUnauthorized
		}
		return inkspace.Access{User: inkspace.User{ID: user.ID, Name: user.Name}, CanWrite: canEdit(user, boardID)}, nil
	},
})
mux.Handle("/sync/", boards)
```

It handles the whole protocol below: sync, presence (with cursor names checked against
the signed-in user), the saved signal, read-only access and compaction. It can also close
a board's connections when access changes, and delete boards. Its `engine` module reads
boards and applies agent operations and Mermaid diagrams on the server, for an AI
assistant. Its [guide](../go/README.md) covers comments, storage, shutdown and running more
than one instance.

## The wire protocol

The built-in provider (`createInkspace(el, { sync: { url, docId } })`) speaks the
`y-websocket` protocol plus three inkspace messages. Implement this and the provider,
the cursors, the "view only" banner and the saved signal all work against your server.

### Connection

The provider opens `<url>/<docId>?<params>`, for example
`wss://example.com/sync/roadmap?token=abc`. `params` comes from `sync.params`, usually an
auth token: browsers can't set headers on a WebSocket. Every message is one binary
WebSocket frame.

### Encoding

Messages are built from these pieces (the encoding of `lib0`, which Yjs uses):

| Piece | Encoding |
| --- | --- |
| varuint | Unsigned LEB128: 7 bits per byte, least significant first, high bit set on every byte but the last. |
| bytes | A varuint length, then the bytes. |
| string | A varuint byte length, then UTF-8. |

Each message starts with a varuint message type:

| Type | Name | Direction | Payload |
| --- | --- | --- | --- |
| 0 | sync | both | A varuint sync type, then bytes. See below. |
| 1 | awareness | both | bytes: an awareness update. |
| 2 | auth denied | server → client | varuint `0`, then a string reason. The server closes the socket next. |
| 3 | query awareness | client → server | Nothing. Asks for everyone's presence. |
| 4 | session | server → client | A string of JSON: `{ docId, readOnly, canComment?, user? }`. |
| 5 | saved | server → client | A varuint count. See [Saved](#saved). |

Sync messages (type 0):

| Sync type | Name | Payload |
| --- | --- | --- |
| 0 | step 1 | bytes: the sender's Yjs state vector. "Send me what I don't have." |
| 1 | step 2 | bytes: a Yjs update, answering a step 1. |
| 2 | update | bytes: a Yjs update, a live edit. |

Some exact byte strings are useful when the server doesn't run Yjs:

| Message | Bytes |
| --- | --- |
| step 1 with an empty state vector ("send me everything") | `00 00 01 00` |
| step 2 with an empty update | `00 01 02 00 00` |
| saved, count 1 | `05 01` |

An awareness update is a varuint count, then for each entry a varuint client id, a
varuint clock and a string: the JSON state, or `null` when that client left. A state looks
like `{"user":{"id":"u1","name":"Ada","color":"#e03131"},"cursor":{"x":10,"y":20},
"pageId":"page:main","selection":[]}`. For each client id, the entry with the highest
clock wins.

### A session

```
client                                  server
  |---- open <url>/<docId>?token=… ------->|  check access; 4401/4403/4404 + close if refused
  |<--- session {readOnly, canComment} ----|
  |<--- sync step 1 (server state) --------|
  |---- sync step 1 (client state) ------->|
  |---- awareness (my presence) ---------->|  relay to everyone else on the board
  |---- query awareness ------------------>|
  |<--- awareness (everyone's presence) ---|
  |<--- sync step 2 (what client lacks) ---|  the client now counts as synced
  |---- sync step 2 (what server lacks) -->|  includes edits made while offline
  |<--- saved n ---------------------------|
  |<=== sync update / awareness, both ways |  relay updates to everyone else; store them
  |---- sync step 1 (every 30 s) --------->|  answer with step 2, which may be empty
```

- **The server's step 1** can come at any point. `@inkspace/server` sends it right after
  the session, as drawn above. A server that doesn't run Yjs sends it after answering the
  client's step 1 (see [Writing a server](#writing-a-server)).
- **Synced.** The provider sets `synced` when it receives the first step 2. Send one even
  when there's nothing to send (`00 01 02 00 00`), or the board never shows as loaded.
- **Ordering.** The provider handles messages in the order they arrive. A step 2 sent
  after a batch of updates arrives after them.
- **Updates.** Apply or store every step 2 and update from a client that may write, then
  forward it unchanged, as a sync update (`00 02 …`), to every other client on the board.
  Each update is self-contained, and duplicates are harmless.
- **Read-only.** When the session says `readOnly: true`, ignore that client's step 2 and
  update messages. Still answer its step 1, so it receives the board.
- **canComment.** `canComment: true` with `readOnly: true` is a "can view and comment"
  user. The UI then lets them comment. Your server decides whether to accept those
  updates. To accept only comments, the server has to understand the update (see
  [What the Bun server adds](#what-the-bun-server-adds)). Leave `canComment` out and it
  defaults to `!readOnly`.
- **user.** When you know who the user is, send `{ id, name, color? }` in the session. The
  editor then uses that identity for comments and cursors.
- **Refusing a connection.** Browsers can't read the HTTP status of a refused WebSocket
  handshake. Accept the socket, send `auth denied` with a reason, then close it with code
  4401 (not signed in), 4403 (no access) or 4404 (no such board). The provider stops
  reconnecting on any 44xx code. Otherwise it reconnects with backoff.
- **Presence.** Relay awareness messages to every other client on the board. When a socket
  closes, tell the others its clients left: an awareness update with each of its client
  ids, its last clock plus one, and the state `null`. Otherwise their cursors stay until
  they time out after 30 seconds.

### Saved

The `saved` message tells a client its edits are stored. Its count is the number of
document frames (sync step 2 and sync update messages) the server has received from this
client on this connection and finished with: stored durably, or refused for lack of
permission. The count is cumulative, and each new connection starts again at zero.

The provider counts the frames it sends and sets `provider.saved` to true once the server
has acknowledged all of them, so your app can say "Saved" or warn before leaving:

```ts
const { provider } = createInkspace(el, { sync: { url, docId } })
provider!.saved.subscribe((saved) => (status.textContent = saved ? 'Saved' : 'Saving…'))
window.addEventListener('beforeunload', (e) => {
  if (!provider!.saved.peek()) e.preventDefault()
})
await provider!.whenSaved() // e.g. before navigating away in a single-page app
```

`saved` turns false on every local edit, and stays false while offline until the edits
have reached the server and been acknowledged. A server that never sends `saved` leaves it
false after the first edit. `synced` still works.

## Writing a server

A server that follows the rules above can store Yjs updates without decoding them. The
[example servers](#example-servers) work this way. For each board they keep a file of
length-prefixed updates, and on each connection they:

1. Check access, and send `session`.
2. Answer the client's first step 1 by sending every stored update as a sync update
   message, then an empty step 2, then their own step 1 with an empty state vector
   (`00 00 01 00`). Later step 1s (the 30-second heartbeat) get just an empty step 2.
3. Compact on the client's reply. The step 2 that answers the server's "send me
   everything" contains the client's whole document, which includes every update the
   server sent before asking. The server replaces those stored updates with that one
   snapshot, and the log stays short without the server ever running Yjs.
4. Store each update from a writer (appending to the file and syncing it to disk),
   forward it to the other clients, then send `saved`.
5. Relay awareness, and broadcast removals when a socket closes.

Only writers can trigger compaction. A writer could already delete everything with
ordinary edits, so this gives them no new power.

### What the Bun server adds

`@inkspace/server` runs Yjs, so it can do what a relay can't:

- It computes exact diffs for step 1 and step 2 rather than resending the log.
- It checks comment authors: every comment message a client adds must carry the
  signed-in user's id and name. That stops anyone with write access from posting as
  someone else.
- It enforces "can view and comment": those users can change only comments, and can
  delete only their own messages.
- It keeps readable `shapes` and `comments` tables in SQLite or Postgres, and serves the
  REST API and MCP tools for agents.

To get these in another language, apply updates to a Yjs document with a port such as
[yrs](https://github.com/y-crdt/y-crdt) (Rust, with bindings for Python, Ruby, .NET and
WASM) or [pycrdt](https://github.com/jupyter-server/pycrdt). Then
`packages/server/src/comment-guard.ts` is the logic to port.

## Example servers

[`examples/sync-server/`](../examples/sync-server) has the same server in four languages,
using only the standard library (the WebSocket handshake and framing included). The
Python, Rust and Node ones are each a single file to copy. The Go one runs the
[Go package](../go/README.md) as a standalone server:

| Language | Run |
| --- | --- |
| Go | `go -C examples/sync-server/go run .` |
| Python 3.11+ | `python3 examples/sync-server/python/server.py` |
| Rust | `cargo run --manifest-path examples/sync-server/rust/Cargo.toml` |
| Bun or Node 22+ | `bun examples/sync-server/node/server.mjs` or `node examples/sync-server/node/server.mjs` |

Each listens on port 8790 (set `PORT`), stores boards under `./data` (set `DATA_DIR`) and
serves `ws://localhost:8790/sync/<docId>`. Point a board at it:

```ts
createInkspace(el, { sync: { url: 'ws://localhost:8790/sync', docId: 'demo' } })
```

Access is decided in one function, `authorize`, near the top of each file. By default
everyone may write. Set `WRITE_TOKEN` and `READ_TOKEN`, and the token in `?token=` then
decides between writing, reading and being refused. Replace `authorize` with your own
session check.

`examples/sync-server/conformance.ts` runs the real browser provider against a server
and checks syncing, storage across restarts, compaction, read-only access, presence and
the saved signal:

```sh
bun examples/sync-server/conformance.ts -- go -C examples/sync-server/go run .
```
