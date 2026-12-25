# @inkspace/mcp

A [Model Context Protocol](https://modelcontextprotocol.io) server that lets Claude and
other agents read and edit [inkspace](https://www.npmjs.com/package/@inkspace/core) boards
through an inkspace server: list documents, read a board as text, apply edits, lay out
diagrams, import Mermaid and comment.

**Runs on [Bun](https://bun.sh) 1.2 or later.**

Over stdio, for example in Claude Code:

```sh
claude mcp add inkspace \
  --env INKSPACE_URL=http://127.0.0.1:8787 \
  --env INKSPACE_AGENT=Claude \
  -- bunx @inkspace/mcp
```

Or as a standalone HTTP server on 127.0.0.1 (path `/mcp`):

```sh
bunx @inkspace/mcp --http 8788
```

| Variable | |
| --- | --- |
| `INKSPACE_URL` | inkspace server base URL (default `http://127.0.0.1:8787`) |
| `INKSPACE_TOKEN` | bearer token sent to the server, if your `authorize` hook needs one |
| `INKSPACE_AGENT` | name shown on the agent's edits and cursor (default `MCP agent`) |
| `INKSPACE_READONLY` | `1` exposes only the read-only tools |

To serve MCP from your own `@inkspace/server` setup, mount `createMcpRoute()` from this package. MIT licensed.

The [agents guide](https://github.com/codingcoffee/inkspace/blob/main/docs/agents.md) covers the tools, the edit operations and access control. Source and issues: [github.com/codingcoffee/inkspace](https://github.com/codingcoffee/inkspace).
