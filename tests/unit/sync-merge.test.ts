import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase, type DB } from '../../src/main/db/connection'
import { mergeInto } from '../../src/main/sync/merge'
import { createModule, deleteModule } from '../../src/main/services/modules'
import { saveAnswer, saveMatch, startAttempt, submitAttempt, getSession, abandonAttempt, tick } from '../../src/main/services/attempts'
import { createDraft, approveDraft } from '../../src/main/services/drafts'
import { deleteQuiz } from '../../src/main/services/quizzes'
import { startSet, historyByKey } from '../../src/main/services/study'
import { history } from '../../src/main/services/analytics'
import { freshDb, seedQuiz, tmpDir } from './helpers'

const SETTINGS = {
  shuffleQuestions: false,
  shuffleOptions: false,
  feedback: 'end',
  timeLimitMinutes: null,
  marking: 'strict'
} as const

/** Take a quiz, choosing option A for every choice question, and finish it at `at`. */
function takeQuiz(db: DB, quizId: number, at: string): number {
  const id = startAttempt(db, {
    quizId,
    settings: { ...SETTINGS },
    practiceFromAttemptId: null,
    replaceInProgress: true
  })
  for (const q of getSession(db, id).questions) {
    if (q.type !== 'written')
      saveAnswer(db, {
        attemptId: id,
        questionId: q.id,
        selected: [q.options[0].id]
      })
  }
  submitAttempt(db, id, at)
  return id
}

/** A second computer that picked up this computer's data. */
async function cloneOf(db: DB): Promise<DB> {
  const file = path.join(tmpDir(), 'userdata.sqlite')
  await db.backup(file)
  return openDatabase(file)
}

const count = (db: DB, sql: string, ...args: unknown[]): number =>
  db
    .prepare(sql)
    .pluck()
    .get(...(args as never[])) as number

describe('combining two computers', () => {
  it('keeps matching answers, blanks included, when the options are numbered differently', async () => {
    const { db: home } = freshDb()
    const laptop = await cloneOf(home)
    seedQuiz(home) // takes the option ids the laptop's quiz has
    const { quizId } = seedQuiz(laptop, 'question,option_a,option_b,type,correct,items\nMatch,p,q,match,1:A;2:B;3:B,x;y;z', 'Pairs')
    const id = startAttempt(laptop, { quizId, settings: { ...SETTINGS }, practiceFromAttemptId: null, replaceInProgress: false })
    const q = getSession(laptop, id).questions[0]
    saveMatch(laptop, { attemptId: id, questionId: q.id, answer: [q.options[1].id, null, q.options[0].id] })

    mergeInto(home, laptop)
    const merged = home.prepare('SELECT id FROM attempts').pluck().get() as number
    const there = getSession(home, merged).questions[0]
    expect(there.matchAnswer).toEqual([there.options[1].id, null, there.options[0].id])
  })

  it('keeps every attempt from both, numbers them by when they finished, and is safe to repeat', async () => {
    const { db: home } = freshDb()
    const { quizId } = seedQuiz(home)
    takeQuiz(home, quizId, '2026-11-01T10:00:00.000Z')
    const laptop = await cloneOf(home)
    const laptopQuiz = laptop.prepare('SELECT id FROM quizzes').pluck().get() as number

    takeQuiz(home, quizId, '2026-11-03T10:00:00.000Z')
    takeQuiz(laptop, laptopQuiz, '2026-11-02T10:00:00.000Z')
    createModule(laptop, {
      name: 'Statistics',
      code: null,
      colour: 'teal',
      description: null
    })

    const report = mergeInto(home, laptop)
    expect(report.attempts).toBe(1)
    expect(report.modules).toBe(1)
    const rows = home.prepare('SELECT attempt_number, submitted_at FROM attempts WHERE quiz_id = ? ORDER BY attempt_number').all(quizId) as {
      attempt_number: number
      submitted_at: string
    }[]
    expect(rows.map((r) => r.submitted_at.slice(0, 10))).toEqual(['2026-11-01', '2026-11-02', '2026-11-03'])
    expect(rows.map((r) => r.attempt_number)).toEqual([1, 2, 3])

    // The merged attempt keeps its answers, pointing at this computer's questions and options.
    const merged = home.prepare("SELECT id FROM attempts WHERE submitted_at LIKE '2026-11-02%'").pluck().get() as number
    const bad = count(
      home,
      `SELECT COUNT(*) FROM responses r JOIN questions q ON q.id = r.question_id JOIN attempts a ON a.id = r.attempt_id
       WHERE r.attempt_id = ? AND q.quiz_version_id <> a.quiz_version_id`,
      merged
    )
    expect(bad).toBe(0)
    const selected = home
      .prepare("SELECT selected_option_ids_json FROM responses WHERE attempt_id = ? AND selected_option_ids_json <> '[]'")
      .pluck()
      .all(merged) as string[]
    expect(selected.length).toBeGreaterThan(0)
    for (const s of selected) {
      for (const optionId of JSON.parse(s) as number[]) {
        expect(
          count(
            home,
            'SELECT COUNT(*) FROM options o JOIN questions q ON q.id = o.question_id JOIN responses r ON r.question_id = q.id WHERE o.id = ? AND r.attempt_id = ?',
            optionId,
            merged
          )
        ).toBe(1)
      }
    }
    const original = home.prepare("SELECT percentage FROM attempts WHERE submitted_at LIKE '2026-11-02%'").pluck().get()
    expect(original).toBe(laptop.prepare("SELECT percentage FROM attempts WHERE submitted_at LIKE '2026-11-02%'").pluck().get())

    // Combining again changes nothing.
    const again = mergeInto(home, laptop)
    expect(again).toEqual({
      modules: 0,
      quizzes: 0,
      versions: 0,
      attempts: 0,
      updatedAttempts: 0,
      materials: 0,
      drafts: 0,
      deleted: 0
    })
    expect(count(home, 'SELECT COUNT(*) FROM attempts')).toBe(3)
    expect(count(home, 'SELECT COUNT(*) FROM modules')).toBe(2)
  })

  it('never brings back something deleted on either computer', async () => {
    const { db: home } = freshDb()
    const a = seedQuiz(home, undefined, 'Logic')
    const b = seedQuiz(home, undefined, 'Sets')
    const laptop = await cloneOf(home)

    // Deleted here, still on the laptop.
    deleteQuiz(home, a.quizId)
    // Deleted on the laptop, still here.
    const laptopModuleB = laptop.prepare('SELECT module_id FROM quizzes WHERE title = ?').pluck().get('Sets') as number
    const name = laptop.prepare('SELECT name FROM modules WHERE id = ?').pluck().get(laptopModuleB) as string
    deleteModule(laptop, laptopModuleB, name)

    const report = mergeInto(home, laptop)
    expect(report.quizzes).toBe(0)
    expect(report.deleted).toBeGreaterThan(0)
    expect(home.prepare('SELECT title FROM quizzes').pluck().all()).toEqual([])
    expect(count(home, 'SELECT COUNT(*) FROM modules WHERE id = ?', b.moduleId)).toBe(0)
    expect(count(home, 'SELECT COUNT(*) FROM modules')).toBe(1)
  })

  it('treats modules with the same name as one module', async () => {
    const { db: home } = freshDb()
    const { db: laptop } = freshDb()
    createModule(home, {
      name: 'Statistics',
      code: null,
      colour: 'teal',
      description: null
    })
    createModule(laptop, {
      name: 'statistics',
      code: 'ST101',
      colour: 'violet',
      description: null
    })
    const report = mergeInto(home, laptop)
    expect(report.modules).toBe(0)
    expect(home.prepare('SELECT name FROM modules').pluck().all()).toEqual(['Statistics'])
  })

  it('a quiz finished on the other computer replaces the unfinished copy here', async () => {
    const { db: home } = freshDb()
    const { quizId } = seedQuiz(home)
    const id = startAttempt(home, {
      quizId,
      settings: { ...SETTINGS },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    tick(home, {
      attemptId: id,
      questionId: getSession(home, id).questions[0].id,
      seconds: 5,
      position: 0
    })
    const laptop = await cloneOf(home)
    const lid = laptop.prepare('SELECT id FROM attempts').pluck().get() as number
    for (const q of getSession(laptop, lid).questions) {
      if (q.type !== 'written')
        saveAnswer(laptop, {
          attemptId: lid,
          questionId: q.id,
          selected: [q.options[0].id]
        })
    }
    submitAttempt(laptop, lid, '2026-11-05T09:00:00.000Z')

    const report = mergeInto(home, laptop)
    expect(report.updatedAttempts).toBe(1)
    const a = home.prepare('SELECT status, attempt_number, percentage FROM attempts WHERE id = ?').get(id) as {
      status: string
      attempt_number: number
      percentage: number
    }
    expect(a.status).toBe('submitted')
    expect(a.attempt_number).toBe(1)
    expect(a.percentage).toBe(laptop.prepare('SELECT percentage FROM attempts').pluck().get())

    // The other way round, the finished copy stays.
    const back = mergeInto(laptop, home)
    expect(back.updatedAttempts).toBe(0)
  })

  it('an attempt abandoned here is not revived by an older unfinished copy', async () => {
    const { db: home } = freshDb()
    const { quizId } = seedQuiz(home)
    const id = startAttempt(home, {
      quizId,
      settings: { ...SETTINGS },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    const laptop = await cloneOf(home)
    abandonAttempt(home, id)
    mergeInto(home, laptop)
    expect(home.prepare('SELECT status FROM attempts WHERE id = ?').pluck().get(id)).toBe('abandoned')
  })

  it('brings drafts across, and an approved draft does not come back', async () => {
    const { db: home } = freshDb()
    const m = createModule(home, {
      name: 'Biology',
      code: null,
      colour: 'teal',
      description: null
    })
    const csv = 'question,option_a,option_b,option_c,option_d,option_e,type,correct\nWhat is ATP?,Energy,Sugar,Fat,Salt,Water,single,A'
    const draft = createDraft(home, {
      moduleId: m.id,
      title: 'ATP',
      csv,
      source: 'Claude',
      materialIds: [],
      note: null
    })
    const laptop = await cloneOf(home)
    approveDraft(home, draft.id, 'ATP')
    createDraft(laptop, {
      moduleId: laptop.prepare('SELECT id FROM modules').pluck().get() as number,
      title: 'Cells',
      csv,
      source: 'Claude',
      materialIds: [],
      note: null
    })

    const report = mergeInto(home, laptop)
    expect(report.drafts).toBe(1)
    expect(home.prepare('SELECT title FROM quiz_drafts').pluck().all()).toEqual(['Cells'])
  })

  it('practice sets made on both computers end up in one place for the module', async () => {
    const { db: home } = freshDb()
    const { moduleId } = seedQuiz(home)
    const laptop = await cloneOf(home)
    const set = (db: DB, at: string): number => {
      const mod = db.prepare('SELECT id FROM modules').pluck().get() as number
      const id = startSet(db, { moduleId: mod, quizId: null, kind: 'bank', count: 3, topics: [], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: true })
      for (const q of getSession(db, id).questions) saveAnswer(db, { attemptId: id, questionId: q.id, selected: [q.options[0].id] })
      submitAttempt(db, id, at)
      return id
    }
    // Each computer makes its own holder for practice sets, not knowing about the other's.
    set(home, '2026-11-01T10:00:00.000Z')
    set(laptop, '2026-11-02T10:00:00.000Z')
    const banks = (db: DB): number => count(db, `SELECT COUNT(*) FROM quizzes WHERE kind = 'bank'`)
    expect([banks(home), banks(laptop)]).toEqual([1, 1])

    const report = mergeInto(home, laptop)
    expect(report.quizzes).toBe(0)
    expect(report.versions).toBe(0)
    expect(report.attempts).toBe(1)
    expect(banks(home)).toBe(1)
    expect(count(home, `SELECT COUNT(DISTINCT quiz_id) FROM attempts`)).toBe(1)
    expect(count(home, `SELECT COUNT(*) FROM quiz_versions v JOIN quizzes q ON q.id = v.quiz_id WHERE q.kind = 'bank'`)).toBe(1)
    const rows = history(home, { moduleId, quizId: null, from: null, to: null, minScore: null, maxScore: null, includePractice: true })
    expect(rows.map((r) => r.quizKind)).toEqual(['bank', 'bank'])
    // Each answer counts in the questions' history, from both computers.
    expect([...historyByKey(home, moduleId).values()].reduce((n, h) => n + h.length, 0)).toBe(6)
    // Safe to repeat, and the same the other way round.
    expect(mergeInto(home, laptop).attempts).toBe(0)
    expect(banks(home)).toBe(1)
    mergeInto(laptop, home)
    expect(banks(laptop)).toBe(1)
    expect(count(laptop, `SELECT COUNT(*) FROM attempts`)).toBe(2)
  })

  it('modules made separately with the same name share one practice-set holder', async () => {
    const { db: home } = freshDb()
    const { db: laptop } = freshDb()
    const csv = 'id,question,option_a,option_b,type,correct\nq1,Is 2 prime?,Yes,No,single,A\n'
    for (const db of [home, laptop]) {
      const m = createModule(db, { name: 'Maths', code: null, colour: 'teal', description: null })
      const { commitImport } = await import('../../src/main/services/quizzes')
      commitImport(db, { moduleId: m.id, filename: 'm.csv', text: csv, title: 'Primes', mode: 'new', targetQuizId: null })
      const id = startSet(db, { moduleId: m.id, quizId: null, kind: 'bank', count: 1, topics: [], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: true })
      submitAttempt(db, id)
    }
    mergeInto(home, laptop)
    expect(count(home, `SELECT COUNT(*) FROM quizzes WHERE kind = 'bank'`)).toBe(1)
    expect(count(home, `SELECT COUNT(*) FROM attempts`)).toBe(2)
  })
})
