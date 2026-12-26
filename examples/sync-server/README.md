# Example sync servers

The same small inkspace sync server in four languages, with no dependencies beyond the
standard library (the WebSocket handshake and framing included). The protocol is described
in [docs/sync-protocol.md](../../docs/sync-protocol.md).

- **Go:** use the [Go package](../../go) in your app. [`go/main.go`](go/main.go) runs it as
  a standalone server, and is the one checked here.
- **Python, Rust, Node:** each is one file, a starting point to copy into your backend.

| Language | File | Run |
| --- | --- | --- |
| Go 1.22+ | [`go/main.go`](go/main.go), using [the Go package](../../go) | `go -C examples/sync-server/go run .` |
| Python 3.11+ | [`python/server.py`](python/server.py) | `python3 examples/sync-server/python/server.py` |
| Rust 1.75+ | [`rust/src/main.rs`](rust/src/main.rs) | `cargo run --release --manifest-path examples/sync-server/rust/Cargo.toml` |
| Bun, or Node 22+ | [`node/server.mjs`](node/server.mjs) | `bun examples/sync-server/node/server.mjs` |

Then point a board at it:

```ts
createInkspace(el, { sync: { url: 'ws://localhost:8790/sync', docId: 'demo' } })
```

## What they do

- Serve `ws://<host>:<PORT>/sync/<docId>` (default port 8790). A board id is 1 to 64 (Go: 128)
  characters from `A-Z a-z 0-9 _ -`. Anything else is refused, so ids can't reach files
  outside the data directory.
- Store each board as `DATA_DIR/<docId>.log` (default `./data`). The file is a list of Yjs
  updates, each a 4-byte big-endian length followed by the update bytes. The server
  appends to it and syncs it to disk before acknowledging with `saved`.
- Relay edits and presence between everyone on a board, and tell the others when someone
  leaves.
- Compact the log whenever a writer connects (see
  [Writing a server](../../docs/sync-protocol.md#writing-a-server)).
- Decide access in `authorize(docId, token)`: `"write"`, `"read"` or refuse. With
  neither `WRITE_TOKEN` nor `READ_TOKEN` set, everyone may write, which is fine on your own
  machine. They listen on every network interface, so set the tokens (or a firewall)
  before running one on a shared network. With either set, `?token=` must match one of them, and anything else is refused
  with close code 4403. Replace `authorize` with your app's session check.

They don't decode Yjs updates, so unlike `@inkspace/server` they can't check the authors
of comments stored in a board. Keep comments in your own backend with the SDK's `comments`
adapter if authorship matters (the Go package can then offer a "view and comment" role). They also keep no SQL projection and have no
REST or MCP API. See
[What the Bun server adds](../../docs/sync-protocol.md#what-the-bun-server-adds).

## Behaviour, precisely

Every implementation follows these rules, and [`conformance.ts`](conformance.ts) checks
them:

1. **Handshake.** Accept `GET /sync/<docId>` WebSocket upgrades (RFC 6455:
   `Sec-WebSocket-Accept` = base64(SHA-1(key + `258EAFA5-E914-47DA-95CA-C5AB0DC85B11`))).
   Percent-decode the id, then validate it. Answer other paths with HTTP 404, and an
   invalid id with 400.
2. **Access.** After the upgrade, call `authorize`. If it refuses, send
   `[2, 0, string "access denied"]` and close with code 4403. Otherwise send the session
   message: `[4, string JSON {"docId", "readOnly", "canComment"}]`, where `canComment`
   equals `!readOnly`.
3. **Client step 1** (`[0, 0, bytes]`). The first time on a connection: send every stored
   update as `[0, 2, bytes update]`, then an empty step 2 `00 01 02 00 00`. Then, if the
   connection may write, send step 1 with an empty state vector, `00 00 01 00`, and
   remember the log position at that moment (the "mark"). On later step 1s, send just the
   empty step 2.
4. **Client step 2** (`[0, 1, bytes update]`). From a writer that is answering the
   server's step 1 (the first step 2 after the mark): replace every stored record that
   came before the mark with this update, as one record. Rewrite the file atomically
   (write a temporary file, sync it, rename it over). Forward the update to the board's
   other connections as `[0, 2, bytes update]`. Any other step 2 from a writer is treated
   like an update, and so is this one if another writer compacted the log after this
   connection's mark was taken (its mark no longer points at the records its snapshot
   covers). Keep a compaction counter per board and store it with the mark to tell.
5. **Client update** (`[0, 2, bytes update]`). From a writer: append it to the log and
   sync to disk, then forward it unchanged to the board's other connections. From a reader:
   ignore it.
6. **Saved.** Count the step 2 and update frames received on each connection, whether
   stored or ignored. After storing (or ignoring) one, send `[5, varuint count]`.
7. **Awareness** (`[1, bytes]`). Forward the whole message to the board's other
   connections. Also parse it (a varuint count, then per entry: varuint client id, varuint
   clock, string state) and remember each client id's latest clock for this connection.
   When the socket closes, send the others one awareness message listing each of those ids
   with clock + 1 and the state `null`.
8. **Query awareness** (`[3]`). Forward it to the board's other connections. They answer
   with their presence, which is relayed back as in rule 7.
9. **WebSocket details.** Accept masked client frames, including fragmented ones (with
   continuation frames). Answer pings with pongs, and answer a close with a close. Reply
   with unmasked binary frames. Refuse messages over 16 MiB with close code 1009. Ignore
   unknown message types.
10. **Concurrency.** Handle each board's messages one at a time: the order of stored
    records must match the order in which updates were forwarded. Different boards are
    independent.
11. **Shutdown.** Exit cleanly on SIGINT and SIGTERM.

## Checking a server

```sh
bun examples/sync-server/conformance.ts -- go -C examples/sync-server/go run .
bun examples/sync-server/conformance.ts -- python3 examples/sync-server/python/server.py
bun examples/sync-server/conformance.ts -- cargo run --release --manifest-path examples/sync-server/rust/Cargo.toml
bun examples/sync-server/conformance.ts -- node examples/sync-server/node/server.mjs
```

The script starts the server several times, with `PORT`, `DATA_DIR`, `WRITE_TOKEN` and
`READ_TOKEN` set, and runs the real inkspace provider against it. To check a server that
is already running (this skips the restart and token checks), pass
`--url ws://127.0.0.1:8790/sync`.
