import { describe, expect, it } from 'vitest'
import * as attempts from '../../src/main/services/attempts'
import { shuffleKeepingGroups, shufflePinned } from '../../src/main/services/attempts'
import { createModule, getQuizRow } from '../../src/main/services/modules'
import { commitImport, previewImport } from '../../src/main/services/quizzes'
import { readQuizSettings, setQuizSettings } from '../../src/main/services/quizSettings'
import type { AttemptSettings, MarkingMode } from '../../src/shared/types'
import { csv, freshDb } from './helpers'

/** A seeded random source, so shuffles can be repeated. */
function seeded(seed: number): () => number {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
}

const settings = (marking: MarkingMode, extra: Partial<AttemptSettings> = {}): AttemptSettings => ({
  shuffleQuestions: false,
  shuffleOptions: false,
  feedback: 'end',
  timeLimitMinutes: null,
  marking,
  ...extra
})

const HEADER = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,topic,scoring,group,group_stem,option_feedback,pin,items'
const QUIZ = csv(
  [
    ['Q1 which two?', 'a', 'b', 'c', 'd', 'e', 'multi', 'A;C', '20', 'Sets', '', '', '', 'Yes;No;Yes;No;No', '', ''],
    ['Q2 trace step 1', 'x=1', 'x=2', '', '', '', 'single', 'A', '1', 'Trace', '', 't', '"| i | x |\n|---|---|\n| 1 | 1 |"', '', '', ''],
    ['Q3 trace step 2', 'x=1', 'x=2', '', '', '', 'single', 'B', '1', 'Trace', '', 't', '', '', '', ''],
    ['Q4 trace step 3', 'x=3', 'x=4', '', '', '', 'single', 'B', '1', 'Trace', '', 't', '', '', '', ''],
    ['Q5 always partial', 'a', 'b', 'c', 'd', 'e', 'multi', 'A;B;C', '20', 'Sets', 'partial', '', '', '', '', ''],
    ['Q6 match', 'Energy', 'Proteins', 'DNA', '', '', 'match', '1:A;2:B;3:C', '', 'Cells', '', '', '', '', '', 'Mitochondrion;Ribosome;Nucleus'],
    ['Q7 pinned', 'one', 'two', 'three', 'four', 'None of the other answers', 'single', 'E', '4', 'Sets', '', '', '', '', '', '']
  ],
  HEADER
)

function setup(quizSettings?: Parameters<typeof commitImport>[1]['settings']) {
  const { db } = freshDb()
  const m = createModule(db, { name: 'Logic', code: null, colour: 'cobalt', description: null })
  const preview = previewImport(db, m.id, 'q.csv', QUIZ)
  expect(preview.errors).toEqual([])
  const { quizId } = commitImport(db, { moduleId: m.id, filename: 'q.csv', text: QUIZ, title: 'Features', mode: 'new', targetQuizId: null, settings: quizSettings })
  return { db, quizId, preview }
}

describe('shuffling keeps groups together and pinned options in place', () => {
  it('groups move as blocks in their CSV order', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7]
    const groupOf = new Map<number, string | null>([
      [2, 't'],
      [3, 't'],
      [4, 't'],
      [6, 'u'],
      [7, 'u']
    ])
    for (let seed = 1; seed <= 200; seed++) {
      const order = shuffleKeepingGroups(ids, groupOf, seeded(seed))
      expect([...order].sort()).toEqual(ids)
      const t = order.indexOf(2)
      expect(order.slice(t, t + 3)).toEqual([2, 3, 4])
      const u = order.indexOf(6)
      expect(order.slice(u, u + 2)).toEqual([6, 7])
    }
  })

  it('pinned options never move', () => {
    const opts = [1, 2, 3, 4, 5].map((id) => ({ id, pinned: id === 5 || id === 1 }))
    const seen = new Set<string>()
    for (let seed = 1; seed <= 100; seed++) {
      const order = shufflePinned(opts, seeded(seed))
      expect(order[0]).toBe(1)
      expect(order[4]).toBe(5)
      seen.add(order.join(''))
    }
    expect(seen.size).toBeGreaterThan(1)
  })

  it('an attempt with everything shuffled keeps the group together, its stem, and option E last', () => {
    const { db, quizId } = setup()
    for (let seed = 1; seed <= 20; seed++) {
      const id = attempts.startAttempt(db, { quizId, settings: settings('strict', { shuffleQuestions: true, shuffleOptions: true }), practiceFromAttemptId: null, replaceInProgress: true }, seeded(seed))
      const s = attempts.getSession(db, id)
      const trace = s.questions.filter((q) => q.group?.key === 't')
      expect(trace.map((q) => q.prompt)).toEqual(['Q2 trace step 1', 'Q3 trace step 2', 'Q4 trace step 3'])
      expect(trace.map((q) => q.displayPosition)).toEqual([0, 1, 2].map((i) => trace[0].displayPosition + i))
      expect(trace.map((q) => [q.group?.index, q.group?.size])).toEqual([
        [1, 3],
        [2, 3],
        [3, 3]
      ])
      expect(trace.every((q) => q.group?.stem?.startsWith('| i | x |'))).toBe(true)
      const pinned = s.questions.find((q) => q.prompt === 'Q7 pinned')!
      expect(pinned.options[4].text).toBe('None of the other answers')
      // Matching choices stay in CSV order.
      expect(s.questions.find((q) => q.type === 'match')!.options.map((o) => o.text)).toEqual(['Energy', 'Proteins', 'DNA'])
    }
  })
})

describe('scoring an attempt', () => {
  function run(mode: MarkingMode) {
    const { db, quizId } = setup()
    const id = attempts.startAttempt(db, { quizId, settings: settings(mode), practiceFromAttemptId: null, replaceInProgress: false })
    const s = attempts.getSession(db, id)
    const q = (n: number) => s.questions[n - 1]
    const pick = (n: number, letters: string) =>
      attempts.saveAnswer(db, { attemptId: id, questionId: q(n).id, selected: [...letters].map((l) => q(n).options.find((o) => o.label === l)!.id) })
    pick(1, 'ACB') // two right, one wrong (k = 2, w = 3)
    pick(2, 'A')
    pick(3, 'B')
    pick(4, 'A') // wrong
    pick(5, 'A') // one of three right; its own scoring is partial
    const m = q(6)
    attempts.saveMatch(db, { attemptId: id, questionId: m.id, answer: [m.options[0].id, m.options[1].id, m.options[0].id] }) // 2 of 3
    pick(7, 'E')
    attempts.submitAttempt(db, id)
    return { db, id, result: attempts.getResult(db, id) }
  }

  it('all or nothing', () => {
    const { result } = run('strict')
    expect(result.questions.map((x) => x.marksAwarded)).toEqual([0, 1, 1, 0, 6.6667, 0, 4])
    expect(result.questions[4].scoring).toBe('moodle')
    expect(result.attempt.markingMode).toBe('strict')
  })

  it('partial, Moodle-style', () => {
    const { result } = run('moodle')
    expect(result.questions.map((x) => x.marksAwarded)).toEqual([13.3333, 1, 1, 0, 6.6667, 2, 4])
    expect(result.attempt.marksAwarded).toBeCloseTo(28, 3)
    expect(result.attempt.markingMode).toBe('moodle')
  })

  it('classic partial still scores as it always has', () => {
    const { result } = run('partial')
    expect(result.questions[0].marksAwarded).toBe(10)
  })

  it('custom falls back to all or nothing for questions without option marks', () => {
    const { result } = run('custom')
    expect(result.questions.map((x) => x.marksAwarded)).toEqual([0, 1, 1, 0, 6.6667, 0, 4])
  })

  it('reviews carry matching answers, option feedback and groups', () => {
    const { result } = run('moodle')
    const m = result.questions[5]
    expect(m.items).toEqual(['Mitochondrion', 'Ribosome', 'Nucleus'])
    expect(m.correctMatch).toEqual(m.options.map((o) => o.id))
    expect(m.matchAnswer).toEqual([m.options[0].id, m.options[1].id, m.options[0].id])
    expect(m.answered).toBe(true)
    expect(result.questions[0].options.map((o) => o.feedback)).toEqual(['Yes', 'No', 'Yes', 'No', 'No'])
    expect(result.questions[1].group).toMatchObject({ key: 't', index: 1, size: 3 })
  })

  it('a match answer must give one valid option per item', () => {
    const { db, quizId } = setup()
    const id = attempts.startAttempt(db, { quizId, settings: settings('strict'), practiceFromAttemptId: null, replaceInProgress: false })
    const m = attempts.getSession(db, id).questions[5]
    expect(() => attempts.saveMatch(db, { attemptId: id, questionId: m.id, answer: [m.options[0].id] })).toThrow(/one answer per item/)
    expect(() => attempts.saveMatch(db, { attemptId: id, questionId: m.id, answer: [999999, null, null] })).toThrow(/does not belong/)
  })
})

describe('topics across attempts', () => {
  it('gives each topic’s score in every official attempt', () => {
    const { db, quizId } = setup()
    for (const right of [false, true]) {
      const id = attempts.startAttempt(db, { quizId, settings: settings('strict'), practiceFromAttemptId: null, replaceInProgress: false })
      const s = attempts.getSession(db, id)
      const m = s.questions[5]
      attempts.saveMatch(db, { attemptId: id, questionId: m.id, answer: right ? m.options.map((o) => o.id) : [null, null, null] })
      attempts.submitAttempt(db, id)
      if (right) {
        const r = attempts.getResult(db, id)
        const cells = r.topicHistory.find((t) => t.topic === 'Cells')!
        expect(cells.attempts).toEqual([
          { attemptNumber: 1, percentage: 0 },
          { attemptNumber: 2, percentage: 100 }
        ])
        expect(cells.overall).toBe(50)
      }
    }
  })
})

describe('quiz settings and practice mode', () => {
  it('stores settings chosen at import and changed later', () => {
    const { db, quizId } = setup({ scoring: 'moodle', timeLimitMinutes: 120 })
    expect(readQuizSettings(db, quizId)).toEqual({ scoring: 'moodle', timeLimitMinutes: 120, timeWarning: true, shuffleOptions: true, preset: null, warnUnanswered: null, showPace: false })
    setQuizSettings(db, quizId, { scoring: 'custom', timeLimitMinutes: null, timeWarning: false, shuffleOptions: false, preset: null, warnUnanswered: null, showPace: false })
    expect(getQuizRow(db, quizId).settings).toEqual({ scoring: 'custom', timeLimitMinutes: null, timeWarning: false, shuffleOptions: false, preset: null, warnUnanswered: null, showPace: false })
  })

  it('a quiz set to keep its answers in order never shuffles them, whatever the attempt asks', () => {
    const { db, quizId } = setup({ shuffleOptions: false })
    for (let seed = 1; seed <= 5; seed++) {
      const id = attempts.startAttempt(db, { quizId, settings: settings('strict', { shuffleOptions: true }), practiceFromAttemptId: null, replaceInProgress: true }, seeded(seed))
      const s = attempts.getSession(db, id)
      expect(s.settings.shuffleOptions).toBe(false)
      expect(s.questions[0].options.map((o) => o.text)).toEqual(['a', 'b', 'c', 'd', 'e'])
    }
  })

  it('a quiz without settings uses the defaults', () => {
    const { db, quizId } = setup()
    expect(readQuizSettings(db, quizId)).toEqual({ scoring: null, timeLimitMinutes: null, timeWarning: true, shuffleOptions: true, preset: null, warnUnanswered: null, showPace: false })
  })

  it('practice has no timer and shows feedback after each question', () => {
    const { db, quizId } = setup()
    const id = attempts.startAttempt(db, { quizId, settings: settings('strict', { practice: true, timeLimitMinutes: 120, timeWarning: true }), practiceFromAttemptId: null, replaceInProgress: false })
    const s = attempts.getSession(db, id).settings
    expect(s).toMatchObject({ practice: true, timeLimitMinutes: null, feedback: 'each', timeWarning: false })
    const q = attempts.getSession(db, id).questions[0]
    attempts.saveAnswer(db, { attemptId: id, questionId: q.id, selected: [q.options[0].id] })
    const fb = attempts.revealAnswer(db, id, q.id)
    expect(fb.optionFeedback).toEqual(Object.fromEntries(q.options.map((o, i) => [o.id, ['Yes', 'No', 'Yes', 'No', 'No'][i]])))
  })

  it('a timed exam keeps the time limit and the 15-minute warning', () => {
    const { db, quizId } = setup()
    const id = attempts.startAttempt(db, { quizId, settings: settings('strict', { timeLimitMinutes: 120, timeWarning: true }), practiceFromAttemptId: null, replaceInProgress: false })
    expect(attempts.getSession(db, id).settings).toMatchObject({ timeLimitMinutes: 120, timeWarning: true, practice: false })
  })
})
