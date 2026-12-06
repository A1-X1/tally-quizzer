import { describe, expect, it } from 'vitest'
import {
  claudeCodeCommand,
  desktopConfigCandidates,
  hasTallyServer,
  launchSpec,
  withoutTallyServer,
  withTallyServer,
  type LaunchInput
} from '../../src/main/mcp/launch'

const base: LaunchInput = {
  packaged: true,
  platform: 'linux',
  execPath: '/opt/Tally/tally',
  resourcesPath: '/opt/Tally/resources',
  appPath: '/opt/Tally/resources/app.asar',
  appImage: null,
  userData: '/home/sam/.config/Tally'
}

describe('launchSpec', () => {
  it('runs the bundled script with Electron as Node, pointing at the user data folder', () => {
    const s = launchSpec(base)
    expect(s.command).toBe('/opt/Tally/tally')
    expect(s.args).toEqual(['/opt/Tally/resources/app.asar/out/main/mcp.js'])
    expect(s.env).toEqual({ ELECTRON_RUN_AS_NODE: '1', TALLY_USER_DATA: '/home/sam/.config/Tally' })
  })

  it('uses the built script in the project when unpackaged', () => {
    const s = launchSpec({ ...base, packaged: false, execPath: '/repo/node_modules/electron/dist/electron', appPath: '/repo' })
    expect(s.args).toEqual(['/repo/out/main/mcp.js'])
  })

  it('finds the script through APPDIR when running from an AppImage', () => {
    const s = launchSpec({ ...base, appImage: '/home/sam/Apps/Tally.AppImage' })
    expect(s.command).toBe('/home/sam/Apps/Tally.AppImage')
    expect(s.args[0]).toBe('-e')
    expect(s.args[1]).toContain('process.env.APPDIR')
    expect(s.args[1]).toContain("'app.asar', 'out', 'main', 'mcp.js'")
  })
})

describe('desktopConfigCandidates', () => {
  it('knows where Claude Desktop keeps its config on each platform', () => {
    expect(desktopConfigCandidates('darwin', '/Users/sam', {})[0]).toBe('/Users/sam/Library/Application Support/Claude/claude_desktop_config.json')
    expect(desktopConfigCandidates('win32', 'C:\\Users\\sam', { APPDATA: 'C:\\Users\\sam\\AppData\\Roaming' })[0]).toContain('Claude')
    expect(desktopConfigCandidates('linux', '/home/sam', {})[0]).toBe('/home/sam/.config/Claude/claude_desktop_config.json')
    expect(desktopConfigCandidates('linux', '/home/sam', { XDG_CONFIG_HOME: '/x' })[0]).toBe('/x/Claude/claude_desktop_config.json')
  })
})

describe('Claude Desktop config', () => {
  const spec = launchSpec(base)

  it('adds Tally to an empty or missing config', () => {
    for (const before of [null, '', '  \n']) {
      const cfg = JSON.parse(withTallyServer(before, spec)) as { mcpServers: Record<string, { command: string }> }
      expect(cfg.mcpServers.tally.command).toBe('/opt/Tally/tally')
    }
  })

  it('keeps other servers and settings, and replaces an older Tally entry', () => {
    const before = JSON.stringify({ globalShortcut: 'Ctrl+Space', mcpServers: { files: { command: 'fs' }, tally: { command: '/old/tally' } } })
    const after = JSON.parse(withTallyServer(before, spec)) as Record<string, unknown> & { mcpServers: Record<string, { command: string }> }
    expect(after.globalShortcut).toBe('Ctrl+Space')
    expect(after.mcpServers.files.command).toBe('fs')
    expect(after.mcpServers.tally.command).toBe('/opt/Tally/tally')
    expect(hasTallyServer(JSON.stringify(after))).toBe(true)
  })

  it('refuses to rewrite a config it cannot read', () => {
    expect(() => withTallyServer('{ not json', spec)).toThrow()
    expect(() => withTallyServer('[1, 2]', spec)).toThrow()
    expect(hasTallyServer('{ not json')).toBe(false)
  })

  it('removes only Tally', () => {
    const text = withTallyServer(JSON.stringify({ mcpServers: { files: { command: 'fs' } } }), spec)
    const after = JSON.parse(withoutTallyServer(text)) as { mcpServers: Record<string, unknown> }
    expect(Object.keys(after.mcpServers)).toEqual(['files'])
    expect(hasTallyServer(JSON.stringify(after))).toBe(false)
  })
})

describe('claudeCodeCommand', () => {
  it('quotes paths for a POSIX shell', () => {
    const cmd = claudeCodeCommand(launchSpec({ ...base, userData: "/home/sam's/Tally" }), 'linux')
    expect(cmd).toMatch(/^claude mcp add tally --scope user /)
    expect(cmd).toContain("-e ELECTRON_RUN_AS_NODE='1'")
    expect(cmd).toContain(`-e TALLY_USER_DATA='/home/sam'\\''s/Tally'`)
    expect(cmd).toContain("-- '/opt/Tally/tally' '/opt/Tally/resources/app.asar/out/main/mcp.js'")
  })

  it('uses double quotes on Windows', () => {
    const cmd = claudeCodeCommand(
      { command: 'C:\\Program Files\\Tally\\Tally.exe', args: ['C:\\Program Files\\Tally\\resources\\app.asar\\out\\main\\mcp.js'], env: { ELECTRON_RUN_AS_NODE: '1' } },
      'win32'
    )
    expect(cmd).toContain('-- "C:\\Program Files\\Tally\\Tally.exe"')
  })
})
