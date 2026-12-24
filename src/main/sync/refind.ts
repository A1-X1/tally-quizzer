import type { DB } from '../db/connection'

type Table = 'modules' | 'quizzes' | 'attempts'

/**
 * Remember a row before a sync, to find it again after: the database may have been replaced by
 * another computer's copy, which numbers things differently. Falls back to the same id.
 */
export function remember(db: DB, table: Table, id: number): (after: DB) => number
export function remember(db: DB, table: Table, id: number | null): (after: DB) => number | null
export function remember(db: DB, table: Table, id: number | null): (after: DB) => number | null {
  const uid = id === null ? null : (db.prepare(`SELECT uid FROM ${table} WHERE id = ?`).pluck().get(id) as string | null | undefined)
  return (after) => (uid ? ((after.prepare(`SELECT id FROM ${table} WHERE uid = ?`).pluck().get(uid) as number | undefined) ?? id) : id)
}
