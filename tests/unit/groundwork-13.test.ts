import path from 'node:path'
import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../../src/main/db/schema'
import { isDate, readModuleSettings, setModuleSettings } from '../../src/main/services/quizSettings'
import { setExam } from '../../src/main/services/exams'
import { mergeInto } from '../../src/main/sync/merge'
import { openDatabase, type DB } from '../../src/main/db/connection'
import { freshDb, seedQuiz } from './helpers'

const at = '2026-12-01T10:00:00.000Z'

function material(db: DB, moduleId: number): number {
  return Number(
    db
      .prepare(
        `INSERT INTO materials (module_id, label, filename, kind, content_sha256, bytes, chars, text, added_at)
         VALUES (?, 'Lecture 1', 'l1.pdf', 'pdf', 'sha', 1, 1, 'x', ?)`
      )
      .run(moduleId, at).lastInsertRowid
  )
}

function mark(db: DB, materialId: number, uid: string, note: string, updated = at): void {
  db.prepare(
    `INSERT INTO doc_marks (uid, material_id, page, quote, colour, note, created_at, updated_at) VALUES (?, ?, 1, 'q', 'yellow', ?, ?, ?)`
  ).run(uid, materialId, note, at, updated)
}

const notes = (db: DB): string[] => db.prepare('SELECT note FROM doc_marks ORDER BY uid').pluck().all() as string[]

describe('migration 13', () => {
  it('upgrades a version 12 database and keeps its answers', () => {
    const db = new Database(':memory:')
    for (const m of MIGRATIONS.slice(0, 12)) m(db)
    db.exec(`
      INSERT INTO modules (id, name, colour, created_at) VALUES (1, 'M', 'cobalt', '${at}');
      INSERT INTO quizzes (id, module_id, title, created_at) VALUES (1, 1, 'Q', '${at}');
      INSERT INTO quiz_versions (id, quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at) VALUES (1, 1, 1, 's', '', 1, 1, '${at}');
      INSERT INTO questions (id, quiz_version_id, position, prompt, type, marks) VALUES (1, 1, 1, 'P', 'short', 1);`)
    MIGRATIONS[12](db)
    expect(db.prepare('SELECT prompt, hint FROM questions').get()).toEqual({ prompt: 'P', hint: null })
    expect((db.prepare('PRAGMA table_info(responses)').all() as { name: string }[]).map((c) => c.name)).toEqual(expect.arrayContaining(['unsure', 'hint_used']))
  })
})

describe('highlights when combining two computers', () => {
  it('adds new ones, keeps the newer edit and honours deletions', () => {
    const a = freshDb()
    const { moduleId } = seedQuiz(a.db)
    const m = material(a.db, moduleId)
    mark(a.db, m, 'gone', 'delete me')
    mark(a.db, m, 'mine-newer', 'mine', '2026-12-03T00:00:00.000Z')
    mark(a.db, m, 'theirs-newer', 'old')
    const b = freshDb()
    mergeInto(b.db, a.db)
    expect(notes(b.db)).toEqual(['delete me', 'mine', 'old'])

    const bm = b.db.prepare('SELECT id FROM materials').pluck().get() as number
    b.db.prepare(`DELETE FROM doc_marks WHERE uid = 'gone'`).run()
    b.db.prepare(`UPDATE doc_marks SET note = 'theirs', updated_at = '2026-12-02T00:00:00.000Z' WHERE uid IN ('mine-newer', 'theirs-newer')`).run()
    mark(b.db, bm, 'new', 'new')
    mergeInto(a.db, b.db)
    expect(notes(a.db)).toEqual(['mine', 'new', 'theirs'])
  })
})

describe('exam dates when combining two computers', () => {
  it('the latest change wins, a removal included', () => {
    const a = freshDb()
    const { moduleId } = seedQuiz(a.db)
    setExam(a.db, moduleId, '2027-01-15', new Date('2026-12-01T10:00:00Z'))
    const b = freshDb()
    mergeInto(b.db, a.db)
    const other = b.db.prepare('SELECT id FROM modules').pluck().get() as number
    expect(readModuleSettings(b.db, other).examDate).toBe('2027-01-15')

    setExam(b.db, other, '2027-01-20', new Date('2026-12-02T10:00:00Z'))
    mergeInto(a.db, b.db)
    expect(readModuleSettings(a.db, moduleId).examDate).toBe('2027-01-20')

    setExam(a.db, moduleId, null, new Date('2026-12-03T10:00:00Z'))
    mergeInto(a.db, b.db)
    expect(readModuleSettings(a.db, moduleId).examDate).toBeNull()
    mergeInto(b.db, a.db)
    expect(readModuleSettings(b.db, other).examDate).toBeNull()
  })
})

describe('changes made on a computer whose clock is behind', () => {
  it('an exam date changed after the last one still counts as later', () => {
    const a = freshDb()
    const { moduleId } = seedQuiz(a.db)
    setExam(a.db, moduleId, '2027-01-15', new Date('2026-12-01T10:05:00Z'))
    const b = freshDb()
    mergeInto(b.db, a.db)
    const other = b.db.prepare('SELECT id FROM modules').pluck().get() as number
    setExam(b.db, other, '2027-01-20', new Date('2026-12-01T10:00:00Z'))
    mergeInto(a.db, b.db)
    expect(readModuleSettings(a.db, moduleId).examDate).toBe('2027-01-20')
  })
})

describe('a question answered on one computer and noted on the other before the answer came', () => {
  it('keeps the answer and the newer note, whichever way they are combined', () => {
    const answers = (db: DB): unknown[] => db.prepare('SELECT note, answer FROM doc_marks').all()
    for (const order of ['asker first', 'other first']) {
      const a = freshDb()
      const m = material(a.db, seedQuiz(a.db).moduleId)
      mark(a.db, m, 'asked', '')
      a.db.prepare(`UPDATE doc_marks SET question = 'Why?'`).run()
      // Taking a whole synced copy brings the waiting question along.
      const file = path.join(a.dir, 'copy.sqlite')
      a.db.exec(`VACUUM INTO '${file}'`)
      const b = openDatabase(file)
      a.db.prepare(`UPDATE doc_marks SET answer = 'Because.', updated_at = '2026-12-02T00:00:00.000Z'`).run()
      b.prepare(`UPDATE doc_marks SET note = 'mine', updated_at = '2026-12-03T00:00:00.000Z'`).run()
      const [one, two] = order === 'asker first' ? [a.db, b] : [b, a.db]
      mergeInto(one, two)
      mergeInto(two, one)
      expect(answers(one), order).toEqual([{ note: 'mine', answer: 'Because.' }])
      expect(answers(two), order).toEqual([{ note: 'mine', answer: 'Because.' }])
    }
  })
})

describe('exam dates in module settings', () => {
  it('stay when only the topics are saved', () => {
    const { db } = freshDb()
    const { moduleId } = seedQuiz(db)
    setModuleSettings(db, moduleId, { topics: [], examDate: '2027-01-15' })
    setModuleSettings(db, moduleId, { topics: ['Sets'] })
    expect(readModuleSettings(db, moduleId)).toEqual({ topics: ['Sets'], examDate: '2027-01-15' })
  })

  it('must be real dates', () => {
    expect(['2027-01-15', '2028-02-29'].every(isDate)).toBe(true)
    expect(['2027-02-30', '2027-1-5', '', null, 20270115].some(isDate)).toBe(false)
  })
})
