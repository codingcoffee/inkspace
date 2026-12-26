# inkspace engine for Go

Reads [inkspace](https://inkspace.fun) boards and edits them on your Go server: board
context for an AI assistant, agent operations (create, connect, layout, …) and Mermaid
diagrams. Edits made through the sync server are stored and appear live for everyone
who has the board open.

```sh
go get github.com/codingcoffee/inkspace/go/engine
```

```go
eng, _ := engine.New(engine.Options{})
assistant := engine.Boards{Server: boards, Engine: eng} // boards is your *inkspace.Server

text, _ := assistant.Read(ctx, boardID, engine.ReadOptions{})
res, _ := assistant.Apply(ctx, boardID, opsJSON, engine.ApplyOptions{Agent: "Assistant"})
```

It runs the browser's own inkspace model in [goja](https://github.com/dop251/goja), a
JavaScript engine written in Go, with a time limit, input limits and no access to
anything outside the script. It's a separate module from
[`github.com/codingcoffee/inkspace/go`](..), so only apps that import it get goja. It
needs Go 1.26 or newer.

The guide is in [the Go package's README](../README.md#reading-and-editing-boards-from-go),
also at [inkspace.fun/docs/go](https://inkspace.fun/docs/go/#reading-and-editing-boards-from-go).

`inkspace.js` is generated from `js/entry.ts` by `bun scripts/build-go-engine.ts`.

MIT licensed.
