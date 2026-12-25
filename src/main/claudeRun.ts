import { ClaudeCodeError, findClaudeCli, runClaudeCode } from './claudeCode'
import { currentLaunchSpec } from './claude'
import { systemPromptFor } from '../shared/claudeTasks'
import type { ClaudeTaskKind } from '../shared/types'
import { requireDb } from './context'
import { taskSettings } from './services/claudeTasks'
import { UserError } from './services/rows'

/** The Claude Code run in progress, if any. One at a time, whatever it is doing. */
let run: AbortController | null = null

/**
 * Have Claude Code do one task in the background, limited to the given Tally tools.
 * `kind` is whose model and instructions to use. `task` names it in messages ("Marking was stopped."). `allow` runs just before Claude starts:
 * pressing the button is the student's go-ahead, so it is where the permission is turned on.
 */
export async function runClaudeTask(kind: ClaudeTaskKind, task: string, prompt: string, tools: string[], allow: () => void, timeoutMs?: number): Promise<string> {
  const cli = findClaudeCli()
  if (!cli) throw new UserError("Claude Code isn't installed on this computer.", 'NO_CLAUDE_CODE')
  if (run) throw new UserError('Claude is already working on something in Tally. Wait for it to finish, or stop it first.', 'BUSY')
  const mine = new AbortController()
  run = mine
  try {
    allow()
    const own = taskSettings(requireDb().db)[kind]
    return await runClaudeCode({ cli, spec: currentLaunchSpec(), prompt, tools, signal: mine.signal, task, timeoutMs, model: own.model, system: own.instructions ? systemPromptFor(own.instructions) : undefined })
  } catch (e) {
    if (e instanceof ClaudeCodeError) throw new UserError(e.message, e.code)
    throw e
  } finally {
    run = null
  }
}

export function cancelClaudeRun(): void {
  run?.abort()
}
