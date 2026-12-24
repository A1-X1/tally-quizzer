import fs from 'node:fs'
import { afterEach, describe, expect, it } from 'vitest'
import * as attempts from '../../src/main/services/attempts'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { readQuizSettings, setModuleSettings, setQuizSettings } from '../../src/main/services/quizSettings'
import { bankQuiz, candidates, historyByKey, startSet, studyOverview } from '../../src/main/services/study'
import { answerRows, formatAnswers } from '../../src/main/services/exportData'
import { listQuizzes } from '../../src/main/services/modules'
import { isMistake, sampleBank, SECURE, strengthBand, strengthOf, takeWhole, topicWeight, weakestFirst, type BankQuestion } from '../../src/shared/study'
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

describe('strength', () => {
  const level = (...h: QuestionHistoryEntry[]): number | undefined => strengthOf(h)?.level

  it('goes up a level when right, down one when partly right, to 0 when wrong', () => {
    expect(strengthOf([])).toBeNull()
    expect(level(entry(0, 0))).toBe(0)
    expect(level(entry(0, 0.5))).toBe(0)
    expect(level(entry(0, 1))).toBe(1)
    expect(level(entry(0, 1), entry(1, 1))).toBe(2)
    expect(level(entry(0, 1), entry(1, 1), entry(4, 0.5))).toBe(1)
    expect(level(entry(0, 1), entry(1, 1), entry(2, 1), entry(4, 0))).toBe(0)
    expect(level(...Array.from({ length: 12 }, (_, i) => entry(i, 1)))).toBe(SECURE)
  })

  it('counts several answers on one day, and remembers the last failure', () => {
    expect(level(entry(0, 1), entry(0.01, 1), entry(0.02, 1))).toBe(SECURE)
    expect(strengthOf([entry(0, 0), entry(1, 0.5), entry(2, 1)])).toEqual({ level: 1, lastAt: at(2), lastFailedAt: at(1) })
    expect(strengthOf([entry(0, 1)])!.lastFailedAt).toBeNull()
    expect([null, strengthOf([entry(0, 0)]), strengthOf([entry(0, 1)]), strengthOf([entry(0, 1), entry(0, 1), entry(0, 1)])].map(strengthBand)).toEqual(['unseen', 'weak', 'learning', 'secure'])
  })

  it('puts the weakest first, then unseen, then secure', () => {
    const right = (...days: number[]): QuestionHistoryEntry[] => days.map((d) => entry(d, 1))
    const items = [
      { key: 'secure-new', strength: strengthOf(right(7, 8, 9)) },
      { key: 'unseen-1', strength: null },
      { key: 'learning-never-failed-new', strength: strengthOf(right(9)) },
      { key: 'secure-old', strength: strengthOf(right(1, 2, 3)) },
      { key: 'weak-old-failure', strength: strengthOf([entry(1, 0)]) },
      { key: 'level-2', strength: strengthOf(right(0, 1)) },
      { key: 'weak-new-failure', strength: strengthOf([entry(9, 0)]) },
      { key: 'learning-never-failed-old', strength: strengthOf(right(2)) },
      { key: 'learning-failed', strength: strengthOf([entry(1, 0), ...right(9.5)]) },
      { key: 'unseen-2', strength: null }
    ]
    expect(weakestFirst(items).map((i) => i.key)).toEqual([
      'weak-new-failure',
      'weak-old-failure',
      'learning-failed',
      'learning-never-failed-old',
      'learning-never-failed-new',
      'level-2',
      'unseen-1',
      'unseen-2',
      'secure-old',
      'secure-new'
    ])
  })

  it('keeps the order given for questions answered alike in one sitting', () => {
    const items = ['z', 'a', 'm'].map((key) => ({ key, strength: strengthOf([entry(1, 0)]) }))
    expect(weakestFirst(items).map((i) => i.key)).toEqual(['z', 'a', 'm'])
  })

  it('takes groups whole, where their weakest question falls and in their own order', () => {
    const q = (id: number, group: string | null = null): { id: number; group: string | null } => ({ id, group })
    const all = [q(1), q(2, 'g'), q(3, 'g'), q(4), q(5)]
    const ordered = [all[2], all[4], all[0], all[1], all[3]]
    expect(takeWhole(ordered, all, 5).map((x) => x.id)).toEqual([2, 3, 5, 1, 4])
    expect(takeWhole(ordered, all, 1).map((x) => x.id)).toEqual([2, 3])
    expect(takeWhole([all[4], all[2]], all, 2).map((x) => x.id)).toEqual([5, 2, 3])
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
    expect(a2.strength).toEqual({ level: 1, lastAt: at(2), lastFailedAt: at(0) })
    expect(a2.source).toBe('2023 Q2')

    // Weakest first, straight away: all are at level 1 but a1 (level 2). b1 failed last (day 1),
    // then a2 and a3 (day 0; a3 brings a4, its group), then b2, never failed, then a1.
    const keysOf = (id: number): unknown[] => attempts.getSession(db, id).questions.map((q) => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id))
    expect(keysOf(startSet(db, req(moduleId, { kind: 'review' })))).toEqual(['b1', 'a2', 'a3', 'a4', 'b2', 'a1'])
    expect(keysOf(startSet(db, req(moduleId, { kind: 'review', count: 3 })))).toEqual(['b1', 'a2', 'a3', 'a4'])

    const o = studyOverview(db, moduleId)
    expect(o.strength).toEqual({ weak: 0, learning: 6, secure: 0, unseen: 0 })
    expect(o).toMatchObject({ questions: 6, seen: 6, mistakes: 0 })
    expect(o.sources).toContain('2024 Q1')
    expect(o.traps).toEqual([{ trap: 'off-by-one', total: 2 }])
    expect(o.trapTags).toEqual(['negation', 'off-by-one'])
  })

  it('weakest first always gives a set: unseen questions, then secure ones, within the filters', () => {
    const { moduleId, a } = setup()
    const review = (extra: Partial<StartSetRequest> = {}): unknown[] => {
      const id = startSet(db, req(moduleId, { kind: 'review', practice: true, ...extra }))
      const s = attempts.getSession(db, id)
      expect(s.settings).toMatchObject({ practice: true, feedback: 'each', set: { kind: 'review' } })
      expect(s.settings.set!.label).toMatch(/^Weakest first/)
      return s.questions.map((q) => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id))
    }
    // Nothing answered yet: the questions in quiz order.
    expect(studyOverview(db, moduleId)).toMatchObject({ seen: 0, strength: { weak: 0, learning: 0, secure: 0, unseen: 6 } })
    expect(review()).toEqual(['a2', 'a3', 'a4', 'b1', 'b2', 'a1'])
    // Quiz A right three times in one day: secure, and still asked, after the unseen ones.
    for (const d of [0, 0.1, 0.2]) takeQuiz(a, [], at(d))
    expect(studyOverview(db, moduleId)).toMatchObject({ seen: 4, strength: { weak: 0, learning: 0, secure: 4, unseen: 2 } })
    expect(review()).toEqual(['b1', 'b2', 'a2', 'a3', 'a4', 'a1'])
    takeQuiz(a, ['a4'], at(1))
    expect(review({ count: 2 })).toEqual(['a3', 'a4'])
    expect(review({ topics: ['Logic'] })).toEqual(['b2', 'a2', 'a1'])
    expect(() => review({ topics: ['Calculus'] })).toThrow(/No questions match/)
    expect(() => startSet(db, req(moduleId, { kind: 'review', replaceInProgress: false }))).toThrow(/unfinished|in progress|already/i)
    const empty = createModule(db, { name: 'Empty', code: null, colour: 'teal', description: null }).id
    expect(() => startSet(db, req(empty, { kind: 'review' }))).toThrow(/no questions here yet/)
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
