import { createHash } from 'node:crypto'

// A question's identity across re-imports, attempts and computers. The `id` column gives it;
// without one, Tally makes one from the question's content, so the same question imported
// again (even into a new version, reordered) keeps its history.

/** Text compared for identity: case, spacing and Markdown emphasis don't change a question. */
function norm(s: string): string {
  return s.normalize('NFC').toLowerCase().replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim()
}

/** An id made from what the question asks and offers: "c-" and 10 hex digits. */
export function contentKey(prompt: string, options: readonly string[] = []): string {
  const h = createHash('sha256').update(norm(prompt), 'utf8')
  for (const o of options) h.update('\u0000').update(norm(o), 'utf8')
  return `c-${h.digest('hex').slice(0, 10)}`
}

/** An id given in the CSV: trimmed, case kept, spaces inside collapsed. */
export function cleanKey(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ')
}

export const KEY_MAX = 80
