import { z } from 'zod'
import { requireDb } from '../context'
import { hintsOn, setHintsOn, setUnsure, useHint } from '../services/attempts'
import { handle } from './handle'

const id = z.number().int().positive()

export function registerHintsIpc(): void {
  // The hint's text leaves the database only here, when the student asks for it.
  handle('attempts:hint', z.object({ attemptId: id, questionId: id }).strict(), (req) => ({ hint: useHint(requireDb().db, req.attemptId, req.questionId) }))
  handle('attempts:unsure', z.object({ attemptId: id, questionId: id, unsure: z.boolean() }).strict(), (req) =>
    setUnsure(requireDb().db, req.attemptId, req.questionId, req.unsure)
  )
  handle('settings:getHints', null, () => hintsOn(requireDb().db))
  handle('settings:setHints', z.object({ on: z.boolean() }).strict(), (req) => setHintsOn(requireDb().db, req.on))
}
