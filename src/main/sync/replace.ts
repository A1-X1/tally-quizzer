import fs from 'node:fs'
import path from 'node:path'
import Database from 'better-sqlite3'
import { checkDatabaseFile, openDatabase, type DB } from '../db/connection'
import { DB_FILE } from '../storage'

/**
 * Swap the live database for a verified copy in the same data folder, keeping this
 * computer's own settings (theme, onboarding and so on). Returns the newly opened database.
 * If the copy cannot be opened, the previous file is put back and reopened.
 */
export function replaceLiveDatabase(current: DB, dataDir: string, staged: string, appVersion: string): DB {
  const settings = current.prepare('SELECT key, value FROM settings').all() as {
    key: string
    value: string
  }[]
  const copy = new Database(staged)
  try {
    copy.pragma('foreign_keys = ON')
    copy.transaction(() => {
      copy.exec('DELETE FROM settings')
      const put = copy.prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
      for (const s of settings) if (s.key !== 'app_version') put.run(s.key, s.value)
      put.run('app_version', appVersion)
    })()
  } finally {
    copy.close()
  }
  const check = checkDatabaseFile(staged)
  if (!check.valid) throw new Error(`The synced copy failed verification (${check.reason}), so nothing was changed.`)

  const live = path.join(dataDir, DB_FILE)
  const previous = path.join(dataDir, `${DB_FILE}.previous`)
  current.close()
  fs.rmSync(`${live}-journal`, { force: true })
  fs.rmSync(previous, { force: true })
  fs.renameSync(live, previous)
  fs.renameSync(staged, live)
  try {
    const db = openDatabase(live)
    fs.rmSync(previous, { force: true })
    return db
  } catch (e) {
    fs.rmSync(live, { force: true })
    fs.renameSync(previous, live)
    const db = openDatabase(live)
    ;(e as Error & { reopened?: DB }).reopened = db
    throw e
  }
}
