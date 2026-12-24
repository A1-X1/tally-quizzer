import { z } from 'zod'
import { requireDb } from '../context'
import { addMark, listMarks, markChange, markInput, removeMark, updateMark } from '../services/marks'
import { handle } from './handle'

const id = z.number().int().positive()

export function registerMarksIpc(): void {
  handle('marks:list', z.object({ materialId: id }).strict(), (req) => listMarks(requireDb().db, req.materialId))
  handle('marks:add', markInput, (req) => addMark(requireDb().db, req))
  handle('marks:update', markChange, (req) => updateMark(requireDb().db, req))
  handle('marks:remove', z.object({ id }).strict(), (req) => removeMark(requireDb().db, req.id))
}
