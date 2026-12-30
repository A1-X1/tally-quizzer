import { z } from 'zod'
import { MAX_MAKE_MATERIALS } from '../../shared/makeQuizPrompt'
import type { MakeQuizRequest, QuizDraftRow } from '../../shared/types'
import { MAKE_QUIZ_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { nowIso } from '../db/connection'
import { writePermissions } from '../mcp/permissions'
import { withInstructions } from '../services/claudeTasks'
import { madeDraft, planMakeQuiz } from '../services/makeQuiz'
import { draftUids } from '../services/passageQuiz'
import { reusableCount } from '../services/reuse'
import { UserError } from '../services/rows'
import { handle } from './handle'

const request: z.ZodType<MakeQuizRequest> = z
  .object({
    moduleId: z.number().int().positive(),
    count: z.number(),
    format: z.enum(['choice', 'mixed', 'written']),
    difficulty: z.enum(['easy', 'medium', 'hard', 'mixed']),
    topic: z.string().max(2000),
    instructions: z.string().max(2000),
    materialIds: z.array(z.number().int().positive()).max(MAX_MAKE_MATERIALS),
    negativeMarking: z.boolean(),
    reusePercent: z.number().min(0).max(100)
  })
  .strict()

/** A long quiz from several lectures takes Claude a while. */
const TIMEOUT_MS = 40 * 60_000

/** Pressing the button is the student's go-ahead for Claude to save quizzes. */
const allow = (): void => void writePermissions(requireDb().db, { createQuiz: true })

async function make(req: MakeQuizRequest): Promise<QuizDraftRow> {
  const { db } = requireDb()
  const prompt = planMakeQuiz(db, req)
  const before = draftUids(db)
  const since = nowIso()
  const saved = (): QuizDraftRow | null => madeDraft(requireDb().db, req.moduleId, before, since)
  let reply = ''
  try {
    reply = await runClaudeTask('quiz', 'Writing the quiz', prompt, MAKE_QUIZ_TOOLS, allow, TIMEOUT_MS)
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

export function registerMakeQuizIpc(): void {
  handle('quizzes:make', request, make)
  handle('quizzes:reusable', z.object({ moduleId: z.number().int().positive(), format: z.enum(['choice', 'mixed', 'written']) }).strict(), (r) => reusableCount(requireDb().db, r.moduleId, r.format))
  handle('quizzes:makePrompt', request, (req) => {
    const { db } = requireDb()
    const prompt = withInstructions(db, 'quiz', planMakeQuiz(db, req))
    allow()
    return { prompt }
  })
}
