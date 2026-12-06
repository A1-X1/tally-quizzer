import Database from 'better-sqlite3'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { DB } from '../db/connection'
import { APPLICATION_ID, SCHEMA_VERSION } from '../db/schema'
import { DB_FILE, readConfig } from '../storage'

/** Electron's default userData folder for an app named Tally, used when none is passed. */
export function defaultUserData(): string {
  const home = os.homedir()
  if (process.platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'Tally')
  if (process.platform === 'win32') return path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Tally')
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Tally')
}

/** The data folder the app is using, read from its config each time so moves are followed. */
export function resolveDataDir(userData: string | null): string {
  if (process.env.TALLY_DATA_DIR) return process.env.TALLY_DATA_DIR
  const cfg = readConfig(path.join(userData || defaultUserData(), 'config.json'))
  if (!cfg.dataDir) throw new Error('Tally has not been set up on this computer yet. Open Tally and choose where to keep your data first.')
  if (!fs.existsSync(path.join(cfg.dataDir, DB_FILE))) {
    throw new Error(`Tally's data folder (${cfg.dataDir}) can't be found. Open Tally to locate it.`)
  }
  return cfg.dataDir
}

/**
 * Open the database without migrating it. The app owns upgrades (it backs up first), so a
 * database on an older schema is refused until Tally has been opened once.
 */
export function openMcpDatabase(dataDir: string): DB {
  const db = new Database(path.join(dataDir, DB_FILE), { fileMustExist: true })
  try {
    db.pragma('busy_timeout = 5000')
    db.pragma('foreign_keys = ON')
    const appId = db.pragma('application_id', { simple: true }) as number
    const version = db.pragma('user_version', { simple: true }) as number
    if (appId !== APPLICATION_ID) throw new Error('The file in the data folder is not a Tally database.')
    if (version < SCHEMA_VERSION) throw new Error('Tally was updated. Open Tally once to finish updating your data, then try again.')
    if (version > SCHEMA_VERSION) throw new Error('Your data was saved by a newer version of Tally. Update Tally, then reconnect it to Claude.')
    return db
  } catch (e) {
    db.close()
    throw e
  }
}
