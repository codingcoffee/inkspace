// Test helper for sql_bun_test.go: runs SQL sent as JSON lines on stdin against
// Bun's built-in SQLite or Postgres client, and answers with JSON lines. It lets the
// Go tests check SQLStorage against real databases without a Go driver.
//
//   bun testdata/sqlproxy.ts sqlite
//   bun testdata/sqlproxy.ts postgres postgres://user:pass@localhost/db
//   bun testdata/sqlproxy.ts mysql mysql://user:pass@localhost/db
import { Database } from 'bun:sqlite'
import { SQL } from 'bun'

const [dialect, url] = process.argv.slice(2)

const decode = (v: unknown) =>
  v && typeof v === 'object' && 'b64' in v ? Buffer.from((v as { b64: string }).b64, 'base64') : v
const encode = (v: unknown) =>
  v instanceof Uint8Array ? { b64: Buffer.from(v).toString('base64') } : typeof v === 'bigint' ? Number(v) : v

type Run = (sql: string, args: unknown[]) => Promise<unknown[][]>
let run: Run
if (dialect === 'sqlite') {
  const db = new Database(':memory:')
  run = async (sql, args) => db.query(sql).values(...(args as never[])) as unknown[][]
} else {
  const conn = await new SQL(url!).reserve() // one connection, so transactions hold
  run = async (sql, args) => (await conn.unsafe(sql, args).values()) as unknown[][]
}

let buffered = ''
for await (const chunk of Bun.stdin.stream()) {
  buffered += new TextDecoder().decode(chunk)
  let nl: number
  while ((nl = buffered.indexOf('\n')) >= 0) {
    const line = buffered.slice(0, nl)
    buffered = buffered.slice(nl + 1)
    const req = JSON.parse(line) as { sql: string; args: unknown[] }
    let res: object
    try {
      const rows = await run(req.sql, req.args.map(decode))
      res = { rows: (rows ?? []).map((r) => r.map(encode)) }
    } catch (err) {
      res = { error: String(err) }
    }
    process.stdout.write(JSON.stringify(res) + '\n')
  }
}
