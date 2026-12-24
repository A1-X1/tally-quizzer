import { fixPlainMaths } from '../../shared/plainMaths'
import { parseCsv, toCsv } from './parse'

/** The columns whose text is shown as quiz text, so its maths should be LaTeX. */
const TEXT_COLUMN = /^(question|option_[a-z]{1,2}|explanation|hint|group_stem|model_answer)$/

/**
 * A quiz CSV with maths written as plain text (x^2, sqrt(x)) turned into LaTeX in every quiz-text
 * column, and how many fields changed. Other columns, and a file that can't be read, are left alone.
 */
export function fixCsvMaths(text: string): { text: string; changed: number } {
  const parsed = parseCsv(text)
  if (parsed.error || parsed.records.length < 2) return { text, changed: 0 }
  const header = parsed.records[0].fields.map((h) => h.trim().toLowerCase().replace(/\s+/g, '_'))
  const cols = header.map((h, i) => (TEXT_COLUMN.test(h) ? i : -1)).filter((i) => i >= 0)
  let changed = 0
  const rows = parsed.records.map((r, ri) => {
    if (ri === 0) return r.fields
    return r.fields.map((f, i) => {
      if (!cols.includes(i)) return f
      const fixed = fixPlainMaths(f)
      if (fixed !== f) changed++
      return fixed
    })
  })
  return changed ? { text: toCsv(rows), changed } : { text, changed: 0 }
}
