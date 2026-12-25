import { z } from 'zod'
import { mistakePrompt } from '../../shared/mistakePrompt'
import { MISTAKE_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { writePermissions } from '../mcp/permissions'
import { getResult } from '../services/attempts'
import { withInstructions } from '../services/claudeTasks'
import { findMistake, followUpPrompt, saveFollowUp } from '../services/mistakes'
import { UserError } from '../services/rows'
import { handle } from './handle'

const id = z.number().int().positive()
const request = z.object({ attemptId: id, questionId: id, similar: z.boolean() }).strict()
type Request = z.infer<typeof request>

/** The prompt for one mistake, once it is sure there is one to explain. */
function promptFor(req: Request): string {
  const { result, q } = findMistake(requireDb().db, req.attemptId, req.questionId)
  return mistakePrompt({ ...req, quizTitle: result.attempt.quizTitle, number: q.displayPosition })
}

export function registerMistakesIpc(): void {
  handle('mistakes:prompt', request, (req) => ({ prompt: withInstructions(requireDb().db, 'explain', promptFor(req)) }))
  handle('mistakes:ask', z.object({ attemptId: id, questionId: id, question: z.string().max(100_000) }).strict(), async (req) => {
    const prompt = followUpPrompt(requireDb().db, req.attemptId, req.questionId, req.question)
    const answer = await runClaudeTask('explain', 'Answering', prompt, [], () => undefined)
    saveFollowUp(requireDb().db, req.attemptId, req.questionId, req.question, answer)
    return getResult(requireDb().db, req.attemptId)
  })
  handle('mistakes:explain', request, async (req) => {
    const { db } = requireDb()
    const prompt = promptFor(req)
    const before = findMistake(db, req.attemptId, req.questionId).q.mistake?.at
    const savedNew = (): boolean => {
      const at = getResult(requireDb().db, req.attemptId).questions.find((q) => q.id === req.questionId)?.mistake?.at
      return at !== undefined && at !== before
    }
    let summary = ''
    try {
      summary = await runClaudeTask('explain', 'Explaining', prompt, MISTAKE_TOOLS, () => writePermissions(db, { studyHelp: true }))
    } catch (e) {
      // Stopped or failed after saving: the explanation is there, so show it.
      if (!savedNew()) throw e
    }
    if (!savedNew()) throw new UserError(`Claude didn't save an explanation, so try again. ${summary.replace(/\s+/g, ' ').slice(0, 240)}`.trim())
    return getResult(requireDb().db, req.attemptId)
  })
}
