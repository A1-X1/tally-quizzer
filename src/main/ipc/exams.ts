import { z } from 'zod'
import { requireDb } from '../context'
import { countdown, listExams, setExam } from '../services/exams'
import { handle } from './handle'

export function registerExamsIpc(): void {
  const id = z.number().int().positive()
  handle('exams:list', null, () => listExams(requireDb().db))
  handle('exams:get', z.object({ moduleId: id }).strict(), (req) => countdown(requireDb().db, req.moduleId))
  handle('exams:set', z.object({ moduleId: id, date: z.string().max(20).nullable() }).strict(), (req) => setExam(requireDb().db, req.moduleId, req.date))
}
