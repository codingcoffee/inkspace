# @inkspace/server

The server for [inkspace](https://www.npmjs.com/package/@inkspace/core) boards: live
collaboration over WebSockets (Yjs), a REST API that agents can edit boards through,
SQLite or Postgres storage with readable tables, and a proxy for the AI panel.

**Runs on [Bun](https://bun.sh) 1.2 or later** (it uses `Bun.serve`, `bun:sqlite` and `Bun.sql`).

```sh
bun add @inkspace/server
```

```ts
import { createInkspaceServer, storageFromUrl } from '@inkspace/server'

const inkspace = await createInkspaceServer({
  storage: storageFromUrl(process.env.INKSPACE_DB_URL), // SQLite path or postgres://…
  authorize: async (req, docId) => {
    const user = await yourSession(req)
    return user ? { user, canRead: true, canWrite: true } : null
  },
})

Bun.serve({ port: 8787, fetch: inkspace.fetch, websocket: inkspace.websocket })
```

> Without `authorize`, anyone who can reach the server can read and write every document.
> Always provide your own before deploying.

For the AI panel, pass a provider in code with `createAIRoute({ provider })`, using
`anthropicProvider` or `openAICompatibleProvider`.

There's also a CLI, configured with environment variables (`PORT`, `HOST`,
`INKSPACE_DB_URL`, `INKSPACE_ALLOWED_HOSTS`, `INKSPACE_AI_PROVIDER`…):

```sh
bunx inkspace-server
```

MIT licensed.

Setup, access control and the REST API: [SDK guide](https://github.com/codingcoffee/inkspace/blob/main/docs/sdk.md#the-server-configured-in-code) and [agents guide](https://github.com/codingcoffee/inkspace/blob/main/docs/agents.md). Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
