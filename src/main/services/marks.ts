import { z } from 'zod'
import type { DB } from '../db/connection'
import { MAX_MARK_NOTE, MAX_MARK_QUOTE, MAX_MARK_RECTS } from '../../shared/marks'
import { MARK_COLOURS, type DocMark, type DocSelection, type MarkColour, type MarkRect } from '../../shared/types'
import { UserError } from './rows'
import { splitPages } from './viewer'

/** Highlights and notes on materials. They live in the database; the file itself is never changed. */

const fraction = z.number().min(0).max(1)
/** Rounding may take the far edge a hair past the page. */
const EDGE = 1.0001
export const markRect: z.ZodType<MarkRect> = z
  .object({ x: fraction, y: fraction, w: fraction, h: fraction })
  .strict()
  .refine((r) => r.x + r.w <= EDGE && r.y + r.h <= EDGE, 'outside the page')

const colour = z.enum(MARK_COLOURS)
// Longer text is refused by the service, which says why; this only stops something absurd.
const text = z.string().max(500_000)

export const markInput = z
  .object({
    materialId: z.number().int().positive(),
    page: z.number().int().positive().max(100_000),
    text,
    rects: z.array(markRect).max(MAX_MARK_RECTS),
    colour,
    note: text
  })
  .strict()

export const markChange = z.object({ id: z.number().int().positive(), colour: colour.optional(), note: text.optional() }).strict()

interface RawMark {
  id: number
  material_id: number
  page: number
  quote: string
  rects_json: string
  colour: string
  note: string
  question: string | null
  answer: string | null
  created_at: string
  updated_at: string
}

/** Rows can come from another computer through sync, so read them without trusting them. */
function readRects(json: string): MarkRect[] {
  try {
    const v = JSON.parse(json) as unknown
    return Array.isArray(v) ? v.slice(0, MAX_MARK_RECTS).flatMap((r) => markRect.safeParse(r).data ?? []) : []
  } catch {
    return []
  }
}

function mapMark(r: RawMark): DocMark {
  return {
    id: r.id,
    materialId: r.material_id,
    page: r.page,
    text: r.quote,
    rects: readRects(r.rects_json),
    colour: colour.safeParse(r.colour).data ?? 'yellow',
    note: r.note,
    question: r.question,
    answer: r.answer,
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }
}

function getMark(db: DB, id: number): DocMark {
  const r = db.prepare('SELECT * FROM doc_marks WHERE id = ?').get(id) as RawMark | undefined
  if (!r) throw new UserError('That highlight no longer exists. It may have been deleted on another computer.', 'NOT_FOUND')
  return mapMark(r)
}

/** How many pages (or parts) a material has, or null when its text doesn't say. */
function pageCount(db: DB, materialId: number): number | null {
  const m = db.prepare('SELECT kind, text FROM materials WHERE id = ?').get(materialId) as { kind: string; text: string } | undefined
  if (!m) throw new UserError('That material no longer exists.', 'NOT_FOUND')
  const pages = splitPages(m.text)
  return pages.length === 0 || (m.kind === 'pdf' && pages[0].page === null) ? null : pages.length
}

// eslint-disable-next-line no-control-regex
const tidy = (s: string): string => s.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B-\u001F\u007F]/g, '').trim()

function checkNote(note: string): string {
  const n = tidy(note)
  if (n.length > MAX_MARK_NOTE) throw new UserError(`That note is too long. Keep it under ${MAX_MARK_NOTE.toLocaleString('en-GB')} characters, or split it over two highlights.`)
  return n
}

/** All of a material's marks, in reading order. */
export function listMarks(db: DB, materialId: number): DocMark[] {
  const top = (m: DocMark): number => (m.rects.length ? Math.min(...m.rects.map((r) => r.y)) : 0)
  return (db.prepare('SELECT * FROM doc_marks WHERE material_id = ? ORDER BY page, id').all(materialId) as RawMark[])
    .map(mapMark)
    .sort((a, b) => a.page - b.page || top(a) - top(b) || a.id - b.id)
}

export function addMark(db: DB, input: DocSelection & { colour: MarkColour; note: string }): DocMark {
  const quote = tidy(input.text)
  if (!quote) throw new UserError('Select some text first.')
  if (quote.length > MAX_MARK_QUOTE) throw new UserError('That is too long for one highlight. Select a shorter part.')
  const note = checkNote(input.note)
  const m = markInput.parse({ ...input, text: quote, note })
  const pages = pageCount(db, m.materialId)
  if (pages !== null && m.page > pages) throw new UserError('That page isn’t in this material.')
  const now = new Date().toISOString()
  const info = db
    .prepare('INSERT INTO doc_marks (material_id, page, quote, rects_json, colour, note, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(m.materialId, m.page, quote, JSON.stringify(m.rects), m.colour, note, now, now)
  return getMark(db, Number(info.lastInsertRowid))
}

export function updateMark(db: DB, change: { id: number; colour?: MarkColour; note?: string }): DocMark {
  const c = markChange.parse(change)
  const old = getMark(db, c.id)
  const next = { colour: c.colour ?? old.colour, note: c.note === undefined ? old.note : checkNote(c.note) }
  // Saving what is already there is not an edit, so it must not win over one made elsewhere.
  if (next.colour === old.colour && next.note === old.note) return old
  // Syncing keeps the later edit, so this one must come after the last, whatever the clocks say.
  const after = Date.parse(old.updatedAt) + 1 || 0
  db.prepare('UPDATE doc_marks SET colour = ?, note = ?, updated_at = ? WHERE id = ?').run(
    next.colour,
    next.note,
    new Date(Math.max(Date.now(), after)).toISOString(),
    c.id
  )
  return getMark(db, c.id)
}

/** Deleting one that is already gone is fine. */
export function removeMark(db: DB, id: number): void {
  db.prepare('DELETE FROM doc_marks WHERE id = ?').run(id)
}
