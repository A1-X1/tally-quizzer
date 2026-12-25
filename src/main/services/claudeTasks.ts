import type { DB } from '../db/connection'
import { CLAUDE_TASKS, isModelName, MAX_INSTRUCTIONS, systemPromptFor } from '../../shared/claudeTasks'
import type { ClaudeTaskKind, ClaudeTaskSettings } from '../../shared/types'
import { UserError } from './rows'

const KEY = 'claude_tasks'

/** The model and instructions chosen for each task. Kept on this computer, like the other settings. */
export function taskSettings(db: DB): Record<ClaudeTaskKind, ClaudeTaskSettings> {
  let saved: Record<string, { model?: unknown; instructions?: unknown } | null> = {}
  try {
    saved = JSON.parse(String(db.prepare('SELECT value FROM settings WHERE key = ?').pluck().get(KEY) ?? '{}')) ?? {}
  } catch {
    /* damaged: start again from the defaults */
  }
  const one = (kind: ClaudeTaskKind): ClaudeTaskSettings => {
    const s = saved[kind]
    return {
      model: typeof s?.model === 'string' && isModelName(s.model) ? s.model : '',
      instructions: typeof s?.instructions === 'string' ? s.instructions.slice(0, MAX_INSTRUCTIONS) : ''
    }
  }
  return Object.fromEntries(CLAUDE_TASKS.map((t) => [t.kind, one(t.kind)])) as Record<ClaudeTaskKind, ClaudeTaskSettings>
}

export function setTaskSettings(db: DB, kind: ClaudeTaskKind, change: Partial<ClaudeTaskSettings>): Record<ClaudeTaskKind, ClaudeTaskSettings> {
  const all = taskSettings(db)
  if (change.model !== undefined) {
    const model = change.model.trim()
    if (model && !isModelName(model)) throw new UserError('That isn’t a model name. Use one such as claude-opus-5-6, or opus for the latest Opus.')
    all[kind].model = model
  }
  if (change.instructions !== undefined) {
    const text = change.instructions.trim()
    if (text.length > MAX_INSTRUCTIONS) throw new UserError(`Make the instructions shorter: up to ${MAX_INSTRUCTIONS} characters.`)
    all[kind].instructions = text
  }
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(KEY, JSON.stringify(all))
  return all
}

/** A prompt to paste into Claude Desktop, where Tally can't set a system prompt, with the instructions added. */
export function withInstructions(db: DB, kind: ClaudeTaskKind, prompt: string): string {
  const { instructions } = taskSettings(db)[kind]
  return instructions ? `${prompt}\n\n${systemPromptFor(instructions)}` : prompt
}
