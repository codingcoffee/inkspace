# An open-source alternative to Excalidraw and tldraw

Inkspace is the better fit when the canvas is part of your product. It's MIT licensed, runs in any framework, and includes the sync server, comments and agent APIs you would otherwise build or buy.

## At a glance

| | inkspace | Excalidraw (npm package) | tldraw SDK |
| --- | --- | --- | --- |
| **License** | MIT | MIT | tldraw license |
| **Use in production** | Free, no key | Free, no key | Needs a trial, commercial or hobby license key. Hobby keeps a watermark. |
| **Frameworks** | React, Vue, Svelte, web component, plain JavaScript | React, with a Preact build | React |
| **Live multiplayer** | Included: client and server | Not included, your app implements it | Included: tldraw sync, which you host |
| **Sync backend** | Bun server, Go package, or your own from a documented protocol | Your own | JavaScript server or Cloudflare. Other backends can use its data APIs. |
| **Comments** | Included | In Excalidraw+, the hosted product | Separate package. Production needs a license that includes commenting. |
| **Text** | Markdown | Text labels | Rich text, built on TipTap |
| **AI agents** | MCP server, REST API and chat panel, all MIT | MCP server that draws diagrams. Reading and editing saved scenes is in Excalidraw+. | Agent starter kit to build from |

Checked in January 2027 against the sources [at the end of this page](#sources). Products change, so check the details that matter to you.

## Why choose inkspace over tldraw

**You can ship it without a license.** The tldraw SDK is free to use in development, but production needs a key: a 100-day trial, a commercial license arranged with their sales team, or a hobby license for non-commercial projects that keeps the “made with tldraw” watermark. Inkspace is MIT. There is no key and no watermark, and anyone who builds on your open-source project gets the same terms.

**You don't need React.** The tldraw SDK is made for React. Inkspace's core is plain DOM, with packages for [React](/react/), [Vue](/vue/) and [Svelte](/svelte/), a [web component](/web-component/) and a [plain JavaScript API](/javascript/).

**Your backend can stay as it is.** Tldraw sync runs on a JavaScript server. Inkspace has a Bun server and a [Go package](/docs/go/) that mounts in your existing HTTP server with your login and database, and its [wire protocol](/docs/sync-protocol/) is documented, with example servers in Go, Python, Rust and Node.

## Why choose inkspace over Excalidraw

**Multiplayer is already there.** Excalidraw's npm package doesn't come with collaboration, because its authors leave that to each host app. The live sessions you may know from excalidraw.com are part of that app. With inkspace you pass `sync: { url, docId }` and get shared edits, cursors, selections and offline merging.

**Comments come with it.** Threads can be pinned to a shape, a point or a region. They support replies, mentions and resolving, and can live in the board or [in your own backend](/docs/#comments-as-your-users). Excalidraw offers comments in Excalidraw+.

**Boards hold documents too.** Sticky notes, labels and doc cards are markdown, with tables, task lists and highlighted code. What people write is stored as they wrote it.

## What else you get, all open source

**Agents and people edit the same board.** An agent can list, read and edit boards through the [MCP server](/docs/agents/) or REST. Each batch of operations applies completely or not at all, appears live with the agent's own cursor, and can be laid out automatically. All of it is in the open-source packages and runs on your server.

**Boards you can query.** The inkspace server stores boards in SQLite or Postgres and keeps every shape and comment as a readable row, so “which boards mention Postgres?” is one SQL query.

## When to pick one of them instead

Inkspace is the youngest of the three, and its packages are still at version 0.1. The others are the better choice in some cases:

- **Pick Excalidraw** if you want its hand-drawn look, its public shape libraries or its community translations, and you either don't need multiplayer or are happy to build it. If you just need a whiteboard to draw on today, excalidraw.com is ready to use and its live sessions are end-to-end encrypted.
- **Pick tldraw** if you're on React, the license suits you, and you want a mature SDK with a large set of extension points, including custom tools and bindings, plus starter kits for workflows, chat and agents.

## Try it on your own app

Draw on the board on the [home page](/), open the [playground](/playground/) to see the same board in every framework, or read the [SDK guide](/docs/).

## Sources

- Excalidraw: [repository and license](https://github.com/excalidraw/excalidraw), [collaboration FAQ](https://docs.excalidraw.com/docs/@excalidraw/excalidraw/faq), [integration guide](https://docs.excalidraw.com/docs/@excalidraw/excalidraw/integration), [MCP server](https://github.com/excalidraw/excalidraw-mcp)
- tldraw: [license](https://tldraw.dev/community/license), [repository](https://github.com/tldraw/tldraw), [tldraw sync](https://tldraw.dev/docs/sync), [collaboration and comments](https://tldraw.dev/docs/collaboration)

Excalidraw and tldraw are trademarks of their respective owners. Inkspace isn't affiliated with either.
