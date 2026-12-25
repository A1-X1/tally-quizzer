import { z } from 'zod'
import { ASK_TOOLS } from '../claudeCode'
import { runClaudeTask } from '../claudeRun'
import { requireDb } from '../context'
import { writePermissions } from '../mcp/permissions'
import { withInstructions } from '../services/claudeTasks'
import { ask, startAsk } from '../services/passages'
import { handle } from './handle'
import { registerPassageQuizIpc } from './passageQuiz'

const fraction = z.number().min(0).max(1)
// The service says what is wrong with text that is too long; these limits only stop nonsense.
const askRequest = z
  .object({
    materialId: z.number().int().positive(),
    page: z.number().int().positive(),
    text: z.string().max(1_000_000),
    rects: z.array(z.object({ x: fraction, y: fraction, w: fraction, h: fraction }).strict()).max(5000),
    question: z.string().max(100_000)
  })
  .strict()

export function registerPassagesIpc(): void {
  handle('passages:ask', askRequest, (req) =>
    ask(
      () => requireDb().db,
      req,
      (prompt) => runClaudeTask('ask', 'Asking', prompt, ASK_TOOLS, () => writePermissions(requireDb().db, { studyHelp: true }))
    )
  )
  handle('passages:askPrompt', askRequest, (req) => {
    const { db } = requireDb()
    const { mark, prompt } = startAsk(db, req)
    return { mark, prompt: withInstructions(db, 'ask', prompt) }
  })
  registerPassageQuizIpc()
}
