import { app, shell } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DB } from './db/connection'
import type { ClaudeStatus } from '../shared/types'
import { UserError } from './services/rows'
import { findClaudeCli } from './claudeCode'
import { lastConnection, readPermissions } from './mcp/permissions'
import {
  claudeCodeCommand,
  desktopConfigCandidates,
  hasTallyServer,
  launchSpec,
  withoutTallyServer,
  withTallyServer,
  type LaunchSpec
} from './mcp/launch'

/** Connecting Tally to Claude Desktop and Claude Code. */

export function currentLaunchSpec(): LaunchSpec {
  return launchSpec({
    packaged: app.isPackaged,
    platform: process.platform,
    execPath: process.execPath,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(),
    appImage: process.env.APPIMAGE || null,
    userData: app.getPath('userData')
  })
}

function desktopConfigPath(): string | null {
  const override = process.env.TALLY_CLAUDE_DESKTOP_CONFIG
  if (override) return override
  const candidates = desktopConfigCandidates(process.platform, os.homedir(), process.env)
  return candidates.find((p) => fs.existsSync(path.dirname(p))) ?? null
}

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

function serverBuilt(spec: LaunchSpec): boolean {
  if (app.isPackaged) return true
  return fs.existsSync(spec.args[0])
}

export function claudeStatus(db: DB): ClaudeStatus {
  const spec = currentLaunchSpec()
  const cfg = desktopConfigPath()
  const seen = lastConnection(db)
  return {
    permissions: readPermissions(db),
    desktopFound: cfg !== null,
    desktopInstalled: cfg !== null && hasTallyServer(readText(cfg)),
    desktopConfigPath: cfg,
    codeCommand: claudeCodeCommand(spec, process.platform),
    lastSeen: seen.at,
    lastClient: seen.client,
    available: serverBuilt(spec),
    codeInstalled: findClaudeCli() !== null
  }
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.tally-${process.pid}.tmp`
  fs.writeFileSync(tmp, text, 'utf8')
  fs.renameSync(tmp, file)
}

/** Add Tally to Claude Desktop's config, keeping a backup of the previous file. */
export function installInDesktop(): void {
  const cfg = desktopConfigPath()
  if (!cfg) throw new UserError('Claude Desktop isn\'t installed on this computer, or hasn\'t been opened yet. Install it from claude.ai/download, open it once, then try again.')
  const before = readText(cfg)
  let next: string
  try {
    next = withTallyServer(before, currentLaunchSpec())
  } catch {
    throw new UserError(`Claude Desktop's settings file has a mistake in it, so Tally didn't change it. Fix or remove ${cfg}, then try again.`)
  }
  if (before !== null) fs.writeFileSync(`${cfg}.before-tally.bak`, before, 'utf8')
  fs.mkdirSync(path.dirname(cfg), { recursive: true })
  writeAtomic(cfg, next)
}

export function removeFromDesktop(): void {
  const cfg = desktopConfigPath()
  const before = cfg ? readText(cfg) : null
  if (!cfg || !before || !hasTallyServer(before)) return
  writeAtomic(cfg, withoutTallyServer(before))
}

/** Open Claude Desktop through its link handler, if it's installed. */
export async function openClaudeDesktop(): Promise<void> {
  try {
    await shell.openExternal('claude://')
  } catch {
    throw new UserError('Claude Desktop could not be opened. Open it yourself; Tally will show when it connects.')
  }
}
