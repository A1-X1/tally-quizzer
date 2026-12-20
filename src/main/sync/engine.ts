import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import Database from 'better-sqlite3'
import { checkDatabaseFile, openDatabase, summarise, type DB } from '../db/connection'
import { SCHEMA_VERSION } from '../db/schema'
import type { DataSummary } from '../../shared/types'
import { copyPath } from '../services/materials'
import { mergeInto, type MergeReport } from './merge'
import { OfflineError, type RemoteFile, type RemoteStore } from './store'

const gzip = promisify(zlib.gzip)
const gunzip = promisify(zlib.gunzip)

/**
 * The sync engine. Each computer keeps its own live database and never shares it. Syncing
 * moves complete, verified copies ("snapshots") through a shared folder:
 *
 *   state-<device id>.json     the snapshot each computer last saved, and the line of snapshots
 *                              before it. Each computer writes only its own, so two computers
 *                              saving at once (or a sync app slow to pass a file on) can never
 *                              hide one's save from the other. The current snapshot is the
 *                              newest that no other one follows on from.
 *   state.json                 the same, as written by Tally 1.7.0 and earlier, still read and
 *                              written so those versions keep syncing
 *   snapshot-<rev>.sqlite.gz   a copy of the data, without this computer's settings
 *   device-<id>.json           each computer and when it last synced
 *   material-<sha256>          study files, when the person chooses to sync them
 *
 * A computer knows the snapshot it last matched (its base) and whether it has changed since
 * (the change counter). If the current snapshot descends from its base and nothing changed
 * here, it takes the snapshot. If only this computer changed, it saves a new one. If both
 * changed, the person chooses to combine them or keep this computer's.
 */

export const STATE_FILE = 'state.json'
const LINEAGE_LIMIT = 500
const HISTORY_LIMIT = 30

export interface Device {
  id: string
  name: string
}

export interface HistoryEntry {
  rev: string
  savedAt: string
  deviceId: string
  deviceName: string
  note: string | null
  snapshot: string
  counts: DataSummary
}

export interface Head {
  format: 1
  rev: string
  savedAt: string
  device: Device
  schemaVersion: number
  appVersion: string
  counts: DataSummary
  note: string | null
  /** uid of the newest finished attempt in this snapshot. */
  latestAttempt: string | null
  /** The most recently finished quizzes, newest first, to say what changed. */
  recent: RecentAttempt[]
  snapshot: string
  lineage: string[]
  history: HistoryEntry[]
}

export interface RecentAttempt {
  uid: string
  title: string
  at: string
}

export function recentAttempts(db: DB, limit = 100): RecentAttempt[] {
  return db
    .prepare(
      `SELECT a.uid, q.title, a.submitted_at AS at FROM attempts a JOIN quizzes q ON q.id = a.quiz_id
       WHERE a.status = 'submitted' AND a.is_practice = 0 ORDER BY a.submitted_at DESC LIMIT ?`
    )
    .all(limit) as RecentAttempt[]
}

export interface DeviceRecord {
  id: string
  name: string
  platform: string
  lastSyncAt: string
  appVersion: string
}

/** What this computer last matched. */
export interface Base {
  rev: string | null
  clock: number
}

export type Assessment =
  | { kind: 'empty' }
  | { kind: 'same'; head: Head }
  | { kind: 'ahead'; head: Head | null }
  | { kind: 'behind'; head: Head }
  | { kind: 'join'; head: Head }
  | { kind: 'diverged'; head: Head }

export interface EngineOptions {
  store: RemoteStore
  db: () => DB
  dataDir: string
  device: Device
  appVersion: string
  includeMaterials: boolean
  keepCopies: number
  /** Swap the live database for a verified file in the data folder, keeping this computer's settings. */
  replaceDatabase: (staged: string) => Promise<void>
  /** Save a backup of the live database before it changes. Returns its name. */
  backup: (reason: string) => Promise<string>
}

export const readClock = (db: DB): number => (db.prepare('SELECT n FROM sync_clock WHERE id = 1').pluck().get() as number | undefined) ?? 0

export function isEmpty(db: DB): boolean {
  const s = summarise(db)
  return s.modules === 0 && s.quizzes === 0
}

function parseHead(buf: Buffer | null): Head | null {
  if (!buf) return null
  try {
    const h = JSON.parse(buf.toString('utf8')) as Head
    if (h.format !== 1 || typeof h.rev !== 'string' || typeof h.snapshot !== 'string' || !Array.isArray(h.lineage)) return null
    if (!Array.isArray(h.history)) h.history = []
    if (!Array.isArray(h.recent)) h.recent = []
    return h
  } catch {
    return null
  }
}

const STATE_NAME = /^state(-[A-Za-z0-9-]+)?\.json$/
export const deviceStateName = (id: string): string => `state-${id}.json`

/** Every saved state in the folder: one per computer, and the shared one older versions write. */
export async function readHeads(store: RemoteStore): Promise<Head[]> {
  const names = new Set([STATE_FILE, ...(await store.list()).map((f) => f.name).filter((n) => STATE_NAME.test(n))])
  const out = new Map<string, Head>()
  for (const name of names) {
    const h = parseHead(await store.read(name))
    if (h && !out.has(h.rev)) out.set(h.rev, h)
  }
  return [...out.values()]
}

/** No modules and no attempts: nothing anyone would want to keep. */
export const isBlank = (c: { modules: number; attempts: number } | null | undefined): boolean => !!c && c.modules === 0 && c.attempts === 0

/**
 * The current snapshot: of the saves that no other save follows on from, the newest one with
 * something in it. An empty save (from a computer that saved before it had any data) never
 * hides one with data, whatever their times. A save that diverged from the current one is
 * found by the computer that made it, which then fills in, saves after it, or asks.
 */
export function pickHead(heads: Head[]): Head | null {
  const tips = heads.filter((h) => !heads.some((o) => o.rev !== h.rev && o.lineage.includes(h.rev)))
  return (
    tips.sort(
      (a, b) => Number(isBlank(a.counts)) - Number(isBlank(b.counts)) || b.savedAt.localeCompare(a.savedAt) || b.rev.localeCompare(a.rev)
    )[0] ?? null
  )
}

/**
 * When this computer and the folder disagree, what can be done without asking: fill an empty
 * computer from the folder (unless something was deleted here, which the person may mean),
 * or save over an empty copy in the folder. Null means ask.
 */
export function settleWithoutAsking(kind: 'join' | 'diverged', here: DataSummary, deletedHere: boolean, there: Head): 'pull' | 'push' | null {
  if (isBlank(here) && (kind === 'join' || !deletedHere)) return 'pull'
  if (isBlank(there.counts)) return 'push'
  return null
}

export async function readHead(store: RemoteStore): Promise<Head | null> {
  return pickHead(await readHeads(store))
}

export function assess(head: Head | null, base: Base, clock: number): Assessment {
  const dirty = base.clock !== clock
  if (!head) return base.rev === null ? { kind: 'empty' } : { kind: 'ahead', head: null }
  if (head.rev === base.rev) return dirty ? { kind: 'ahead', head } : { kind: 'same', head }
  if (base.rev === null) return { kind: 'join', head }
  if (head.lineage.includes(base.rev) && !dirty) return { kind: 'behind', head }
  return { kind: 'diverged', head }
}

/** A consistent copy of the live data without this computer's settings, compressed. */
export async function makeSnapshot(db: DB, workDir: string): Promise<Buffer> {
  const tmp = path.join(workDir, `snapshot-${randomUUID()}.sqlite`)
  try {
    await db.backup(tmp)
    const copy = new Database(tmp)
    try {
      copy.exec('DELETE FROM settings')
      copy.exec('VACUUM')
    } finally {
      copy.close()
    }
    return await gzip(fs.readFileSync(tmp), { level: 6 })
  } finally {
    fs.rmSync(tmp, { force: true })
    fs.rmSync(`${tmp}-journal`, { force: true })
  }
}

export class NewerVersionError extends Error {}

/**
 * Unpack a snapshot into a verified database file in the data folder, upgraded to this
 * version's schema. The caller removes it when done.
 */
export async function stageSnapshot(data: Buffer, dataDir: string): Promise<string> {
  const staged = path.join(dataDir, `incoming-${randomUUID()}.sqlite`)
  try {
    fs.writeFileSync(staged, await gunzip(data))
    const check = checkDatabaseFile(staged)
    if ((check.schemaVersion ?? 0) > SCHEMA_VERSION) {
      throw new NewerVersionError('Your other computer is using a newer version of Tally. Update Tally on this computer to keep syncing.')
    }
    if (!check.valid) throw new Error(`The synced copy is damaged (${check.reason}). Tally will keep using the data on this computer.`)
    openDatabase(staged).close()
    return staged
  } catch (e) {
    dropStaged(staged)
    throw e
  }
}

export function dropStaged(file: string): void {
  fs.rmSync(file, { force: true })
  fs.rmSync(`${file}-journal`, { force: true })
}

const snapshotName = (rev: string): string => `snapshot-${rev}.sqlite.gz`
const deviceName = (id: string): string => `device-${id}.json`
const materialName = (sha: string): string => `material-${sha}`

/** The newest finished attempt, and a note naming its quiz if it is new since `parent`. */
function latestFinished(db: DB, parent: Head | null): { uid: string | null; note: string | null } {
  const row = db
    .prepare(
      `SELECT a.uid, q.title FROM attempts a JOIN quizzes q ON q.id = a.quiz_id
       WHERE a.status = 'submitted' ORDER BY a.submitted_at DESC, a.id DESC LIMIT 1`
    )
    .get() as { uid: string; title: string } | undefined
  if (!row) return { uid: null, note: null }
  return {
    uid: row.uid,
    note: row.uid !== (parent?.latestAttempt ?? null) ? `after you finished “${row.title}”` : null
  }
}

export class SyncEngine {
  constructor(private o: EngineOptions) {}

  get store(): RemoteStore {
    return this.o.store
  }

  async check(base: Base): Promise<Assessment> {
    const heads = await readHeads(this.o.store)
    // Saved by Tally 1.7.0 or earlier on this computer: give it this computer's own state file,
    // so the other computers see it even if the shared file reaches them as someone else's.
    const mine = deviceStateName(this.o.device.id)
    if (!(await this.o.store.read(mine))) {
      const legacy = parseHead(await this.o.store.read(STATE_FILE))
      if (legacy && legacy.device.id === this.o.device.id) await this.o.store.write(mine, Buffer.from(JSON.stringify(legacy, null, 2)))
    }
    return assess(pickHead(heads), base, readClock(this.o.db()))
  }

  /**
   * Save this computer's data as the new current snapshot, following `parent`.
   * Returns null without changing anything if another computer saved in the meantime.
   */
  async push(parent: Head | null): Promise<{ head: Head; base: Base } | null> {
    const { store, device } = this.o
    const db = this.o.db()
    const clock = readClock(db)
    const data = await makeSnapshot(db, this.o.dataDir)
    const rev = randomUUID()
    const counts = summarise(db)
    const savedAt = new Date().toISOString()
    const { uid: latestAttempt, note } = latestFinished(db, parent)
    await store.write(snapshotName(rev), data)
    if (this.o.includeMaterials) await this.uploadMaterials(db)

    // Another computer may have saved while this one was uploading.
    const now = await readHead(store)
    if ((now?.rev ?? null) !== (parent?.rev ?? null)) {
      await store.remove(snapshotName(rev)).catch(() => undefined)
      return null
    }
    const entry: HistoryEntry = {
      rev,
      savedAt,
      deviceId: device.id,
      deviceName: device.name,
      note,
      snapshot: snapshotName(rev),
      counts
    }
    const head: Head = {
      format: 1,
      rev,
      savedAt,
      device,
      schemaVersion: SCHEMA_VERSION,
      appVersion: this.o.appVersion,
      counts,
      note,
      latestAttempt,
      recent: recentAttempts(db),
      snapshot: snapshotName(rev),
      lineage: [...(parent?.lineage ?? []), rev].slice(-LINEAGE_LIMIT),
      history: [entry, ...(parent?.history ?? [])].slice(0, HISTORY_LIMIT)
    }
    const json = Buffer.from(JSON.stringify(head, null, 2))
    await store.write(deviceStateName(device.id), json)
    await store.write(STATE_FILE, json)
    await this.recordDevice()
    await this.prune(head).catch(() => undefined)
    return { head, base: { rev, clock } }
  }

  /** Replace this computer's data with a snapshot. A backup is saved first. */
  async pull(head: Head, snapshot = head.snapshot): Promise<Base> {
    const data = await this.o.store.read(snapshot)
    if (!data) throw new OfflineError('The newest copy has not finished arriving yet. Tally will try again.')
    const staged = await stageSnapshot(data, this.o.dataDir)
    try {
      await this.o.backup('pre-sync')
      await this.o.replaceDatabase(staged)
    } finally {
      dropStaged(staged)
    }
    await this.downloadMaterials().catch(() => undefined)
    await this.recordDevice()
    return { rev: head.rev, clock: readClock(this.o.db()) }
  }

  /** Combine the current snapshot into this computer's data, then save the result. */
  async combine(head: Head): Promise<{ report: MergeReport; head: Head; base: Base } | null> {
    const data = await this.o.store.read(head.snapshot)
    if (!data) throw new OfflineError('The newest copy has not finished arriving yet. Tally will try again.')
    const staged = await stageSnapshot(data, this.o.dataDir)
    let report: MergeReport
    try {
      await this.o.backup('pre-sync')
      const other = new Database(staged, { readonly: true })
      try {
        report = mergeInto(this.o.db(), other)
      } finally {
        other.close()
      }
    } finally {
      dropStaged(staged)
    }
    await this.downloadMaterials().catch(() => undefined)
    const pushed = await this.push(head)
    return pushed ? { report, ...pushed } : null
  }

  async recordDevice(): Promise<void> {
    const rec: DeviceRecord = {
      id: this.o.device.id,
      name: this.o.device.name,
      platform: process.platform,
      lastSyncAt: new Date().toISOString(),
      appVersion: this.o.appVersion
    }
    await this.o.store.write(deviceName(this.o.device.id), Buffer.from(JSON.stringify(rec, null, 2)))
  }

  async devices(): Promise<DeviceRecord[]> {
    const files = await this.o.store.list()
    const out: DeviceRecord[] = []
    for (const f of files.filter((x) => /^device-[A-Za-z0-9-]+\.json$/.test(x.name))) {
      try {
        const d = JSON.parse(((await this.o.store.read(f.name)) ?? Buffer.from('')).toString('utf8')) as DeviceRecord
        if (d && typeof d.id === 'string' && typeof d.name === 'string') out.push(d)
      } catch {
        /* skip unreadable */
      }
    }
    return out.sort((a, b) => b.lastSyncAt.localeCompare(a.lastSyncAt))
  }

  /** Copies of study files missing from the shared folder. */
  private async uploadMaterials(db: DB): Promise<void> {
    const have = new Set((await this.o.store.list()).map((f) => f.name))
    const rows = db
      .prepare(
        'SELECT m.content_sha256 AS sha, m.copy_name, mo.name AS module FROM materials m JOIN modules mo ON mo.id = m.module_id WHERE m.copy_name IS NOT NULL'
      )
      .all() as { sha: string; copy_name: string; module: string }[]
    for (const r of rows) {
      if (have.has(materialName(r.sha))) continue
      const file = copyPath(this.o.dataDir, r.module, r.copy_name)
      if (!fs.existsSync(file)) continue
      await this.o.store.write(materialName(r.sha), fs.readFileSync(file))
      have.add(materialName(r.sha))
    }
  }

  /** Study files that are in the shared folder but not on this computer. */
  async downloadMaterials(): Promise<number> {
    const db = this.o.db()
    const have = new Set((await this.o.store.list()).map((f) => f.name))
    const rows = db
      .prepare(
        'SELECT m.content_sha256 AS sha, m.copy_name, mo.name AS module FROM materials m JOIN modules mo ON mo.id = m.module_id WHERE m.copy_name IS NOT NULL'
      )
      .all() as { sha: string; copy_name: string; module: string }[]
    let n = 0
    const { createHash } = await import('node:crypto')
    for (const r of rows) {
      const file = copyPath(this.o.dataDir, r.module, r.copy_name)
      if (fs.existsSync(file) || !have.has(materialName(r.sha))) continue
      const data = await this.o.store.read(materialName(r.sha))
      if (!data || createHash('sha256').update(data).digest('hex') !== r.sha) continue
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, data)
      n++
    }
    return n
  }

  /** Bytes of study files that syncing them would use. */
  materialBytes(): number {
    return (this.o.db().prepare('SELECT COALESCE(SUM(bytes), 0) FROM materials WHERE copy_name IS NOT NULL').pluck().get() as number) ?? 0
  }

  /** Remove snapshots beyond the kept copies, and study files nothing uses. */
  async prune(head: Head): Promise<void> {
    // Keep what any computer's saved state still points at, not only the current one.
    const keep = new Set<string>()
    for (const h of [head, ...(await readHeads(this.o.store))]) {
      keep.add(h.snapshot)
      for (const e of h.history.slice(0, Math.max(1, this.o.keepCopies + 1))) keep.add(e.snapshot)
    }
    const files = await this.o.store.list()
    const hourAgo = Date.now() - 60 * 60_000
    const old = (f: RemoteFile): boolean => Date.parse(f.modifiedAt) < hourAgo
    for (const f of files) {
      if (/^snapshot-.+\.sqlite\.gz$/.test(f.name) && !keep.has(f.name) && old(f)) await this.o.store.remove(f.name)
    }
    const used = new Set((this.o.db().prepare('SELECT DISTINCT content_sha256 FROM materials').pluck().all() as string[]).map(materialName))
    for (const f of files) {
      if (/^material-[0-9a-f]{64}$/.test(f.name) && !used.has(f.name) && old(f)) await this.o.store.remove(f.name)
    }
  }
}
