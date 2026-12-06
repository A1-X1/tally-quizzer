import path from 'node:path'

/**
 * How a Claude app starts Tally's MCP server, and where Claude Desktop keeps its config.
 * Pure functions (no Electron) so they can be tested for every platform.
 */

export interface LaunchSpec {
  command: string
  args: string[]
  env: Record<string, string>
}

export interface LaunchInput {
  packaged: boolean
  platform: NodeJS.Platform
  execPath: string
  resourcesPath: string
  appPath: string
  /** Set when running from an AppImage: the AppImage file itself. */
  appImage: string | null
  userData: string
}

export const SERVER_NAME = 'tally'

export function launchSpec(i: LaunchInput): LaunchSpec {
  const env = { ELECTRON_RUN_AS_NODE: '1', TALLY_USER_DATA: i.userData }
  if (!i.packaged) return { command: i.execPath, args: [path.join(i.appPath, 'out', 'main', 'mcp.js')], env }
  if (i.appImage) {
    // An AppImage is mounted at a different path each run, so the script is found through
    // APPDIR, which the AppImage runtime sets for the process it starts.
    return {
      command: i.appImage,
      args: ['-e', `require(require('path').join(process.env.APPDIR, 'resources', 'app.asar', 'out', 'main', 'mcp.js'))`],
      env
    }
  }
  return { command: i.execPath, args: [path.join(i.resourcesPath, 'app.asar', 'out', 'main', 'mcp.js')], env }
}

/** Candidate locations of claude_desktop_config.json, most likely first. */
export function desktopConfigCandidates(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'darwin') return [path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json')]
  if (platform === 'win32') {
    const roaming = env.APPDATA || path.join(home, 'AppData', 'Roaming')
    return [path.join(roaming, 'Claude', 'claude_desktop_config.json')]
  }
  return [path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'claude_desktop_config.json')]
}

/** Add or replace Tally's entry in Claude Desktop's config text, keeping everything else. */
export function withTallyServer(existing: string | null, spec: LaunchSpec): string {
  let config: Record<string, unknown> = {}
  if (existing && existing.trim()) {
    const parsed = JSON.parse(existing) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
    config = parsed as Record<string, unknown>
  }
  const servers = config.mcpServers && typeof config.mcpServers === 'object' ? (config.mcpServers as Record<string, unknown>) : {}
  config.mcpServers = { ...servers, [SERVER_NAME]: { command: spec.command, args: spec.args, env: spec.env } }
  return `${JSON.stringify(config, null, 2)}\n`
}

export function withoutTallyServer(existing: string): string {
  const config = JSON.parse(existing) as Record<string, unknown>
  const servers = config.mcpServers as Record<string, unknown> | undefined
  if (servers && SERVER_NAME in servers) delete servers[SERVER_NAME]
  return `${JSON.stringify(config, null, 2)}\n`
}

export function hasTallyServer(existing: string | null): boolean {
  if (!existing) return false
  try {
    const servers = (JSON.parse(existing) as { mcpServers?: Record<string, unknown> }).mcpServers
    return !!servers && SERVER_NAME in servers
  } catch {
    return false
  }
}

const quote = (s: string, platform: NodeJS.Platform): string =>
  platform === 'win32' ? `"${s.replace(/"/g, '\\"')}"` : `'${s.replace(/'/g, `'\\''`)}'`

/** The one-line command that adds Tally to Claude Code for this user. */
export function claudeCodeCommand(spec: LaunchSpec, platform: NodeJS.Platform): string {
  const env = Object.entries(spec.env).map(([k, v]) => `-e ${k}=${quote(v, platform)}`)
  return ['claude mcp add', SERVER_NAME, '--scope user', ...env, '--', quote(spec.command, platform), ...spec.args.map((a) => quote(a, platform))].join(' ')
}
