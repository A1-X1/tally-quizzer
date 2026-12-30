import type { MakeQuizRequest, QuizDraftRow } from '../../shared/types'
import { clampMakeCount, makeQuizPrompt, reuseCount } from '../../shared/makeQuizPrompt'
import type { DB } from '../db/connection'
import { readPermissions } from '../mcp/permissions'
import { getDraft, listDrafts, MAX_DRAFTS_PER_MODULE } from './drafts'
import { getModule } from './modules'
import { reusableCount } from './reuse'
import { UserError } from './rows'

/** What to ask Claude for a quiz chosen in the form, or a message saying what is missing. */
export function planMakeQuiz(db: DB, req: MakeQuizRequest): string {
  const mod = getModule(db, req.moduleId)
  if (mod.archivedAt !== null) throw new UserError(`${mod.name} is archived, so a new quiz would be out of sight. Restore the module first.`)
  if (listDrafts(db, mod.id).length >= MAX_DRAFTS_PER_MODULE) {
    throw new UserError(`${mod.name} already has ${MAX_DRAFTS_PER_MODULE} drafts waiting. Add or discard some on its page first.`)
  }
  const topic = req.topic.trim()
  const ids = [...new Set(req.materialIds)]
  if (!topic && !ids.length) throw new UserError('Write a topic or tick a study material first, so Claude knows what to ask about.')
  if (ids.length && !readPermissions(db).materials) {
    throw new UserError('Claude isn’t allowed to read your study materials. Turn on Read study materials in Settings, or untick them and write a topic.')
  }
  const find = db.prepare('SELECT id, label FROM materials WHERE id = ? AND module_id = ?')
  const materials = ids.map((id) => {
    const m = find.get(id, mod.id) as { id: number; label: string } | undefined
    if (!m) throw new UserError('One of those study materials is not in this module any more. Close this and open it again.', 'NOT_FOUND')
    return m
  })
  const count = clampMakeCount(req.count)
  return makeQuizPrompt({
    moduleId: mod.id,
    moduleName: mod.name,
    count,
    format: req.format,
    difficulty: req.difficulty,
    topic,
    instructions: req.instructions.trim(),
    materials,
    negativeMarking: req.negativeMarking,
    reuse: req.reusePercent > 0 ? reuseCount(count, req.reusePercent, reusableCount(db, mod.id, req.format)) : 0
  })
}

/** The newest draft in this module made since then. Sync can bring in older ones meanwhile. */
export function madeDraft(db: DB, moduleId: number, before: Set<string>, since: string): QuizDraftRow | null {
  const rows = db.prepare('SELECT id, uid FROM quiz_drafts WHERE module_id = ? AND created_at >= ? ORDER BY id DESC').all(moduleId, since) as { id: number; uid: string }[]
  const hit = rows.find((r) => !before.has(r.uid))
  return hit ? getDraft(db, hit.id) : null
}
