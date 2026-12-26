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
  the name your app knows, not one someone typed in.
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

Only grant `CanComment` when you use the adapter. Without it, a read-only person's
comments would go into the board, where the server ignores them like any other edit.

The server doesn't decode board contents, so it can't check who wrote a comment stored
in the board. If authorship matters (it usually does in a team tool), use the adapter.
Your endpoints then decide who may post, edit or resolve what.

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
