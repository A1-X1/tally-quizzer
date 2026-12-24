// Semicolon-separated lists in CSV cells (option_feedback, items, pin, accepted answers).

/**
 * Split a cell on semicolons. `\;` stands for a literal semicolon. A semicolon inside $…$ or
 * $$…$$ maths never splits, so LaTeX such as `$a\;b$` (a thick space) stays whole and unchanged.
 * Entries are trimmed; empty entries are kept, so callers can check the count.
 */
export function splitList(cell: string): string[] {
  const out: string[] = []
  let cur = ''
  let inMaths = false
  for (let i = 0; i < cell.length; i++) {
    const ch = cell[i]
    if (ch === '\\' && cell[i + 1] === ';') {
      // Inside maths, keep LaTeX's \; as written; outside, it is an escaped semicolon.
      cur += inMaths ? '\\;' : ';'
      i++
      continue
    }
    if (ch === '\\' && cell[i + 1] === '$') {
      cur += '\\$'
      i++
      continue
    }
    if (ch === '$') {
      if (cell[i + 1] === '$') {
        cur += '$$'
        i++
      } else cur += '$'
      inMaths = !inMaths
      continue
    }
    if (ch === ';' && !inMaths) {
      out.push(cur.trim())
      cur = ''
      continue
    }
    cur += ch
  }
  out.push(cur.trim())
  return out
}

/** The inverse of splitList, for writing a list back into one cell. */
export function joinList(items: readonly string[]): string {
  return items.map((s) => s.replace(/;/g, (m, off: number, str: string) => (insideMaths(str, off) ? m : '\\;'))).join(';')
}

/** Whether a position falls inside $…$ or $$…$$, counted the way splitList does. */
function insideMaths(s: string, at: number): boolean {
  let inside = false
  for (let i = 0; i < at; i++) {
    if (s[i] === '\\' && s[i + 1] === '$') i++
    else if (s[i] === '$') {
      if (s[i + 1] === '$') i++
      inside = !inside
    }
  }
  return inside
}
