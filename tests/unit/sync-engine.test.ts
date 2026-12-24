import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { summarise, type DB } from '../../src/main/db/connection'
import { createBackup, createDataFolder, DATA_FOLDER_NAME, DB_FILE } from '../../src/main/storage'
import { createModule } from '../../src/main/services/modules'
import { addMaterial } from '../../src/main/services/materials'
import { getSession, saveAnswer, startAttempt, submitAttempt } from '../../src/main/services/attempts'
import { commitImport } from '../../src/main/services/quizzes'
import { allowPages, mayReadPages, writePermissions } from '../../src/main/mcp/permissions'
import { NewerVersionError, SyncEngine, pickHead, readClock, readHead, settleWithoutAsking, type Base, type Head } from '../../src/main/sync/engine'
import { replaceLiveDatabase } from '../../src/main/sync/replace'
import { FolderStore } from '../../src/main/sync/store'
import { readSample, tmpDir } from './helpers'

const SETTINGS = {
  shuffleQuestions: false,
  shuffleOptions: false,
  feedback: 'end',
  timeLimitMinutes: null,
  marking: 'strict'
} as const

class Computer {
  db: DB
  dataDir: string
  base: Base = { rev: null, clock: 0 }
  engine: SyncEngine
  constructor(
    readonly name: string,
    folder: string,
    opts: { includeMaterials?: boolean; keepCopies?: number } = {}
  ) {
    this.dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
    this.db = createDataFolder(this.dataDir, '1.0.0')
    this.engine = new SyncEngine({
      store: new FolderStore(folder),
      db: () => this.db,
      dataDir: this.dataDir,
      device: { id: name.toLowerCase().replace(/\W+/g, '-'), name },
      appVersion: '1.0.0',
      includeMaterials: opts.includeMaterials ?? false,
      keepCopies: opts.keepCopies ?? 10,
      backup: (reason) => createBackup(this.db, this.dataDir, reason),
      replaceDatabase: async (staged) => {
        this.db = replaceLiveDatabase(this.db, this.dataDir, staged, '1.0.0')
      }
    })
  }

  /** What Tally does when it syncs on its own: take newer data, save new data, report a clash. */
  async sync(): Promise<string> {
    const a = await this.engine.check(this.base)
    if (a.kind === 'same') return 'same'
    if (a.kind === 'empty' || a.kind === 'ahead') {
      const r = await this.engine.push(a.kind === 'ahead' ? a.head : null)
      if (!r) return 'raced'
      this.base = r.base
      return 'pushed'
    }
    if (a.kind === 'behind' || a.kind === 'join') {
      this.base = await this.engine.pull(a.head)
      return 'pulled'
    }
    const deleted = this.db.prepare('SELECT 1 FROM sync_tombstones LIMIT 1').get() !== undefined
    const settle = settleWithoutAsking(a.kind, summarise(this.db), deleted, a.head)
    if (settle === 'pull') {
      this.base = await this.engine.pull(a.head)
      return 'pulled'
    }
    if (settle === 'push') {
      const r = await this.engine.push(a.head)
      if (!r) return 'raced'
      this.base = r.base
      return 'pushed'
    }
    return a.kind
  }

  async combine(): Promise<void> {
    const a = await this.engine.check(this.base)
    if (a.kind !== 'diverged' && a.kind !== 'join') throw new Error(`expected a clash, got ${a.kind}`)
    const r = await this.engine.combine(a.head)
    if (!r) throw new Error('raced')
    this.base = r.base
  }

  quizId(title = 'Logic'): number {
    return this.db.prepare('SELECT id FROM quizzes WHERE title = ?').pluck().get(title) as number
  }

  take(quizId: number, at: string): void {
    const id = startAttempt(this.db, {
      quizId,
      settings: { ...SETTINGS },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    for (const q of getSession(this.db, id).questions) {
      if (q.type !== 'written')
        saveAnswer(this.db, {
          attemptId: id,
          questionId: q.id,
          selected: [q.options[0].id]
        })
    }
    submitAttempt(this.db, id, at)
  }

  attempts(): string[] {
    return (this.db.prepare("SELECT submitted_at FROM attempts WHERE status = 'submitted' ORDER BY submitted_at").pluck().all() as string[]).map(
      (s) => s.slice(0, 10)
    )
  }
}

function seed(c: Computer): void {
  const m = createModule(c.db, {
    name: 'Discrete Mathematics',
    code: null,
    colour: 'violet',
    description: null
  })
  commitImport(c.db, {
    moduleId: m.id,
    filename: 'logic.csv',
    text: readSample('example_quiz.csv'),
    title: 'Logic',
    mode: 'new',
    targetQuizId: null
  })
}

/**
 * A sync app that is slow to pass on a file both computers wrote (as Google Drive for desktop
 * can be): every other file reaches the other computer, but each keeps its own state.json.
 */
function passOnFiles(a: string, b: string): void {
  for (const [from, to] of [[a, b], [b, a]]) {
    for (const name of fs.readdirSync(from)) {
      if (name === 'state.json' || fs.existsSync(path.join(to, name))) continue
      fs.copyFileSync(path.join(from, name), path.join(to, name))
    }
  }
  // A computer's own state file goes to the other whenever it changes.
  for (const name of new Set([...fs.readdirSync(a), ...fs.readdirSync(b)].filter((n) => /^state-.+\.json$/.test(n)))) {
    const [pa, pb] = [path.join(a, name), path.join(b, name)]
    const ta = fs.existsSync(pa) ? fs.statSync(pa).mtimeMs : -1
    const tb = fs.existsSync(pb) ? fs.statSync(pb).mtimeMs : -1
    if (ta > tb) fs.copyFileSync(pa, pb)
    else if (tb > ta) fs.copyFileSync(pb, pa)
  }
}

describe('sync when both computers saved before the folder caught up', () => {
  it('finds the other computer’s save even when the shared state file never arrives, and fills the empty one', async () => {
    const desktopView = tmpDir()
    const laptopView = tmpDir()
    const desktop = new Computer('Desktop', desktopView)
    const laptop = new Computer('MacBook', laptopView)
    seed(desktop)
    expect(await desktop.sync()).toBe('pushed')
    // The laptop sees nothing yet and saves its own, empty copy.
    expect(await laptop.sync()).toBe('pushed')
    passOnFiles(desktopView, laptopView)

    // Each still has its own state.json, but the per-computer state files show the clash. The
    // desktop's save has data, so it stays current there, and the empty laptop fills in.
    expect((await desktop.engine.check(desktop.base)).kind).toBe('same')
    const laptopCheck = await laptop.engine.check(laptop.base)
    expect(laptopCheck.kind).toBe('diverged')
    if (laptopCheck.kind !== 'diverged') return
    expect(laptopCheck.head.device.id).toBe('desktop')
    expect(await laptop.sync()).toBe('pulled')
    expect(summarise(laptop.db).quizzes).toBe(1)
    expect(await desktop.sync()).toBe('same')
    expect(await laptop.sync()).toBe('same')

    // From now on, progress on either one reaches the other.
    laptop.take(laptop.quizId(), '2026-12-18T10:00:00.000Z')
    expect(await laptop.sync()).toBe('pushed')
    passOnFiles(desktopView, laptopView)
    expect(await desktop.sync()).toBe('pulled')
    expect(desktop.attempts()).toEqual(['2026-12-18'])
  })

  it('fills the empty computer after both update from a version that wrote only state.json', async () => {
    const desktopView = tmpDir()
    const laptopView = tmpDir()
    const desktop = new Computer('Desktop', desktopView)
    const laptop = new Computer('MacBook', laptopView)
    seed(desktop)
    expect(await desktop.sync()).toBe('pushed')
    expect(await laptop.sync()).toBe('pushed')
    // Tally 1.7.0 wrote only state.json, which each computer kept as its own.
    for (const dir of [desktopView, laptopView]) for (const n of fs.readdirSync(dir)) if (/^state-.+\.json$/.test(n)) fs.rmSync(path.join(dir, n))
    passOnFiles(desktopView, laptopView)

    // The desktop updates first: it finds only its own save, so nothing changes.
    expect(await desktop.sync()).toBe('same')
    passOnFiles(desktopView, laptopView)
    // Then the laptop: its own empty save is newer, but it must not hide the desktop's data.
    expect(await laptop.sync()).toBe('pulled')
    expect(summarise(laptop.db).quizzes).toBe(1)
    passOnFiles(desktopView, laptopView)
    expect(await desktop.sync()).toBe('same')
    expect(await laptop.sync()).toBe('same')

    laptop.take(laptop.quizId(), '2026-12-18T10:00:00.000Z')
    expect(await laptop.sync()).toBe('pushed')
    passOnFiles(desktopView, laptopView)
    expect(await desktop.sync()).toBe('pulled')
    expect(desktop.attempts()).toEqual(['2026-12-18'])
  })

  it('takes the newest save that nothing follows on from', () => {
    const h = (rev: string, savedAt: string, lineage: string[]): Head => ({ rev, savedAt, lineage: [...lineage, rev] }) as unknown as Head
    const a = h('a', '2026-01-01T00:00:00Z', [])
    const b = h('b', '2026-01-02T00:00:00Z', ['a'])
    // c follows on from b but its computer's clock is behind: still the current one.
    const c = h('c', '2026-01-01T12:00:00Z', ['a', 'b'])
    expect(pickHead([a, b, c])?.rev).toBe('c')
    const d = h('d', '2026-01-03T00:00:00Z', ['a'])
    expect(pickHead([a, b, c, d])?.rev).toBe('d')
    // An empty save never hides one with data, even a newer one.
    const full = { modules: 3, quizzes: 13, attempts: 11 }
    const empty = { modules: 0, quizzes: 0, attempts: 0 }
    const e = { ...h('e', '2026-01-04T00:00:00Z', []), counts: empty } as Head
    expect(pickHead([{ ...d, counts: full } as Head, e])?.rev).toBe('d')
    expect(pickHead([{ ...d, counts: empty } as Head, e])?.rev).toBe('e')
    expect(pickHead([])).toBeNull()
  })

  it('reads a state saved by an older version and gives this computer its own state file', async () => {
    const folder = tmpDir()
    const desktop = new Computer('Desktop', folder)
    seed(desktop)
    await desktop.sync()
    fs.rmSync(path.join(folder, 'state-desktop.json'))
    expect((await readHead(desktop.engine.store))?.device.id).toBe('desktop')
    expect(await desktop.sync()).toBe('same')
    expect(fs.existsSync(path.join(folder, 'state-desktop.json'))).toBe(true)
  })
})

describe('sync between two computers through a shared folder', () => {
  it('brings progress across, keeps each computer’s settings, and combines when both changed', async () => {
    const folder = tmpDir()
    const home = new Computer('Home desktop', folder)
    const laptop = new Computer('Library laptop', folder)
    seed(home)
    home.db.prepare("INSERT INTO settings (key, value) VALUES ('theme', 'dark')").run()
    laptop.db.prepare("INSERT INTO settings (key, value) VALUES ('theme', 'light')").run()

    expect(await home.sync()).toBe('pushed')
    expect(await home.sync()).toBe('same')

    // The laptop joins and takes the home computer's data.
    expect((await laptop.engine.check(laptop.base)).kind).toBe('join')
    expect(await laptop.sync()).toBe('pulled')
    expect(summarise(laptop.db).quizzes).toBe(1)
    expect(laptop.db.prepare("SELECT value FROM settings WHERE key = 'theme'").pluck().get()).toBe('light')
    expect(await laptop.sync()).toBe('same')

    // A quiz on the laptop reaches home.
    laptop.take(laptop.quizId(), '2026-11-02T10:00:00.000Z')
    expect(await laptop.sync()).toBe('pushed')
    expect(await home.sync()).toBe('pulled')
    expect(home.attempts()).toEqual(['2026-11-02'])
    expect(home.db.prepare("SELECT value FROM settings WHERE key = 'theme'").pluck().get()).toBe('dark')

    // Both study before syncing: the second to sync is told, and combines.
    home.take(home.quizId(), '2026-11-04T10:00:00.000Z')
    laptop.take(laptop.quizId(), '2026-11-03T10:00:00.000Z')
    expect(await home.sync()).toBe('pushed')
    expect(await laptop.sync()).toBe('diverged')
    await laptop.combine()
    expect(laptop.attempts()).toEqual(['2026-11-02', '2026-11-03', '2026-11-04'])
    expect(await home.sync()).toBe('pulled')
    expect(home.attempts()).toEqual(['2026-11-02', '2026-11-03', '2026-11-04'])
    expect(home.db.prepare('SELECT attempt_number FROM attempts ORDER BY submitted_at').pluck().all()).toEqual([1, 2, 3])

    // Each sync left a backup of what was replaced.
    expect(fs.readdirSync(path.join(home.dataDir, 'backups')).some((f) => f.includes('pre-sync'))).toBe(true)
    const devices = await home.engine.devices()
    expect(devices.map((d) => d.name).sort()).toEqual(['Home desktop', 'Library laptop'])
    const head = await readHead(home.engine.store)
    // The copy saved after combining brought nothing newer than the home computer's last quiz.
    expect(head?.note).toBeNull()
    expect(head?.history.filter((h) => h.note === 'after you finished “Logic”').map((h) => h.deviceName)).toEqual(['Home desktop', 'Library laptop'])
  })

  it('does not overwrite a copy another computer saved while this one was uploading', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder)
    const laptop = new Computer('Laptop', folder)
    seed(home)
    await home.sync()
    await laptop.sync()
    const stale = await readHead(laptop.engine.store)
    home.take(home.quizId(), '2026-11-02T10:00:00.000Z')
    await home.sync()
    laptop.take(laptop.quizId(), '2026-11-03T10:00:00.000Z')
    expect(await laptop.engine.push(stale)).toBeNull()
    expect((await laptop.engine.check(laptop.base)).kind).toBe('diverged')
  })

  it('keeps the requested number of earlier copies', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder, { keepCopies: 2 })
    seed(home)
    for (let i = 0; i < 5; i++) {
      home.take(home.quizId(), `2026-11-0${i + 1}T10:00:00.000Z`)
      // Make earlier snapshots look old enough to remove.
      for (const f of fs.readdirSync(folder)) fs.utimesSync(path.join(folder, f), new Date(0), new Date(0))
      await home.sync()
    }
    const snapshots = fs.readdirSync(folder).filter((f) => f.startsWith('snapshot-'))
    expect(snapshots).toHaveLength(3)
    const head = (await readHead(home.engine.store))!
    expect(snapshots).toContain(head.snapshot)
  })

  it('copies study files when asked, and checks them on arrival', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder, { includeMaterials: true })
    const laptop = new Computer('Laptop', folder)
    const m = createModule(home.db, {
      name: 'Biology',
      code: null,
      colour: 'teal',
      description: null
    })
    await addMaterial(home.db, home.dataDir, m.id, 'week1.txt', new TextEncoder().encode('Cells have membranes.'))
    await home.sync()
    expect(fs.readdirSync(folder).filter((f) => f.startsWith('material-'))).toHaveLength(1)
    await laptop.sync()
    expect(fs.readFileSync(path.join(laptop.dataDir, 'materials', 'Biology', 'week1.txt'), 'utf8')).toBe('Cells have membranes.')
  })

  it('refuses a copy from a newer version of Tally and leaves this computer as it was', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder)
    const laptop = new Computer('Laptop', folder)
    seed(home)
    await home.sync()
    const head = (await readHead(home.engine.store))!
    // Pretend the snapshot came from a future schema.
    const raw = zlib.gunzipSync(fs.readFileSync(path.join(folder, head.snapshot)))
    const tmp = path.join(tmpDir(), DB_FILE)
    fs.writeFileSync(tmp, raw)
    const Database = (await import('better-sqlite3')).default
    const f = new Database(tmp)
    f.pragma('user_version = 99')
    f.close()
    fs.writeFileSync(path.join(folder, head.snapshot), zlib.gzipSync(fs.readFileSync(tmp)))
    await expect(laptop.sync()).rejects.toBeInstanceOf(NewerVersionError)
    expect(summarise(laptop.db).quizzes).toBe(0)
    expect(fs.readdirSync(laptop.dataDir).filter((f) => f.startsWith('incoming-'))).toEqual([])
  })

  it('counts any change as something to sync, but not settings', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder)
    seed(home)
    await home.sync()
    const before = readClock(home.db)
    home.db.prepare("INSERT INTO settings (key, value) VALUES ('theme', 'dark')").run()
    expect(readClock(home.db)).toBe(before)
    expect(await home.sync()).toBe('same')
    home.db.prepare('UPDATE modules SET description = ?').run('Logic and sets')
    expect(await home.sync()).toBe('pushed')
  })
})

describe('settings that point at records', () => {
  it('a page opened to Claude for a quiz stays that page when the synced copy numbers materials differently', async () => {
    const folder = tmpDir()
    const home = new Computer('Home', folder)
    const laptop = new Computer('Laptop', folder)
    const add = async (c: Computer, name: string): Promise<void> => {
      await addMaterial(c.db, null, c.db.prepare('SELECT id FROM modules').pluck().get() as number, name, Buffer.from(`The text of ${name}, long enough to read.`))
    }
    const id = (name: string): number => laptop.db.prepare('SELECT id FROM materials WHERE filename = ?').pluck().get(name) as number
    seed(home)
    await home.sync()
    await laptop.sync()
    await add(laptop, 'asked.txt')
    await add(home, 'private.txt')
    writePermissions(laptop.db, { materials: false })
    allowPages(laptop.db, id('asked.txt'), [1])
    await laptop.sync()
    await home.combine()
    expect(await laptop.sync()).toBe('pulled')
    expect(mayReadPages(laptop.db, id('private.txt'), [1])).toBe(false)
    expect(mayReadPages(laptop.db, id('asked.txt'), [1])).toBe(true)
  })
})
