import { z } from 'zod'
import { ctx, requireDb } from '../context'
import { forgetSearch, prepareSearch, search } from '../services/search'
import { handle } from './handle'

/** How long to keep everything read in once nobody is searching. */
const KEEP_MS = 5 * 60_000
let idle: NodeJS.Timeout | undefined

export function registerSearchIpc(): void {
  handle('search:query', z.object({ text: z.string().max(200) }).strict(), ({ text }) => {
    const { db } = requireDb()
    clearTimeout(idle)
    idle = setTimeout(() => forgetSearch(db), KEEP_MS)
    // Search opens with nothing typed: answer that, then get ready for the first letter.
    if (!text.trim()) {
      setImmediate(() => {
        try {
          if (ctx.db === db) prepareSearch(db)
        } catch {
          // The data folder was closed or changed meanwhile. A search says so itself.
        }
      })
    }
    return search(db, text)
  })
}
