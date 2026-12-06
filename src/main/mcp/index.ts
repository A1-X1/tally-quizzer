/**
 * Entry point for Tally's MCP server. Claude Desktop or Claude Code starts it as
 *   <Tally executable> <app>/out/mcp/index.js --user-data <folder>
 * with ELECTRON_RUN_AS_NODE=1, so it runs on the Node.js inside Tally (no window, no
 * separate install) and loads the same SQLite binding as the app.
 *
 * Only stdout carries protocol messages; anything else goes to stderr.
 */
import { openMcpDatabase, resolveDataDir } from './database'
import { createServer, serveStdio } from './server'
import type { ToolContext } from './tools'

declare const __TALLY_VERSION__: string

function argValue(name: string): string | null {
  const i = process.argv.indexOf(name)
  if (i >= 0 && process.argv[i + 1]) return process.argv[i + 1]
  const eq = process.argv.find((a) => a.startsWith(`${name}=`))
  return eq ? eq.slice(name.length + 1) : null
}

const userData = argValue('--user-data') ?? process.env.TALLY_USER_DATA ?? null
let open: { dataDir: string; ctx: Omit<ToolContext, 'client'> } | null = null

function context(): ToolContext {
  const dataDir = resolveDataDir(userData)
  if (open && open.dataDir !== dataDir) {
    open.ctx.db.close()
    open = null
  }
  if (!open) open = { dataDir, ctx: { db: openMcpDatabase(dataDir), dataDir } }
  return { ...open.ctx, client: 'Claude' }
}

const server = createServer({ version: typeof __TALLY_VERSION__ === 'string' ? __TALLY_VERSION__ : '0.0.0', context })
serveStdio(server, process.stdin, process.stdout)

const shutdown = (): void => {
  try {
    open?.ctx.db.close()
  } catch {
    /* already closed */
  }
  process.exit(0)
}
process.stdin.on('end', shutdown)
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
process.on('uncaughtException', (e) => {
  process.stderr.write(`tally-mcp: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}\n`)
})
