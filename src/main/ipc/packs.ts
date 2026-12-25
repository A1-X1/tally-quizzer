import { z } from 'zod'
import { MAX_PACK_SLIDES, packPrompt } from '../../shared/packPrompt'
import type { PackScope, StudyPackRow } from '../../shared/types'
import { PACK_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { writePermissions } from '../mcp/permissions'
import { withInstructions } from '../services/claudeTasks'
import { getModule } from '../services/modules'
import * as packs from '../services/packs'
import { UserError } from '../services/rows'
import { handle } from './handle'

const id = z.number().int().positive()

const scope: z.ZodType<PackScope> = z
  .object({
    moduleId: id,
    quizIds: z.array(id).max(1000),
    attemptId: id.nullable(),
    answers: z.enum(['latest', 'all']),
    topics: z.array(z.string().max(200)).max(300),
    maxSlides: z.number().int().min(1).max(MAX_PACK_SLIDES),
    practice: z.boolean()
  })
  .strict()

/** The prompt for a scope, once it is known to have mistakes to cover. */
function promptFor(asked: PackScope): { scope: PackScope; prompt: string } {
  const { db } = requireDb()
  const s = packs.checkScope(db, asked)
  packs.brief(db, s) // Says so now if there is nothing to go over, rather than after Claude starts.
  return { scope: s, prompt: packPrompt(s, getModule(db, s.moduleId).name) }
}

/** Have Claude Code write the pack, and find what it saved. */
async function make(asked: PackScope): Promise<StudyPackRow> {
  const { scope: s, prompt } = promptFor(asked)
  const before = packs.packUids(requireDb().db, s.moduleId)
  const saved = (): StudyPackRow | null => packs.addedSince(requireDb().db, before, s)
  let reply: string
  try {
    reply = await runClaudeTask('pack', 'Making the study pack', prompt, PACK_TOOLS, () => writePermissions(requireDb().db, { studyHelp: true }), 25 * 60_000)
  } catch (e) {
    // Claude can save the pack and then run out of time or usage on its closing words.
    const kept = e instanceof UserError && e.code !== 'CANCELLED' && e.code !== 'BUSY' ? saved() : null
    if (kept) return kept
    throw e
  }
  const pack = saved()
  if (!pack) throw new UserError(`Claude finished without saving a study pack. Try again. ${reply.replace(/\s+/g, ' ').slice(0, 240)}`.trim())
  return pack
}

export function registerPacksIpc(): void {
  handle('packs:choices', z.object({ moduleId: id }).strict(), (req) => packs.choices(requireDb().db, req.moduleId))
  handle('packs:preview', scope, (req) => packs.preview(requireDb().db, req))
  handle('packs:list', z.object({ moduleId: id }).strict(), (req) => packs.list(requireDb().db, req.moduleId))
  handle('packs:get', z.object({ id }).strict(), (req) => packs.get(requireDb().db, req.id))
  handle('packs:prompt', scope, (req) => ({ prompt: withInstructions(requireDb().db, 'pack', promptFor(req).prompt) }))
  handle('packs:make', scope, make)
  handle('packs:remove', z.object({ id }).strict(), (req) => packs.remove(requireDb().db, req.id))
}
