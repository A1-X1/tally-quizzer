import fs from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import * as attempts from '../../src/main/services/attempts'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { readQuizSettings, setModuleSettings, setQuizSettings } from '../../src/main/services/quizSettings'
import { bankQuiz, candidates, historyByKey, startSet, studyOverview } from '../../src/main/services/study'
import { answerRows, formatAnswers } from '../../src/main/services/exportData'
import { listQuizzes } from '../../src/main/services/modules'
import { BOX_DAYS, dueForReview, isMistake, sampleBank, scheduleFor, topicWeight, type BankQuestion } from '../../src/shared/study'
import { prefixImagePaths } from '../../src/shared/assets'
import type { DB } from '../../src/main/db/connection'
import type { QuestionHistoryEntry, StartSetRequest } from '../../src/shared/types'
import { parseCsv } from '../../src/main/csv/parse'
import { freshDb } from './helpers'

const seeded = (seed: number): (() => number) => {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
}

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const DAY = 86_400_000
const t0 = Date.parse('2026-01-01T09:00:00Z')
const at = (days: number): string => new Date(t0 + days * DAY).toISOString()
const entry = (days: number, awarded: number, marks = 1): QuestionHistoryEntry => ({ attemptId: 1, at: at(days), awarded, marks, isCorrect: awarded >= marks })

describe('spaced repetition', () => {
  it('moves a question up a box when right, down one when partly right, to the start when wrong', () => {
    expect(scheduleFor([], new Date(t0))).toBeNull()
    expect(scheduleFor([entry(0, 1)], new Date(t0))).toMatchObject({ box: 1, dueAt: at(1) })
    expect(scheduleFor([entry(0, 1), entry(1, 1)], new Date(t0))).toMatchObject({ box: 2, dueAt: at(1 + 3) })
    expect(scheduleFor([entry(0, 1), entry(1, 1), entry(4, 0.5)], new Date(t0))).toMatchObject({ box: 1, dueAt: at(4 + 1) })
    expect(scheduleFor([entry(0, 1), entry(1, 1), entry(4, 0)], new Date(t0))).toMatchObject({ box: 0, dueAt: at(4) })
    const many = Array.from({ length: 12 }, (_, i) => entry(i, 1))
    expect(scheduleFor(many, new Date(t0))!.box).toBe(BOX_DAYS.length - 1)
  })

  it('orders the questions due: most overdue first, then the shakier box, then by id', () => {
    const now = new Date(t0 + 10 * DAY)
    const items = [
      { key: 'never', schedule: scheduleFor([], now) },
      { key: 'later', schedule: scheduleFor([entry(9, 1), entry(9.5, 1)], now) }, // box 2, due day 12.5
      { key: 'wrong-yesterday', schedule: scheduleFor([entry(9, 0)], now) }, // box 0, 1 day overdue
      { key: 'right-long-ago', schedule: scheduleFor([entry(0, 1)], now) }, // box 1, 9 days overdue
      { key: 'b-tie', schedule: scheduleFor([entry(8, 1)], now) }, // box 1, due day 9: 1 day overdue
      { key: 'a-tie', schedule: scheduleFor([entry(9, 0)], now) } // box 0, 1 day overdue
    ]
    expect(dueForReview(items).map((i) => i.key)).toEqual(['right-long-ago', 'a-tie', 'wrong-yesterday', 'b-tie'])
  })

  it('a mistake is a latest answer that was wrong or partly right', () => {
    expect(isMistake([])).toBe(false)
    expect(isMistake([entry(0, 0), entry(1, 1)])).toBe(false)
    expect(isMistake([entry(0, 1), entry(1, 0.5)])).toBe(true)
  })
})

describe('bank sampling', () => {
  const bank: BankQuestion[] = [
    ...Array.from({ length: 6 }, (_, i) => ({ id: i + 1, key: `l${i}`, topic: 'Logic', source: '2023', traps: [], group: null })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: i + 11, key: `s${i}`, topic: 'Sets', source: '2024', traps: i < 2 ? ['off-by-one'] : [], group: null })),
    { id: 21, key: 'g1', topic: 'Trace', source: '2024', traps: [], group: 'v1:t' },
    { id: 22, key: 'g2', topic: 'Trace', source: '2024', traps: ['sign'], group: 'v1:t' },
    { id: 23, key: 'g3', topic: 'Trace', source: '2024', traps: [], group: 'v1:t' }
  ]

  it('picks the number asked for, each question once', () => {
    const out = sampleBank(bank, 5, { random: seeded(1) })
    expect(out.length).toBeGreaterThanOrEqual(5)
    expect(new Set(out.map((q) => q.id)).size).toBe(out.length)
    expect(sampleBank(bank, 100, { random: seeded(2) })).toHaveLength(bank.length)
  })

  it('never splits a group, and brings the whole group when one of its questions matches', () => {
    for (let seed = 1; seed < 60; seed++) {
      const out = sampleBank(bank, 4, { random: seeded(seed) })
      const g = out.filter((q) => q.group)
      expect([0, 3]).toContain(g.length)
      if (g.length) {
        const i = out.findIndex((q) => q.group)
        expect(out.slice(i, i + 3).map((q) => q.key)).toEqual(['g1', 'g2', 'g3'])
      }
      expect(out.length).toBeLessThanOrEqual(4 + 2) // never more than one block over
    }
    expect(sampleBank(bank, 10, { filter: { traps: ['sign'] } }).map((q) => q.key)).toEqual(['g1', 'g2', 'g3'])
  })

  it('filters by topic, source and trap', () => {
    expect(sampleBank(bank, 50, { filter: { topics: ['sets'] } }).every((q) => q.topic === 'Sets')).toBe(true)
    expect(sampleBank(bank, 50, { filter: { sources: ['2023'] } })).toHaveLength(6)
    expect(sampleBank(bank, 50, { filter: { traps: ['Off-by-one'] } }).map((q) => q.key).sort()).toEqual(['s0', 's1'])
    expect(sampleBank(bank, 50, { filter: { topics: ['Logic'], sources: ['2024'] } })).toEqual([])
  })

  it('weights weak topics: picked more often, but never only them', () => {
    expect(topicWeight(100)).toBe(1)
    expect(topicWeight(0)).toBe(3)
    expect(topicWeight(null)).toBe(2)
    const flat = bank.filter((q) => !q.group)
    const weights = new Map([
      ['Logic', topicWeight(10)],
      ['Sets', topicWeight(95)]
    ])
    let logic = 0
    let sets = 0
    const random = seeded(7)
    for (let i = 0; i < 400; i++) {
      for (const q of sampleBank(flat, 4, { weights, random })) q.topic === 'Logic' ? logic++ : sets++
    }
    expect(logic).toBeGreaterThan(sets * 1.4)
    expect(sets).toBeGreaterThan(0)
  })
})

describe('sets, history and export in the database', () => {
  let db: DB
  let dir: string
  afterEach(() => {
    db?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const QUIZ_A = [
    'id,question,option_a,option_b,type,correct,topic,source,traps,group,group_stem,image',
    'a1,A1,yes,no,single,A,Logic,2023 Q1,negation,,,',
    'a2,A2 ![d](pic.png),yes,no,single,A,Logic,2023 Q2,,,,',
    'a3,A3,yes,no,single,B,Sets,2023 Q3,off-by-one,t,"Stem for t",',
    'a4,A4,yes,no,single,B,Sets,2023 Q4,,t,,'
  ].join('\n')
  const QUIZ_B = [
    'id,question,option_a,option_b,option_c,type,correct,topic,source,traps',
    'b1,B1,x,y,z,multi,A;C,Sets,2024 Q1,off-by-one',
    'b2,B2,x,y,z,single,C,Logic,2024 Q2,',
    'a1,A1 again (same id),yes,no,maybe,single,A,Logic,2023 Q1,negation'
  ].join('\n')

  function setup() {
    ;({ db, dir } = freshDb())
    const moduleId = createModule(db, { name: 'FC1', code: null, colour: 'cobalt', description: null }).id
    setModuleSettings(db, moduleId, { topics: [] })
    const a = commitImport(db, { moduleId, filename: 'a.csv', text: QUIZ_A, assets: { 'pic.png': PNG }, title: 'A', mode: 'new', targetQuizId: null })
    const b = commitImport(db, { moduleId, filename: 'b.csv', text: QUIZ_B, title: 'B', mode: 'new', targetQuizId: null })
    return { moduleId, a: a.quizId, b: b.quizId }
  }
  const takeQuiz = (quizId: number, wrong: string[], submitAt: string): number => {
    const id = attempts.startAttempt(db, {
      quizId,
      settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    answer(id, wrong)
    attempts.submitAttempt(db, id, submitAt)
    return id
  }
  const answer = (attemptId: number, wrong: string[]): void => {
    for (const q of attempts.getSession(db, attemptId).questions) {
      const key = db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id) as string
      const right = db.prepare('SELECT id FROM options WHERE question_id = ? AND is_correct = 1').pluck().all(q.id) as number[]
      const wrongOne = q.options.find((o) => !right.includes(o.id))!.id
      attempts.saveAnswer(db, { attemptId, questionId: q.id, selected: wrong.includes(key) ? [wrongOne] : right })
    }
  }
  const req = (moduleId: number, extra: Partial<StartSetRequest> = {}): StartSetRequest => ({
    moduleId,
    quizId: null,
    kind: 'bank',
    count: 10,
    topics: [],
    sources: [],
    traps: [],
    weightWeak: false,
    practice: false,
    showPace: false,
    replaceInProgress: true,
    ...extra
  })

  it('draws on every quiz in the module, each id once, the latest copy, groups whole', () => {
    const { moduleId } = setup()
    const pool = candidates(db, moduleId)
    expect(pool.map((q) => q.key).sort()).toEqual(['a1', 'a2', 'a3', 'a4', 'b1', 'b2'])
    expect(pool.find((q) => q.key === 'a1')!.quizId).not.toBe(pool.find((q) => q.key === 'a2')!.quizId) // from B, imported later
    expect(new Set(pool.filter((q) => q.group).map((q) => q.group)).size).toBe(1)
    // The hidden quiz holding sets is not listed with the module's quizzes.
    bankQuiz(db, moduleId)
    expect(listQuizzes(db, moduleId).map((q) => q.title).sort()).toEqual(['A', 'B'])
  })

  it('a set from the whole module is untimed, keeps groups together and moves bundled images under their version', () => {
    const { moduleId } = setup()
    const id = startSet(db, req(moduleId, { count: 6 }), seeded(3))
    const s = attempts.getSession(db, id)
    expect(s.settings).toMatchObject({ marking: 'strict', warnUnanswered: null, paceSeconds: null, practice: false })
    expect(s.settings.timeLimitMinutes).toBeNull()
    expect(s.settings.set).toMatchObject({ kind: 'bank', quizId: null })
    expect(s.isPractice).toBe(true)
    const keys = s.questions.map((q) => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id))
    const i = keys.indexOf('a3')
    expect(keys[i + 1]).toBe('a4')
    expect(s.questions[i].group?.stem).toBe('Stem for t')
    expect(prefixImagePaths('![d](pic.png) and ![w](https://x.org/a.png)', 'v3')).toBe('![d](<v3/pic.png>) and ![w](https://x.org/a.png)')
    expect(s.questions.find((q) => q.prompt.startsWith('A1 again'))).toBeTruthy() // the later copy of a1
    const a2 = s.questions.find((q) => q.prompt.startsWith('A2'))!
    const v = db.prepare('SELECT quiz_version_id FROM questions WHERE id = ?').pluck().get(a2.id) as number
    expect(a2.prompt).toBe(`A2 ![d](<v${v}/pic.png>)`)
    expect(s.assets[`v${v}/pic.png`]).toBe(PNG)
  })

  it('filters a set, and refuses one nothing matches', () => {
    const { moduleId } = setup()
    const id = startSet(db, req(moduleId, { traps: ['off-by-one'] }), seeded(1))
    const keys = attempts.getSession(db, id).questions.map((q) => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id))
    expect([...keys].sort()).toEqual(['a3', 'a4', 'b1']) // a4 comes with a3, its group
    expect(() => startSet(db, req(moduleId, { topics: ['Calculus'] }))).toThrow(/No questions match/)
  })

  it('history follows a question by id across quizzes and re-imports; mistakes and reviews come from it', () => {
    const { moduleId, a, b } = setup()
    expect(() => startSet(db, req(moduleId, { kind: 'mistakes' }))).toThrow(/No mistakes/)
    takeQuiz(a, ['a2', 'a3'], at(0))
    takeQuiz(b, ['b1'], at(1))
    const h = historyByKey(db, moduleId, new Date(at(2)))
    expect(h.get('a1')!.map((x) => x.isCorrect)).toEqual([true, true]) // once in each quiz
    expect(h.get('a2')!.map((x) => x.isCorrect)).toEqual([false])

    // A new version of A with a2 reworded keeps a2's history (same id).
    const v2 = QUIZ_A.replace('a2,A2 ![d](pic.png),', 'a2,A2 reworded,')
    commitImport(db, { moduleId, filename: 'a.csv', text: v2, title: 'A', mode: 'version', targetQuizId: a })
    expect(historyByKey(db, moduleId).get('a2')).toHaveLength(1)

    const m = startSet(db, req(moduleId, { kind: 'mistakes' }))
    const mk = attempts.getSession(db, m).questions.map((q) => db.prepare('SELECT qkey, prompt FROM questions WHERE id = ?').get(q.id))
    expect(mk).toEqual([
      { qkey: 'a2', prompt: 'A2 reworded' },
      { qkey: 'a3', prompt: 'A3' },
      { qkey: 'b1', prompt: 'B1' }
    ])
    // Get them right now: no mistakes left.
    answer(m, [])
    attempts.submitAttempt(db, m, at(2))
    expect(() => startSet(db, req(moduleId, { kind: 'mistakes' }))).toThrow(/No mistakes/)

    const r = attempts.getResult(db, m)
    const a2 = r.questions.find((q) => q.key === 'a2')!
    expect(a2.history.map((x) => x.isCorrect)).toEqual([false, true])
    expect(a2.review).toMatchObject({ box: 1, dueAt: new Date(Date.parse(at(2)) + DAY).toISOString() })
    expect(a2.source).toBe('2023 Q2')

    // Due for review: everything answered, the most overdue first.
    const due = startSet(db, req(moduleId, { kind: 'review' }), Math.random, new Date(at(10)))
    const dk = attempts.getSession(db, due).questions.map((q) => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id))
    // a4 (right on day 0, box 1) is the most overdue, and brings a3, its group; then b2 (day 1).
    expect(dk.slice(0, 3)).toEqual(['a4', 'a3', 'b2'])
    expect(new Set(dk).size).toBe(6)

    const o = studyOverview(db, moduleId, new Date(at(2.5)))
    expect(o).toMatchObject({ questions: 6, seen: 6, mistakes: 0 })
    expect(o.sources).toContain('2024 Q1')
    expect(o.traps).toEqual([{ trap: 'off-by-one', total: 2 }])
    expect(o.trapTags).toEqual(['negation', 'off-by-one'])
  })

  it('a set from one quiz follows its settings; retrying the ones missed keeps them and says what it retries', () => {
    const { moduleId, a } = setup()
    setQuizSettings(db, a, { ...readQuizSettings(db, a), scoring: 'moodle', timeLimitMinutes: 24, warnUnanswered: true })
    const id = startSet(db, req(moduleId, { quizId: a, count: 6 }), seeded(3))
    expect(attempts.getSession(db, id).settings).toMatchObject({ marking: 'moodle', warnUnanswered: true, paceSeconds: 360, timeLimitMinutes: 24 })
    answer(id, ['a1', 'a3'])
    attempts.submitAttempt(db, id)
    const r = attempts.getResult(db, id)
    // As the results page sends it: the attempt's own settings, untimed.
    const retry = attempts.startAttempt(db, { quizId: r.attempt.quizId, settings: { ...r.settings, timeLimitMinutes: null }, practiceFromAttemptId: id, replaceInProgress: false })
    const s = attempts.getSession(db, retry)
    expect(s.questions).toHaveLength(2)
    expect(s.settings).toMatchObject({ warnUnanswered: true, paceSeconds: 360 })
    expect(s.quizTitle).toMatch(/^Retry: /)
    expect(s.moduleId).toBe(moduleId)
  })

  it('counts traps fallen for, here and across attempts', () => {
    const { a, b } = setup()
    takeQuiz(a, ['a3'], at(0))
    const second = takeQuiz(b, ['b1', 'a1'], at(1))
    const r = attempts.getResult(db, second)
    // Most caught here first, then most caught overall.
    expect(r.traps).toEqual([
      { trap: 'off-by-one', here: 1, total: 2 },
      { trap: 'negation', here: 1, total: 1 }
    ])
  })

  it('reports pace against the time limit spread over the questions', () => {
    const { moduleId, a } = setup()
    setQuizSettings(db, a, { ...readQuizSettings(db, a), timeLimitMinutes: 24 })
    const id = startSet(db, req(moduleId, { quizId: a, count: 4 }), seeded(3))
    const s = attempts.getSession(db, id)
    attempts.tick(db, { attemptId: id, questionId: s.questions[0].id, seconds: 20, position: 1 })
    answer(id, [])
    attempts.submitAttempt(db, id)
    const pace = attempts.getResult(db, id).pace!
    expect(pace).toMatchObject({ targetSeconds: 360 })
    expect(pace.topics.map((t) => t.topic).sort()).toEqual(['Logic', 'Sets'])
    expect(pace.topics.reduce((n, t) => n + t.seconds, 0)).toBe(20)
    expect(pace.topics.find((t) => t.topic === 'Logic')!.target).toBe(360 * pace.topics.find((t) => t.topic === 'Logic')!.questions)
  })

  it('exports answers with the CSV letters, as CSV and JSON', () => {
    const { b } = setup()
    const id = takeQuiz(b, ['b1'], at(0))
    const rows = answerRows(db, [id])
    expect(rows.map((r) => [r.question_id, r.my_answer, r.correct_answer, r.score, r.correct])).toEqual([
      ['b1', 'B', 'A;C', 0, false],
      ['b2', 'C', 'C', 1, true],
      ['a1', 'A', 'A', 1, true]
    ])
    expect(rows[0]).toMatchObject({ topic: 'Sets', traps: ['off-by-one'], source: '2024 Q1', quiz: 'B', attempt_date: at(0), type: 'multi' })
    const csvText = formatAnswers(rows, 'csv')
    const parsed = parseCsv(csvText.replace(/^\uFEFF/, ''))
    expect(parsed.records[0].fields.slice(0, 8)).toEqual(['attempt_id', 'attempt_date', 'module', 'quiz', 'set', 'attempt_number', 'practice', 'question_id'])
    expect(parsed.records[1].fields).toContain('off-by-one')
    const json = JSON.parse(formatAnswers(rows, 'json')) as { answers: typeof rows }
    expect(json.answers[2]).toMatchObject({ question_id: 'a1', score: 1, time_seconds: 0 })
  })
})
