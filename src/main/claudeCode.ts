import { spawn, spawnSync, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LaunchSpec } from './mcp/launch'
import { SERVER_NAME } from './mcp/launch'

/**
 * Running Claude Code in the background, so a button in Tally can have Claude do a task
 * through Tally's own MCP server. Claude Code uses the student's own Claude sign-in.
 */

/** Topic packs: read the chosen materials, get the brief, save the finished slideshow. */
export const TOPIC_TOOLS = ['read_material', 'topic_pack_brief', 'save_topic_pack'].map((t) => `mcp__${SERVER_NAME}__${t}`)

/** Study packs: read the brief of wrong answers, save the finished pack. */
export const PACK_TOOLS = [`mcp__${SERVER_NAME}__study_pack_brief`, `mcp__${SERVER_NAME}__save_study_pack`]
/** Explaining a mistake: read the question and answer, save the explanation. */
export const MISTAKE_TOOLS = [`mcp__${SERVER_NAME}__get_mistake`, `mcp__${SERVER_NAME}__save_mistake_explanation`]

/** Questions about a passage of a material, and quizzes from passages. */
export const ASK_TOOLS = [`mcp__${SERVER_NAME}__get_passage`, `mcp__${SERVER_NAME}__save_passage_answer`]
export const PASSAGE_QUIZ_TOOLS = [`mcp__${SERVER_NAME}__passage_quiz_guide`, `mcp__${SERVER_NAME}__save_passage_quiz`]

/** A whole quiz: read the chosen materials and the quiz guide, save the draft. */
export const MAKE_QUIZ_TOOLS = ['read_material', 'get_quiz_csv_guide', 'reusable_questions', 'create_quiz_from_csv'].map((t) => `mcp__${SERVER_NAME}__${t}`)

/** The only tools Claude Code may use while marking: Tally's two marking tools. */
export const MARKING_TOOLS = [`mcp__${SERVER_NAME}__unmarked_answers`, `mcp__${SERVER_NAME}__save_marking`]

const exeNames = (platform: NodeJS.Platform): string[] => (platform === 'win32' ? ['claude.exe', 'claude.cmd'] : ['claude'])

/** Folders where Claude Code is usually installed, beyond PATH (apps opened from the Dock or Start menu get a short PATH). */
export function knownDirs(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv): string[] {
  if (platform === 'win32') {
    return [path.join(home, '.local', 'bin'), path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'), path.join(home, '.bun', 'bin')]
  }
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
    '/usr/bin'
  ]
}

/** Where the claude command is, or null if Claude Code isn't installed. */
export function findClaudeCli(platform: NodeJS.Platform = process.platform, home = os.homedir(), env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.TALLY_CLAUDE_CLI) return fs.existsSync(env.TALLY_CLAUDE_CLI) ? env.TALLY_CLAUDE_CLI : null
  const dirs = [...(env.PATH ?? '').split(path.delimiter).filter(Boolean), ...knownDirs(platform, home, env)]
  for (const dir of dirs) {
    for (const name of exeNames(platform)) {
      const file = path.join(dir, name)
      try {
        if (fs.statSync(file).isFile()) return file
      } catch {
        /* not here */
      }
    }
  }
  return null
}

/**
 * The environment for Claude Code: Tally's own, without ELECTRON_RUN_AS_NODE, and with the usual
 * install folders added to PATH (npm installs need node, which apps opened from the Dock or Start
 * menu may not have on PATH). On Windows the variable is usually spelled "Path", so the existing
 * entry is found whatever its case, rather than adding a second one.
 */
export function childEnv(base: NodeJS.ProcessEnv, platform: NodeJS.Platform, home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...base }
  for (const k of Object.keys(env)) if (k.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[k]
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH'
  const sep = platform === 'win32' ? ';' : ':'
  env[key] = [env[key] ?? '', ...knownDirs(platform, home, base)].filter(Boolean).join(sep)
  return env
}

export class ClaudeCodeError extends Error {
  constructor(
    message: string,
    readonly code: 'NOT_SIGNED_IN' | 'MODEL' | 'LIMIT' | 'CANCELLED' | 'TIMEOUT' | 'FAILED'
  ) {
    super(message)
  }
}

/** Turn Claude Code's reply into a message for the student. */
export function explainFailure(text: string): ClaudeCodeError {
  const t = text.toLowerCase()
  if (/issue with the selected model|model.{0,40}(not found|may not exist)/.test(t)) {
    return new ClaudeCodeError('Claude can’t use the model chosen for this. Your plan may not include it. Choose another in Settings, under Claude.', 'MODEL')
  }
  if (/not logged in|please run \/login|invalid api key|authentication|unauthori[sz]ed|oauth token|401/.test(t)) {
    return new ClaudeCodeError("Claude Code isn't signed in on this computer. Open a terminal, run claude, sign in, then try again.", 'NOT_SIGNED_IN')
  }
  if (/usage limit|rate limit|limit reached|overloaded|529|429/.test(t)) {
    return new ClaudeCodeError("Claude is busy or you've reached your Claude usage limit. Try again later.", 'LIMIT')
  }
  const brief = text.replace(/\s+/g, ' ').trim().slice(0, 240)
  return new ClaudeCodeError(`Claude Code couldn't finish${brief ? `: ${brief}` : '.'}`, 'FAILED')
}

/** Arguments for a non-interactive run limited to Tally's MCP server and the given tools. */
export function claudeCodeArgs(mcpConfigFile: string, tools: string[], own: { model?: string; systemFile?: string } = {}): string[] {
  return [
    '-p',
    '--output-format',
    'json',
    '--mcp-config',
    mcpConfigFile,
    '--strict-mcp-config',
    '--no-session-persistence',
    // No built-in tools (files, shell, web): only Tally's tools are available.
    '--tools',
    '',
    ...(tools.length ? ['--allowedTools', tools.join(',')] : []),
    ...(own.model ? ['--model', own.model] : []),
    // From a file: the student's own words never go on a command line.
    ...(own.systemFile ? ['--append-system-prompt-file', own.systemFile] : [])
  ]
}

/** Stop Claude Code. On Windows it may be running under a shell, and ending only that leaves Claude at work. */
function stopProcess(child: ChildProcess): void {
  if (process.platform !== 'win32' || !child.pid) {
    child.kill()
    return
  }
  const taskkill = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe')
  // Waited for, because Tally may be quitting and would take an unfinished taskkill with it.
  const { error, status } = spawnSync(taskkill, ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 5000 })
  if (error || status !== 0) child.kill()
}

const winQuote = (a: string): string => `"${a.replace(/"/g, '""')}"`

export interface RunOptions {
  cli: string
  spec: LaunchSpec
  prompt: string
  tools: string[]
  signal: AbortSignal
  timeoutMs?: number
  /** What Claude is doing, for messages: "Marking". */
  task?: string
  /** The model to use, or '' for Claude Code's own choice. */
  model?: string
  /** Added to the system prompt. */
  system?: string
}

/** Run Claude Code once with the prompt on stdin. Resolves with Claude's final reply. */
export async function runClaudeCode(o: RunOptions): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tally-claude-'))
  const configFile = path.join(dir, 'mcp.json')
  fs.writeFileSync(
    configFile,
    // With no tools to use, Claude isn't connected to Tally at all.
    JSON.stringify({ mcpServers: !o.tools.length ? {} : { [SERVER_NAME]: { type: 'stdio', command: o.spec.command, args: o.spec.args, env: o.spec.env } } }),
    'utf8'
  )
  const env = childEnv(process.env, process.platform, os.homedir())
  const systemFile = o.system ? path.join(dir, 'system.txt') : undefined
  if (systemFile) fs.writeFileSync(systemFile, o.system ?? '', 'utf8')
  const args = claudeCodeArgs(configFile, o.tools, { model: o.model, systemFile })
  const isCmd = process.platform === 'win32' && /\.cmd$/i.test(o.cli)
  try {
    return await new Promise<string>((resolve, reject) => {
      // Windows can only start a .cmd through the shell, so the arguments are quoted here.
      const child = isCmd
        ? spawn([winQuote(o.cli), ...args.map(winQuote)].join(' '), { cwd: dir, env, shell: true, windowsHide: true })
        : spawn(o.cli, args, { cwd: dir, env, windowsHide: true })
      let out = ''
      let err = ''
      let settled = false
      const finish = (f: () => void): void => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        o.signal.removeEventListener('abort', onAbort)
        f()
      }
      const onAbort = (): void => {
        stopProcess(child)
        finish(() => reject(new ClaudeCodeError(`${o.task ?? 'Marking'} was stopped.`, 'CANCELLED')))
      }
      const timer = setTimeout(() => {
        stopProcess(child)
        finish(() => reject(new ClaudeCodeError('Claude took too long, so Tally stopped it. Anything it had already saved is kept.', 'TIMEOUT')))
      }, o.timeoutMs ?? 15 * 60_000)
      if (o.signal.aborted) return onAbort()
      o.signal.addEventListener('abort', onAbort)
      child.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')))
      child.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')))
      child.on('error', (e) => finish(() => reject(new ClaudeCodeError(`Claude Code could not be started: ${e.message}`, 'FAILED'))))
      child.on('close', (code) =>
        finish(() => {
          let result: { is_error?: boolean; result?: string } | null = null
          try {
            const last = out.trim().split('\n').filter(Boolean).pop() ?? ''
            result = JSON.parse(last) as { is_error?: boolean; result?: string }
          } catch {
            result = null
          }
          if (result && !result.is_error && code === 0) return resolve(String(result.result ?? ''))
          reject(explainFailure(`${result?.result ?? ''} ${err} ${result ? '' : out}`))
        })
      )
      child.stdin.end(o.prompt)
    })
  } finally {
    // On Windows the folder stays in use until Claude has gone. That mustn't hide how the run ended.
    void fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }).catch(() => undefined)
  }
}
