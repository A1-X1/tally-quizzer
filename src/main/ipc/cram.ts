import { z } from 'zod'
import { requireDb } from '../context'
import { cramStatus, nextRound, startCram } from '../services/cram'
import { remember } from '../sync/refind'
import { sync } from '../sync/service'
import { handle } from './handle'

const id = z.number().int().positive()
const ofAttempt = z.object({ attemptId: id }).strict()

export function registerCramIpc(): void {
  handle(
    'cram:start',
    z
      .object({
        moduleId: id,
        minutes: z.number().int().min(1).max(600).nullable(),
        topics: z.array(z.string().max(200)).max(100),
        replaceInProgress: z.boolean()
      })
      .strict(),
    async (req) => {
      // As for any quiz: take newer progress from another computer first, then find the module again.
      const mod = remember(requireDb().db, 'modules', req.moduleId)
      await sync.beforeQuiz()
      const { db } = requireDb()
      const attemptId = startCram(db, { ...req, moduleId: mod(db) })
      sync.noteQuizActivity()
      return { attemptId }
    }
  )
  // Between rounds nothing waits for a sync: the clock is running.
  handle('cram:next', ofAttempt, (req) => {
    const attemptId = nextRound(requireDb().db, req.attemptId)
    sync.noteQuizActivity()
    return { attemptId }
  })
  handle('cram:status', ofAttempt, (req) => cramStatus(requireDb().db, req.attemptId))
}
