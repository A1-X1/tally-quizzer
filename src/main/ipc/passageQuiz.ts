import { z } from 'zod'
import type { PassageQuizRequest, QuizDraftRow } from '../../shared/types'
import { PASSAGE_QUIZ_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { nowIso } from '../db/connection'
import { writePermissions } from '../mcp/permissions'
import { draftUids, newDraft, planQuiz } from '../services/passageQuiz'
import { UserError } from '../services/rows'
import { handle } from './handle'

// Generous limits: the service cuts what is too long to send and says so, which is more use
// than refusing the request.
const request: z.ZodType<PassageQuizRequest> = z
  .object({
    materialId: z.number().int().positive(),
    from: z.enum(['selection', 'page', 'highlights']),
    passages: z.array(z.object({ page: z.number().int().positive(), text: z.string().max(500_000) }).strict()).max(5000),
    count: z.number()
  })
  .strict()

/** Have Claude Code write the quiz, and find the draft it saved. */
async function make(req: PassageQuizRequest): Promise<QuizDraftRow> {
  const { db } = requireDb()
  const { prompt } = planQuiz(db, req)
  const before = draftUids(db)
  const since = nowIso()
  const saved = (): QuizDraftRow | null => newDraft(requireDb().db, req.materialId, before, since)
  let reply = ''
  try {
    reply = await runClaudeTask('Writing the quiz', prompt, PASSAGE_QUIZ_TOOLS, () => writePermissions(requireDb().db, { studyHelp: true }))
  } catch (e) {
    // Stopped or failed after saving: the draft is there, so say so.
    const kept = saved()
    if (kept) return kept
    throw e
  }
  const draft = saved()
  if (!draft) throw new UserError(`Claude finished without saving a quiz. Try again. ${reply.replace(/\s+/g, ' ').slice(0, 240)}`.trim())
  return draft
}

export function registerPassageQuizIpc(): void {
  handle('passages:quizPrompt', request, (req) => {
    const { prompt, title, material, cut } = planQuiz(requireDb().db, req)
    return { prompt, title, material, cut }
  })
  handle('passages:quiz', request, make)
}
