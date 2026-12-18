import { app, BrowserWindow, net, safeStorage, shell } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { adopt, ctx } from '../context'
import { summarise, type DB } from '../db/connection'
import { createBackup } from '../storage'
import { UserError } from '../services/rows'
import { SYNC_EVENT } from '../../shared/api'
import type { SyncCopy, SyncDevice, SyncSide, SyncStatus } from '../../shared/types'
import { NewerVersionError, SyncEngine, readClock, readHead, recentAttempts, type Assessment, type Base, type Head } from './engine'
import { DriveStore, GoogleAuth, driveFolderUrl, googleConfig, signIn, type Fetch } from './google'
import { replaceLiveDatabase } from './replace'
import { AuthError, FolderStore, OfflineError, SYNC_FOLDER_NAME, folderSyncApp, type RemoteStore } from './store'

/**
 * Sync as the app uses it: settings for this computer, the Google sign-in, when to sync,
 * and what the screens are told. The engine does the syncing itself.
 */

interface SyncConfig {
  mode: 'off' | 'drive' | 'folder'
  folder: string | null
  driveFolderId: string | null
  email: string | null
  deviceId: string
  auto: boolean
  includeMaterials: boolean
  keepCopies: boolean
  /** The data folder this sync setup belongs to. */
  dataDir: string | null
  base: Base
  lastSyncAt: string | null
  lastNote: string | null
}

const KEEP_COPIES = 10
const CHECK_EVERY_MS = 5 * 60_000
const SAVE_AFTER_IDLE_MS = 60_000
const QUIT_TIMEOUT_MS = 10_000

const configFile = (): string => path.join(app.getPath('userData'), 'sync.json')
const authFile = (): string => path.join(app.getPath('userData'), 'sync-auth.json')

function defaults(): SyncConfig {
  return {
    mode: 'off',
    folder: null,
    driveFolderId: null,
    email: null,
    deviceId: randomUUID(),
    auto: true,
    includeMaterials: false,
    keepCopies: true,
    dataDir: null,
    base: { rev: null, clock: 0 },
    lastSyncAt: null,
    lastNote: null
  }
}

function readConfig(): SyncConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(configFile(), 'utf8')) as Partial<SyncConfig>
    const d = defaults()
    return {
      ...d,
      ...raw,
      mode: raw.mode === 'drive' || raw.mode === 'folder' ? raw.mode : 'off',
      deviceId: typeof raw.deviceId === 'string' && /^[A-Za-z0-9-]{8,64}$/.test(raw.deviceId) ? raw.deviceId : d.deviceId,
      base: raw.base && typeof raw.base.clock === 'number' ? { rev: raw.base.rev ?? null, clock: raw.base.clock } : d.base
    }
  } catch {
    return defaults()
  }
}

function writeConfig(c: SyncConfig): void {
  fs.mkdirSync(path.dirname(configFile()), { recursive: true })
  const tmp = `${configFile()}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(c, null, 2))
  fs.renameSync(tmp, configFile())
}

// The Google refresh token stays on this computer, encrypted by the system keychain where
// one is available, like the AI key. It is never in the data folder and never synced.
function saveRefreshToken(token: string | null): void {
  if (!token) {
    fs.rmSync(authFile(), { force: true })
    return
  }
  const secure = safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text')
  const body = secure ? { enc: safeStorage.encryptString(token).toString('base64') } : { plain: token }
  fs.mkdirSync(path.dirname(authFile()), { recursive: true })
  fs.writeFileSync(authFile(), JSON.stringify(body), { mode: 0o600 })
}

function loadRefreshToken(): string | null {
  try {
    const raw = JSON.parse(fs.readFileSync(authFile(), 'utf8')) as {
      enc?: string
      plain?: string
    }
    if (raw.plain) return raw.plain
    if (raw.enc) return safeStorage.decryptString(Buffer.from(raw.enc, 'base64'))
  } catch {
    /* none */
  }
  return null
}

/** "Sams-MacBook-Pro.local" → "Sams MacBook Pro". */
export function computerName(host = os.hostname()): string {
  const n = host
    .replace(/\.(local|lan|home|localdomain)$/i, '')
    .replace(/[-_]+/g, ' ')
    .trim()
  return n || 'This computer'
}

// Requests to Google are allowed through the app's network filter only while sync makes them.
let inFlight = 0
const fetchFn: Fetch = async (url, init) => {
  inFlight++
  try {
    return await net.fetch(url, init)
  } finally {
    inFlight--
  }
}

export function isAllowedSyncRequest(url: string): boolean {
  if (inFlight === 0) return false
  const g = googleConfig()
  if (!g) return false
  if (url.startsWith(g.tokenUrl) || url.startsWith(g.revokeUrl)) return true
  if (url.startsWith(`${g.apiBase}/drive/v3/`) || url.startsWith(`${g.uploadBase}/upload/drive/v3/`)) return true
  // Drive serves some downloads from its content hosts.
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && u.hostname.endsWith('.googleusercontent.com')
  } catch {
    return false
  }
}

const deletedAnything = (db: DB): boolean => db.prepare('SELECT 1 FROM sync_tombstones LIMIT 1').get() !== undefined

/** No modules and no attempts: nothing anyone would want to keep. */
const isBlank = (c: { modules: number; attempts: number } | null | undefined): boolean => !!c && c.modules === 0 && c.attempts === 0

class SyncService {
  // Read on first use: the settings folder is only final once the app has started.
  private _cfg: SyncConfig | null = null
  private get cfg(): SyncConfig {
    if (!this._cfg) this._cfg = readConfig()
    return this._cfg
  }
  private set cfg(c: SyncConfig) {
    this._cfg = c
  }
  private engine: SyncEngine | null = null
  private engineKey = ''
  private auth: GoogleAuth | null = null
  private _status: SyncStatus | null = null
  private get status(): SyncStatus {
    if (!this._status) this._status = this.blankStatus()
    return this._status
  }
  private set status(st: SyncStatus) {
    this._status = st
  }
  private queue: Promise<unknown> = Promise.resolve()
  private signInAbort: AbortController | null = null
  private timer: NodeJS.Timeout | null = null
  private lastQuizActivity = 0
  private quitting = false

  private blankStatus(): SyncStatus {
    return {
      mode: this.cfg.mode,
      state: 'idle',
      activity: null,
      generation: 0,
      googleAvailable: !!googleConfig(),
      email: this.cfg.email,
      folder: this.cfg.mode === 'folder' ? this.cfg.folder : null,
      folderApp: this.cfg.mode === 'folder' && this.cfg.folder ? folderSyncApp(this.cfg.folder) : null,
      driveUrl: this.cfg.mode === 'drive' && this.cfg.driveFolderId ? driveFolderUrl(this.cfg.driveFolderId) : null,
      lastSyncAt: this.cfg.lastSyncAt,
      lastNote: this.cfg.lastNote,
      auto: this.cfg.auto,
      includeMaterials: this.cfg.includeMaterials,
      keepCopies: this.cfg.keepCopies,
      materialBytes: 0,
      devices: [],
      newestOther: null,
      here: null,
      there: null,
      error: null,
      combined: null
    }
  }

  // ---------------------------------------------------------------------------
  // Status

  getStatus(): SyncStatus {
    if (ctx.db) {
      try {
        this.status.materialBytes =
          (ctx.db.prepare('SELECT COALESCE(SUM(bytes), 0) FROM materials WHERE copy_name IS NOT NULL').pluck().get() as number) ?? 0
      } catch {
        /* closed mid-swap */
      }
    }
    return this.status
  }

  private set(patch: Partial<SyncStatus>): void {
    this.status = {
      ...this.status,
      mode: this.cfg.mode,
      email: this.cfg.email,
      folder: this.cfg.mode === 'folder' ? this.cfg.folder : null,
      folderApp: this.cfg.mode === 'folder' && this.cfg.folder ? folderSyncApp(this.cfg.folder) : null,
      driveUrl: this.cfg.mode === 'drive' && this.cfg.driveFolderId ? driveFolderUrl(this.cfg.driveFolderId) : null,
      lastSyncAt: this.cfg.lastSyncAt,
      lastNote: this.cfg.lastNote,
      auto: this.cfg.auto,
      includeMaterials: this.cfg.includeMaterials,
      keepCopies: this.cfg.keepCopies,
      ...patch
    }
    const s = this.getStatus()
    for (const w of BrowserWindow.getAllWindows()) w.webContents.send(SYNC_EVENT, s)
  }

  private save(): void {
    writeConfig(this.cfg)
  }

  // ---------------------------------------------------------------------------
  // The store and engine for the current setup

  private storeFor(): RemoteStore {
    if (this.cfg.mode === 'folder' && this.cfg.folder) return new FolderStore(this.cfg.folder)
    if (this.cfg.mode === 'drive' && this.cfg.driveFolderId) {
      const g = googleConfig()
      if (!g) throw new Error('This copy of Tally cannot sign in to Google. Use a sync folder instead.')
      if (!this.auth) {
        const token = loadRefreshToken()
        if (!token) throw new AuthError('Google needs you to sign in again.')
        this.auth = new GoogleAuth(g, fetchFn, token)
      }
      return new DriveStore(g, fetchFn, this.auth, this.cfg.driveFolderId)
    }
    throw new Error('Sync is not set up.')
  }

  private eng(): SyncEngine {
    if (!ctx.db || !ctx.dataDir) throw new Error('Your data folder is not open.')
    const key = JSON.stringify([this.cfg.mode, this.cfg.folder, this.cfg.driveFolderId, this.cfg.includeMaterials, this.cfg.keepCopies, ctx.dataDir])
    if (this.engine && this.engineKey === key) return this.engine
    const dataDir = ctx.dataDir
    this.engine = new SyncEngine({
      store: this.storeFor(),
      db: () => {
        if (!ctx.db) throw new Error('Your data folder is not open.')
        return ctx.db
      },
      dataDir,
      device: { id: this.cfg.deviceId, name: computerName() },
      appVersion: app.getVersion(),
      includeMaterials: this.cfg.includeMaterials,
      keepCopies: this.cfg.keepCopies ? KEEP_COPIES : 0,
      backup: (reason) => createBackup(ctx.db as DB, dataDir, reason),
      replaceDatabase: async (staged) => {
        try {
          adopt(replaceLiveDatabase(ctx.db as DB, dataDir, staged, app.getVersion()), dataDir, false)
        } catch (e) {
          const reopened = (e as { reopened?: DB }).reopened
          if (reopened) adopt(reopened, dataDir, false)
          throw e
        }
      }
    })
    this.engineKey = key
    return this.engine
  }

  /** Run sync work one piece at a time. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn)
    this.queue = next.catch(() => undefined)
    return next
  }

  get configured(): boolean {
    return this.cfg.mode !== 'off'
  }

  private dirty(): boolean {
    return !!ctx.db && readClock(ctx.db) !== this.cfg.base.clock
  }

  // ---------------------------------------------------------------------------
  // Lifecycle

  /** Called once the data folder is open. */
  start(): void {
    if (!this.configured || !ctx.dataDir) return
    if (this.cfg.dataDir !== ctx.dataDir) {
      // A different data folder: its relation to the shared copy is unknown, so ask.
      this.cfg.dataDir = ctx.dataDir
      this.cfg.base = { rev: null, clock: -1 }
      this.save()
    }
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), 30_000)
      this.timer.unref?.()
    }
    if (this.cfg.auto) void this.sync({ pull: true, reason: 'open' })
    else void this.sync({ pull: false, reason: 'check' })
  }

  private lastCheck = 0
  private async tick(): Promise<void> {
    if (!this.configured || !this.cfg.auto || this.quitting) return
    const state = this.status.state
    if (state === 'syncing' || state === 'conflict' || state === 'join' || state === 'signin') return
    const quizActive = Date.now() - this.lastQuizActivity < SAVE_AFTER_IDLE_MS * 2
    if (this.dirty() && !quizActive) {
      await this.sync({ pull: false, reason: 'save' })
      return
    }
    if (Date.now() - this.lastCheck > CHECK_EVERY_MS || state === 'offline') {
      await this.sync({ pull: false, reason: 'check' })
    }
  }

  noteQuizActivity(): void {
    this.lastQuizActivity = Date.now()
  }

  /** After a quiz is finished or left. */
  afterQuiz(): void {
    this.lastQuizActivity = 0
    if (this.configured && this.cfg.auto) void this.sync({ pull: false, reason: 'save' })
  }

  /** The data was replaced from a backup or file here: it is this computer's newest. */
  markChanged(): void {
    if (!this.configured) return
    this.cfg.base = { ...this.cfg.base, clock: -1 }
    this.save()
  }

  dataMoved(dataDir: string): void {
    if (!this.configured) return
    this.cfg.dataDir = dataDir
    this.save()
    this.engine = null
  }

  /** Save before quitting, if there is anything to save. Resolves when it is safe to quit. */
  async beforeQuit(): Promise<void> {
    this.quitting = true
    if (this.timer) clearInterval(this.timer)
    if (!this.configured || !this.cfg.auto || !this.dirty()) return
    const st = this.status.state
    if (st === 'conflict' || st === 'join' || st === 'signin') return
    await Promise.race([this.sync({ pull: false, reason: 'save' }), new Promise((r) => setTimeout(r, QUIT_TIMEOUT_MS))])
  }

  /**
   * Before a quiz starts, take newer progress if nothing has changed here. Returns quickly
   * when offline. The caller maps its ids by uid afterwards, since a new copy may number
   * things differently.
   */
  async beforeQuiz(): Promise<void> {
    if (!this.configured || !this.cfg.auto) return
    await Promise.race([this.sync({ pull: true, reason: 'quiz' }), new Promise((r) => setTimeout(r, 6000))])
  }

  // ---------------------------------------------------------------------------
  // Syncing

  sync(opts: { pull: boolean; reason: 'open' | 'save' | 'check' | 'quiz' | 'now' }): Promise<SyncStatus> {
    return this.serial(async () => {
      if (!this.configured || !ctx.db) return this.getStatus()
      this.lastCheck = Date.now()
      this.set({
        state: 'syncing',
        activity: opts.reason === 'save' ? 'saving' : 'checking',
        error: null
      })
      try {
        const engine = this.eng()
        const a = await engine.check(this.cfg.base)
        await this.act(engine, a, opts.pull)
      } catch (e) {
        this.fail(e)
      }
      await this.refreshDevices()
      return this.getStatus()
    })
  }

  private async act(engine: SyncEngine, a: Assessment, pull: boolean): Promise<void> {
    switch (a.kind) {
      case 'same':
        this.synced(a.head)
        return
      case 'empty':
      case 'ahead': {
        this.set({ activity: 'saving' })
        const r = await engine.push(a.kind === 'ahead' ? a.head : null)
        if (!r) {
          // Another computer saved first; look again.
          const again = await engine.check(this.cfg.base)
          if (again.kind === 'diverged' || again.kind === 'join') return this.ask(again.kind === 'join' ? 'join' : 'conflict', again.head)
          return this.act(engine, again, pull)
        }
        this.cfg.base = r.base
        this.synced(r.head)
        return
      }
      case 'behind':
        if (!pull) {
          this.set({
            state: 'behind',
            activity: null,
            newestOther: { name: a.head.device.name, at: a.head.savedAt }
          })
          return
        }
        this.set({ activity: 'getting' })
        this.cfg.base = await engine.pull(a.head)
        this.synced(a.head, true)
        return
      case 'join':
      case 'diverged': {
        // Nothing here yet (and nothing was deleted here): take what is there without asking.
        if (ctx.db && isBlank(summarise(ctx.db)) && (a.kind === 'join' || !deletedAnything(ctx.db))) {
          this.set({ activity: 'getting' })
          this.cfg.base = await engine.pull(a.head)
          this.synced(a.head, true)
          return
        }
        // Nothing there (a computer that saved before it had any data): save this computer's
        // data after it, so nothing is lost and nobody is asked.
        if (isBlank(a.head.counts)) {
          this.set({ activity: 'saving' })
          const r = await engine.push(a.head)
          if (!r) return this.act(engine, await engine.check(this.cfg.base), pull)
          this.cfg.base = r.base
          this.synced(r.head)
          return
        }
        return this.ask(a.kind === 'join' ? 'join' : 'conflict', a.head)
      }
    }
  }

  private synced(head: Head, replaced = false): void {
    this.cfg.lastSyncAt = new Date().toISOString()
    if (head.device.id === this.cfg.deviceId) this.cfg.lastNote = head.note
    this.cfg.dataDir = ctx.dataDir
    this.save()
    this.set({
      state: 'synced',
      activity: null,
      here: null,
      there: null,
      newestOther: head.device.id !== this.cfg.deviceId ? { name: head.device.name, at: head.savedAt } : this.status.newestOther,
      ...(replaced ? { generation: this.status.generation + 1 } : {})
    })
  }

  private ask(state: 'join' | 'conflict', head: Head): void {
    const db = ctx.db as DB
    const since = this.cfg.lastSyncAt ?? ''
    const localUids = new Set(db.prepare("SELECT uid FROM attempts WHERE status = 'submitted'").pluck().all() as string[])
    const theirUids = new Set(head.recent.map((r) => r.uid))
    const hereQuizzes = recentAttempts(db, 50)
      .filter((r) => !theirUids.has(r.uid) && (state === 'join' || r.at > since))
      .map((r) => ({ title: r.title, at: r.at }))
    const thereQuizzes = head.recent.filter((r) => !localUids.has(r.uid)).map((r) => ({ title: r.title, at: r.at }))
    const here: SyncSide = {
      device: computerName(),
      quizzes: hereQuizzes,
      savedAt: null,
      counts: summarise(db)
    }
    const there: SyncSide = {
      device: head.device.name,
      quizzes: thereQuizzes,
      savedAt: head.savedAt,
      counts: head.counts
    }
    this.set({
      state,
      activity: null,
      here,
      there,
      newestOther: { name: head.device.name, at: head.savedAt }
    })
  }

  private fail(e: unknown): void {
    const message = e instanceof Error ? e.message : String(e)
    if (e instanceof OfflineError) this.set({ state: 'offline', activity: null, error: message })
    else if (e instanceof AuthError) {
      this.auth = null
      this.engine = null
      this.set({ state: 'signin', activity: null, error: message })
    } else if (e instanceof NewerVersionError) this.set({ state: 'error', activity: null, error: message })
    else {
      console.error('[sync]', e)
      this.set({ state: 'error', activity: null, error: message })
    }
  }

  private async refreshDevices(): Promise<void> {
    if (!this.configured || !this.engine) return
    try {
      const list = await this.engine.devices()
      const devices: SyncDevice[] = list.map((d) => ({
        name: d.name,
        lastSyncAt: d.lastSyncAt,
        isThis: d.id === this.cfg.deviceId
      }))
      const other = list.find((d) => d.id !== this.cfg.deviceId)
      this.set({
        devices,
        newestOther: this.status.newestOther ?? (other ? { name: other.name, at: other.lastSyncAt } : null)
      })
    } catch {
      /* keep the last list */
    }
  }

  /** The person's answer to "both computers have new progress" or "found your progress". */
  resolve(choice: 'combine' | 'keep-local' | 'replace'): Promise<SyncStatus> {
    return this.serial(async () => {
      try {
        const engine = this.eng()
        const head = await readHead(engine.store)
        if (!head) {
          const r = await engine.push(null)
          if (r) {
            this.cfg.base = r.base
            this.synced(r.head)
          }
          return this.getStatus()
        }
        if (choice === 'replace') {
          this.set({ state: 'syncing', activity: 'getting' })
          this.cfg.base = await engine.pull(head)
          this.synced(head, true)
        } else if (choice === 'combine') {
          this.set({ state: 'syncing', activity: 'combining' })
          const r = await engine.combine(head)
          if (!r) throw new OfflineError('Another computer saved at the same moment. Try again.')
          this.cfg.base = r.base
          this.synced(r.head, true)
          this.set({
            combined: {
              attempts: r.report.attempts + r.report.updatedAttempts,
              quizzes: r.report.quizzes,
              modules: r.report.modules
            }
          })
        } else {
          this.set({ state: 'syncing', activity: 'saving' })
          const r = await engine.push(head)
          if (!r) throw new OfflineError('Another computer saved at the same moment. Try again.')
          this.cfg.base = r.base
          this.synced(r.head)
        }
      } catch (e) {
        this.fail(e)
      }
      await this.refreshDevices()
      return this.getStatus()
    })
  }

  // ---------------------------------------------------------------------------
  // Setting up and stopping

  /** Use a folder kept in sync by another app. `picked` is the folder chosen in the dialog. */
  async setupFolder(picked: string): Promise<SyncStatus> {
    const dir =
      path.basename(picked) === SYNC_FOLDER_NAME || fs.existsSync(path.join(picked, 'state.json')) ? picked : path.join(picked, SYNC_FOLDER_NAME)
    if (ctx.dataDir) {
      const rel = path.relative(path.resolve(ctx.dataDir), path.resolve(dir))
      const relBack = path.relative(path.resolve(dir), path.resolve(ctx.dataDir))
      if (!rel || (!rel.startsWith('..') && !path.isAbsolute(rel)) || (!relBack.startsWith('..') && !path.isAbsolute(relBack))) {
        throw new UserError('Choose a folder outside your Tally data folder.')
      }
    }
    fs.mkdirSync(dir, { recursive: true })
    this.begin('folder', { folder: dir })
    return this.sync({ pull: true, reason: 'now' })
  }

  /** Sign in with Google in the browser, then use the Tally sync folder in Drive. */
  async setupDrive(): Promise<SyncStatus> {
    const g = googleConfig()
    if (!g) throw new UserError('This copy of Tally cannot sign in to Google. Use a sync folder instead.')
    this.signInAbort?.abort()
    const abort = new AbortController()
    this.signInAbort = abort
    this.set({ activity: 'signing-in' })
    try {
      const tokens = await signIn(g, fetchFn, (url) => shell.openExternal(url), abort.signal)
      const auth = new GoogleAuth(g, fetchFn, tokens.refreshToken)
      auth.seed(tokens.accessToken, tokens.expiresAt)
      const store = await DriveStore.open(g, fetchFn, auth, true)
      if (!store) throw new Error('Tally could not make its folder in your Drive.')
      saveRefreshToken(tokens.refreshToken)
      this.auth = auth
      this.begin('drive', {
        driveFolderId: store.folderId,
        email: tokens.email
      })
    } catch (e) {
      this.set({ activity: null })
      throw e instanceof OfflineError || e instanceof Error ? new UserError(e.message) : e
    } finally {
      if (this.signInAbort === abort) this.signInAbort = null
    }
    return this.sync({ pull: true, reason: 'now' })
  }

  cancelSignIn(): void {
    this.signInAbort?.abort()
    this.signInAbort = null
    this.set({ activity: null })
  }

  /** Sign in to Google again after access lapsed, keeping the same folder. */
  async signInAgain(): Promise<SyncStatus> {
    const folderId = this.cfg.driveFolderId
    await this.setupDrive()
    if (folderId && this.cfg.driveFolderId !== folderId) {
      // Signed in to a different account: treat it as a new setup.
      this.cfg.base = { rev: null, clock: -1 }
      this.save()
    }
    return this.sync({ pull: true, reason: 'now' })
  }

  private begin(mode: 'drive' | 'folder', patch: Partial<SyncConfig>): void {
    const keepDevice = this.cfg.deviceId
    const sameTarget =
      this.cfg.mode === mode &&
      ((mode === 'folder' && patch.folder === this.cfg.folder) || (mode === 'drive' && patch.driveFolderId === this.cfg.driveFolderId))
    this.cfg = {
      ...this.cfg,
      ...defaults(),
      auto: this.cfg.auto,
      includeMaterials: this.cfg.includeMaterials,
      keepCopies: this.cfg.keepCopies,
      deviceId: keepDevice,
      mode,
      folder: mode === 'folder' ? (patch.folder ?? null) : null,
      driveFolderId: mode === 'drive' ? (patch.driveFolderId ?? null) : null,
      email: mode === 'drive' ? (patch.email ?? null) : null,
      dataDir: ctx.dataDir,
      base: sameTarget ? this.cfg.base : { rev: null, clock: ctx.db ? readClock(ctx.db) : 0 },
      lastSyncAt: sameTarget ? this.cfg.lastSyncAt : null
    }
    if (mode === 'folder') {
      this.auth = null
      saveRefreshToken(null)
    }
    this.engine = null
    this.save()
    this.set({
      state: 'idle',
      activity: null,
      error: null,
      devices: [],
      newestOther: null,
      here: null,
      there: null,
      combined: null
    })
    if (!this.timer) {
      this.timer = setInterval(() => void this.tick(), 30_000)
      this.timer.unref?.()
    }
  }

  /** Stop syncing. Nothing is deleted here or in the shared folder. */
  async stop(): Promise<SyncStatus> {
    return this.serial(async () => {
      if (this.auth) await this.auth.revoke()
      saveRefreshToken(null)
      this.auth = null
      this.engine = null
      const deviceId = this.cfg.deviceId
      this.cfg = {
        ...defaults(),
        deviceId,
        auto: this.cfg.auto,
        includeMaterials: this.cfg.includeMaterials,
        keepCopies: this.cfg.keepCopies
      }
      this.save()
      this.set({ ...this.blankStatus(), generation: this.status.generation })
      return this.getStatus()
    })
  }

  setOptions(o: { auto?: boolean; includeMaterials?: boolean; keepCopies?: boolean }): SyncStatus {
    if (typeof o.auto === 'boolean') this.cfg.auto = o.auto
    if (typeof o.includeMaterials === 'boolean') this.cfg.includeMaterials = o.includeMaterials
    if (typeof o.keepCopies === 'boolean') this.cfg.keepCopies = o.keepCopies
    this.engine = null
    this.save()
    this.set({})
    if (o.includeMaterials && this.configured) {
      // Upload the files now rather than at the next save.
      this.cfg.base = { ...this.cfg.base, clock: -1 }
      this.save()
      void this.sync({ pull: false, reason: 'save' })
    }
    return this.getStatus()
  }

  acknowledgeCombined(): void {
    this.set({ combined: null })
  }

  // ---------------------------------------------------------------------------
  // Earlier copies

  async copies(): Promise<SyncCopy[]> {
    const engine = this.eng()
    const head = await readHead(engine.store)
    if (!head) return []
    const names = new Set((await engine.store.list()).map((f) => f.name))
    return head.history
      .filter((h) => names.has(h.snapshot))
      .map((h) => ({
        rev: h.rev,
        savedAt: h.savedAt,
        device: h.deviceName,
        note: h.note,
        counts: h.counts,
        current: h.rev === head.rev
      }))
  }

  restoreCopy(rev: string): Promise<SyncStatus> {
    return this.serial(async () => {
      try {
        const engine = this.eng()
        const head = await readHead(engine.store)
        const entry = head?.history.find((h) => h.rev === rev)
        if (!head || !entry) throw new UserError('That copy is no longer in the sync folder.')
        this.set({ state: 'syncing', activity: 'getting' })
        await engine.pull(head, entry.snapshot)
        // Make it the current copy so other computers get it too.
        const r = await engine.push(head)
        if (!r) throw new OfflineError('Another computer saved at the same moment. Try again.')
        this.cfg.base = r.base
        this.synced(r.head, true)
      } catch (e) {
        if (e instanceof UserError) throw e
        this.fail(e)
      }
      return this.getStatus()
    })
  }

  openTarget(): void {
    if (this.cfg.mode === 'drive' && this.cfg.driveFolderId) void shell.openExternal(driveFolderUrl(this.cfg.driveFolderId))
    else if (this.cfg.mode === 'folder' && this.cfg.folder) void shell.openPath(this.cfg.folder)
  }
}

export const sync = new SyncService()
