# inkspace for Go

The inkspace sync server as a Go package. It keeps
[inkspace](https://inkspace.fun) boards in your database and syncs them live between
the people looking at them, inside your existing HTTP server and behind your own login.

```sh
go get github.com/codingcoffee/inkspace/go
```

- **Mounts in your router.** It's an `http.Handler`, so it works with `net/http`, chi,
  gin, echo or anything else that takes one.
- **Your login and permissions.** One function, `Authorize`, decides who can open a
  board and whether they can edit it, using your sessions.
- **Your database.** Boards are stored in one table, with whichever `database/sql`
  driver you already use (Postgres, SQLite, MySQL or MariaDB), or in files, or in your
  own storage.
- **The whole protocol.** Live sync, cursors and presence, the "saved" signal,
  read-only access, reconnects and storage compaction.
- **No dependencies.** It uses only the standard library, Go 1.22 or newer.
- **An AI assistant on the server.** The optional [engine](#reading-and-editing-boards-from-go)
  module reads boards and draws on them: agent operations and Mermaid diagrams, live
  for everyone watching.

## Quick start

```go
package main

import (
	"context"
	"database/sql"
	"log"
	"net/http"

	inkspace "github.com/codingcoffee/inkspace/go"
	_ "github.com/jackc/pgx/v5/stdlib" // or the driver you already use
)

func main() {
	db, err := sql.Open("pgx", "postgres://…")
	if err != nil {
		log.Fatal(err)
	}
	store, err := inkspace.SQLStorage(db, inkspace.Postgres, "")
	if err != nil {
		log.Fatal(err)
	}
	if err := store.CreateTable(context.Background()); err != nil { // or use your migrations
		log.Fatal(err)
	}

	boards, err := inkspace.New(inkspace.Options{
		Storage:   store,
		Authorize: authorize,
	})
	if err != nil {
		log.Fatal(err)
	}

	mux := http.NewServeMux()
	mux.Handle("/sync/", boards)
	// … the rest of your app
	log.Fatal(http.ListenAndServe(":8080", mux))
}
```

In the browser, point the board at it:

```ts
import { createInkspace } from '@inkspace/core'

createInkspace(el, {
  sync: { url: 'wss://app.example.com/sync', docId: boardId },
})
```

The board id is the last part of the path (`/sync/<boardId>`). It can use letters,
digits, `_` and `-`, up to 128 characters. To take it from somewhere else, set
`Options.DocID`. For example, with a Go 1.22 route pattern:

```go
mux.Handle("GET /boards/{id}/sync", boards)

inkspace.Options{
	DocID: func(r *http.Request) (string, error) { return r.PathValue("id"), nil },
	// …
}
```

## Who can open a board

`Authorize` runs once per connection, before the WebSocket is accepted. It gets the
original request, so your session cookie and middleware values are all there:

```go
func authorize(r *http.Request, boardID string) (inkspace.Access, error) {
	user, ok := sessionUser(r) // your session check
	if !ok {
		return inkspace.Access{}, inkspace.ErrUnauthorized // close code 4401
	}
	switch roleOn(user, boardID) { // your permissions
	case "editor":
		return inkspace.Access{User: asUser(user), CanWrite: true}, nil
	case "viewer":
		return inkspace.Access{User: asUser(user)}, nil
	case "":
		return inkspace.Access{}, inkspace.ErrForbidden // close code 4403
	}
	return inkspace.Access{}, inkspace.ErrNotFound // close code 4404
}

func asUser(u *User) inkspace.User {
	return inkspace.User{ID: u.ID, Name: u.Name, Color: u.Color} // Color is optional
}
```

- **Refusals.** `ErrUnauthorized`, `ErrForbidden` and `ErrNotFound` (wrapped or not)
  close the connection with 4401, 4403 or 4404, and the browser stops retrying. Any
  other error is treated as a server error: the browser gets code 1011 and tries again
  later.
- **Users.** The browser takes on the `User` you return. Cursors and new comments show
  the name your app knows, not one someone typed in. The server enforces it for
  cursors: whatever a browser sends, a signed-in person's cursor carries their own id
  and name, and nobody can take over someone else's cursor.
- **Read-only.** Without `CanWrite`, a person sees every change live, and their own
  edits are ignored.
- **Tokens instead of cookies.** Browsers can't set headers on a WebSocket. Pass a
  token as a query parameter with `sync: { params: { token } }` and read it with
  `r.URL.Query().Get("token")`.

### Other sites

Browsers send cookies with WebSocket connections, even to another site. To stop another
website opening boards as your users, the server refuses browser connections from
origins other than its own host. If your frontend runs on a different origin, list it:

```go
inkspace.Options{AllowedOrigins: []string{"https://app.example.com"}}
```

Use `"*"` only if `Authorize` doesn't rely on cookies.

## Comments

Writers can comment, and their comments are stored with the board.

If comments should live in your own database, next to the rest of your app's comments,
notifications and @mentions, pass the SDK's `comments` adapter in the browser. The
canvas then reads and writes comments through your REST endpoints, where your code
knows who is posting:

```ts
const api = `/api/boards/${boardId}/comments`
const send = (method: string, url: string, body?: unknown) =>
  fetch(url, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.statusText))))

createInkspace(el, {
  sync: { url: 'wss://app.example.com/sync', docId: boardId },
  comments: {
    list: () => send('GET', api),
    create: (thread) => send('POST', api, thread),
    update: (thread, change) => send('PATCH', `${api}/${thread.id}`, { thread, change }),
    delete: (id) => send('DELETE', `${api}/${id}`),
  },
})
```

Your endpoints receive and return comment threads as JSON (the `CommentThread` type in
`@inkspace/core`; see "Keeping comments in your own backend" in
[docs/sdk.md](../docs/sdk.md)). Set each new message's author from the session, never
from the request body. Returning the stored thread replaces the browser's copy, and a
failed request shows an error and reloads the list. To show other people's comments as
they're made, add `subscribe` to the adapter and call it from polling or from your
app's own live channel.

With the adapter, you can also let viewers comment without editing. Return
`CanComment: true` with a read-only `Access`, and those people get a short toolbar
(select, hand, laser, comment):

```go
case "commenter":
	return inkspace.Access{User: asUser(user), CanComment: true}, nil
```

If your backend has rules of its own about deleting, add `canDelete` to the adapter.
The canvas then hides the delete buttons your backend would refuse (it can only hide
buttons, never show more than a person's role allows):

```ts
canDelete: (thread, message) =>
  message ? message.authorId === me.id || iModerate : thread.messages.every((m) => m.authorId === me.id),
```

`message` is set for a single message's button, and left out for the button that
deletes the whole thread.

Only grant `CanComment` when you use the adapter. Without it, a read-only person's
comments would go into the board, where the server ignores them like any other edit.

The server doesn't decode board contents, so it can't check who wrote a comment stored
in the board. If authorship matters (it usually does in a team tool), use the adapter.
Your endpoints then decide who may post, edit or resolve what.

## Reading and editing boards from Go

An assistant in your app needs to read a board and draw on it. The
[engine](engine) module does that on the server: it describes a board for an AI
model, applies inkspace operations (create, connect, layout, …) and imports Mermaid
diagrams. Its edits are stored and appear live for everyone who has the board open,
with the agent's cursor showing where it worked.

```sh
go get github.com/codingcoffee/inkspace/go/engine
```

```go
import "github.com/codingcoffee/inkspace/go/engine"

eng, err := engine.New(engine.Options{})
if err != nil {
	log.Fatal(err)
}
assistant := engine.Boards{Server: boards, Engine: eng} // boards is your *inkspace.Server

// What's on the board, as text for the model (or "json", "markdown", "mermaid").
text, err := assistant.Read(ctx, boardID, engine.ReadOptions{})

// The model's tool call: a JSON array of operations.
opts := engine.ApplyOptions{Agent: "Assistant", User: inkspace.User{ID: user.ID, Name: user.Name}}
res, err := assistant.Apply(ctx, boardID, []byte(`[
  {"op": "create", "shape": {"id": "$api", "type": "rect", "text": "API"}},
  {"op": "create", "shape": {"id": "$db", "type": "ellipse", "text": "Postgres"}},
  {"op": "connect", "from": "$api", "to": "$db", "label": "reads"},
  {"op": "layout"}
]`), opts)
if err == nil && !res.OK {
	// Nothing changed; res.Errors says which op was wrong and why. Give it back to the model.
}

// Or a whole diagram at once.
res, err = assistant.ImportMermaid(ctx, boardID, "flowchart LR\n  web --> api --> db[(Postgres)]",
	engine.MermaidOptions{ApplyOptions: opts})
```

The operations are the ones the Bun server, MCP tools and the browser's `editor.agent`
take. Give the model their schema and guide from the engine, so they never go out of
date when inkspace adds or changes an operation:

```go
tool := Tool{ // your AI client's tool type
	Name:        "edit_board",
	Description: "Edit the board with a batch of operations.",
	InputSchema: engine.OpsSchema(opts), // JSON Schema for the ops array
}
system := "…your prompt…\n\n" + engine.OpsGuide(opts)
```

Both leave out the ops that `Apply` refuses with the same options, so the model only
sees what it can use. `OpsGuide` explains the operations, placing shapes, writing long
documents in parts (`appendText`), and the rules for marking text. It is written for the
engine: the highlighter pen (`highlight`) can't land on quoted words on a server, because
only a browser knows where text wraps, so the guide sends the model to `mark` for
words, and `Apply` refuses a `highlight` box that cuts into a doc, sticky or text card with
an error that says so. [docs/agents.md](../docs/agents.md) has the full list.

- **Read options.** `Page` picks a page by id or name. `IDs` limits the result to some
  shapes, with their full text. If your app keeps comments itself, pass its threads
  as `Threads` (a JSON array of `CommentThread`), so the model sees the discussion.
  `NoComments` leaves comments out.
- **Comments are refused.** `comment`, `reply` and `resolve` ops are rejected unless
  you set `AllowComments`, because apps that store comments themselves should create
  them through their own backend. With `AllowComments`, the author shows as
  "Assistant (via Ada)".
- **Turning ops off.** `DenyOps: []string{"createPage"}` refuses those ops: a batch
  that uses one fails with an error naming it, and `OpsSchema` and `OpsGuide` leave
  them out. `ImportMermaid` is refused when `create` or `connect` is denied. An unknown
  name is an error; `engine.OpNames()` lists them.
- **Results and errors.** If any op in a batch is invalid, nothing changes:
  `res.OK` is false and `res.Errors` explains, which is what the model needs to try
  again. Go errors are for everything else: `*engine.ScriptError` for input the model
  can't use (an unknown page, Mermaid it can't parse), `engine.ErrTimeout`,
  `engine.ErrTooLarge`, storage failures and `inkspace.ErrNotFound`.
- **Without a sync server.** `Engine.Read`, `Engine.Apply` and
  `Engine.ImportMermaid` work on a board's Yjs updates directly and return the edit as
  one update, for apps that store boards their own way.

### How it runs

The engine runs the inkspace model (the browser's own code, built into the module) in
[goja](https://github.com/dop251/goja), a JavaScript engine written in Go, so there's no
cgo and no separate process. It is its own Go module, so only apps that import it get
goja and its dependencies (`dlclark/regexp2`, `go-sourcemap/sourcemap`,
`golang.org/x/text`, `google/pprof`). It needs Go 1.26 or newer, as goja does; the main
package still works with 1.22.

It only ever runs that bundled code: boards, ops and Mermaid source go in as data, and
nothing your users send is run as code. The script can't reach files, the network,
timers or anything else in your process. It gets random bytes for ids and nothing else.

| Option | Default | |
| --- | --- | --- |
| `Runtimes` | CPUs, at most 4 | Calls that can run at once. Others wait. |
| `Timeout` | 10 s | A call that runs longer is stopped, and its runtime thrown away. |
| `MaxInput` | 4 MiB | Largest ops, Mermaid source or threads accepted. |

Each call starts from a fresh copy of the board, so nothing carries over between calls
or boards. A batch takes milliseconds; the timeout is there for pathological input.

The timeout can't stop a regular expression halfway through a match, because goja
runs them all on a backtracking engine. So the bundle's patterns are written to run in
linear time, and a test runs every one of them against input crafted to make them
backtrack. A pattern that slows down fails the build.

`Read` returns what people wrote on the board. When you pass it to a model, treat it
like any other user content: it can contain instructions meant to mislead the model.

## Storage

| Storage | Use |
| --- | --- |
| `SQLStorage(db, dialect, table)` | One table in your database: `Postgres`, `SQLite` or `MySQL` (MariaDB too). Pass `""` for the default table, `inkspace_updates`. |
| `FileStorage(dir)` | One file per board, `<dir>/<boardID>.log`. |
| `MemoryStorage()` | Tests and demos. Everything is lost on exit. |

`SQLStorage` uses this table. `CreateTable` creates it, or you can put it in your own
migrations:

```sql
CREATE TABLE inkspace_updates (
  doc_id VARCHAR(255) NOT NULL,
  seq    BIGINT       NOT NULL,
  data   BYTEA        NOT NULL,  -- BLOB on SQLite, LONGBLOB on MySQL
  PRIMARY KEY (doc_id, seq)
);
```

A board is a list of Yjs updates, which are opaque byte strings. When an editor opens a
board, the server replaces the stored list with one snapshot of the board, so the table
stays small without any background job.

For other storage, implement the four methods of `inkspace.Storage`: `Load`, `Append`,
`Compact` and `Delete`. The server calls them for one board at a time, and each call
must be durable when it returns, because the browser is told its edits are saved
straight after.

## Running it

### Changing access, deleting boards

```go
boards.Disconnect(boardID)        // after changing who may see or edit a board
boards.Delete(ctx, boardID)       // when the board (or its task) is deleted
```

- `Disconnect` closes the board's connections. The browsers reconnect straight away,
  and `Authorize` runs again with the new permissions.
- `Delete` removes the board from storage and closes its connections with 4404. The
  browsers stop reconnecting, so they don't upload their copy of the board again.

### Server-side edits without the engine

The engine is built on three methods you can use directly:

- `Updates(ctx, boardID)` returns a board's current Yjs updates.
- `Edit(ctx, boardID, user, fn)` calls `fn` with the current updates, while the board
  is locked. The Yjs update it returns is stored and sent live to everyone on the board.
- `Announce(boardID, key, state, ttl)` shows a cursor that isn't a browser's, such as an
  agent's, to everyone who has the board open.

### Knowing when a board changes

```go
inkspace.Options{
	OnChange: func(boardID string, user inkspace.User) {
		// e.g. update "last edited by" on the task; keep it quick
	},
}
```

### Shutting down

`http.Server.Shutdown` doesn't wait for WebSockets, so close the sync server as well:

```go
srv.RegisterOnShutdown(func() { boards.Close(context.Background()) })
```

`Close` closes every connection with code 1001, and the browsers reconnect. Every edit
the browsers were told is saved is already in storage. `Close` also waits for any write
that is still in progress.

### More than one instance

All connections to one board must reach the same process, because each board is held
in memory while it's open. Run one instance, or route by board id (for example, a load
balancer that hashes the `/sync/<boardID>` path). Two instances serving the same board
won't see each other's edits live.

### Limits

| Option | Default | |
| --- | --- | --- |
| `MaxMessageSize` | 16 MiB | Larger messages close the connection with 1009. |
| `IdleTimeout` | 90 s | The browser sends something every 30 seconds. |
| `StorageTimeout` | 15 s | For each storage call. |
| `Logger` | `slog.Default()` | Storage and authorization failures. |

## How it works

The package speaks the inkspace sync protocol over WebSockets. The protocol is described
in [docs/sync-protocol.md](../docs/sync-protocol.md). Boards are Yjs documents, and the
server stores and forwards their updates without decoding them.

[`examples/sync-server/go`](../examples/sync-server/go) runs the package as a standalone
server. `examples/sync-server/conformance.ts` checks it against the real browser
provider:

```sh
bun examples/sync-server/conformance.ts -- go -C examples/sync-server/go run .
```

To test `SQLStorage` against real databases, without adding a Go driver to this module:

```sh
go test -tags bunsql -run SQL .   # SQLite, through Bun's built-in client
INKSPACE_TEST_POSTGRES=postgres://… go test -tags bunsql -run SQL .
INKSPACE_TEST_MYSQL=mysql://… go test -tags bunsql -run SQL .
```

## Versions

The package is released with the rest of inkspace, under tags like `go/v0.2.0`. Use
the same version as `@inkspace/core` in your frontend.

MIT licensed.
