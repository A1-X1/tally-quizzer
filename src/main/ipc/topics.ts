import { z } from 'zod'
import { requireDb } from '../context'
import { topicMap } from '../services/topics'
import { handle } from './handle'

export function registerTopicsIpc(): void {
  handle('modules:topicMap', z.object({ id: z.number().int().positive() }).strict(), (req) => topicMap(requireDb().db, req.id))
}
