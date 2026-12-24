import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import * as attempts from '../../src/main/services/attempts'
import { setHintsOn } from '../../src/main/services/attempts'
import { cramStatus, nextRound, startCram } from '../../src/main/services/cram'
import { archiveModule, createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { historyByKey, startSet } from '../../src/main/services/study'
import { settingsSchema } from '../../src/main/ipc/attemptSettings'
import { cramLabel, retrySettings } from '../../src/shared/cram'
import type { AttemptSettings, CramRequest } from '../../src/shared/types'
import { freshDb } from './helpers'

const HEADER = 'id,question,option_a,option_b,type,correct,topic,group,group_stem,model_answer,mark_scheme'
const single = (id: string, topic = 'Logic', group = '', stem = ''): string => `${id},Question ${id},yes,no,single,A,${topic},${group},${stem},,`
const written = (id: string, topic = 'Essays', group = '', stem = ''): string => `${id},Explain ${id},,,written,,${topic},${group},${stem},Because,[1] says why`
const range = (from: number, to: number, topic?: string): string[] => Array.from({ length: to - from + 1 }, (_, i) => single(`q${from + i}`, topic))

describe('cram', () => {
  let db: DB
  let dir: string
  let moduleId: number
  beforeEach(() => {
    ;({ db, dir } = freshDb())
    moduleId = createModule(db, { name: 'Logic', code: null, colour: 'cobalt', description: null }).id
  })
  afterEach(() => {
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const quiz = (rows: string[], title = 'Quiz'): number =>
    commitImport(db, { moduleId, filename: 'q.csv', text: [HEADER, ...rows].join('\n'), title, mode: 'new', targetQuizId: null }).quizId
  const req = (extra: Partial<CramRequest> = {}): CramRequest => ({ moduleId, minutes: 30, topics: [], replaceInProgress: false, ...extra })
  const keyOf = (questionId: number): string => db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(questionId) as string
  const keys = (attemptId: number): string[] => attempts.getSession(db, attemptId).questions.map((q) => keyOf(q.id))
  const settingsOf = (attemptId: number): AttemptSettings =>
    JSON.parse(db.prepare('SELECT settings_json FROM attempts WHERE id = ?').pluck().get(attemptId) as string) as AttemptSettings
  /** Answer every question of an attempt right, but for the ones named. */
  const answer = (attemptId: number, wrong: string[] = [], blank: string[] = []): void => {
    for (const q of attempts.getSession(db, attemptId).questions) {
      const key = keyOf(q.id)
      if (blank.includes(key) || q.type === 'written' || q.type === 'short') continue
      const right = db.prepare('SELECT id FROM options WHERE question_id = ? AND is_correct = 1').pluck().get(q.id) as number
      const other = q.options.find((o) => o.id !== right)!.id
      attempts.saveAnswer(db, { attemptId, questionId: q.id, selected: [wrong.includes(key) ? other : right] })
    }
  }
  const finish = (attemptId: number, wrong: string[] = [], blank: string[] = []): void => {
    answer(attemptId, wrong, blank)
    attempts.submitAttempt(db, attemptId)
  }
  /** Move a session's start back, as if that many minutes had gone by. */
  const passMinutes = (attemptId: number, minutes: number): void => {
    const s = settingsOf(attemptId)
    const startedAt = new Date(Date.parse(s.cram!.startedAt) - minutes * 60_000).toISOString()
    db.prepare(`UPDATE attempts SET settings_json = json_set(settings_json, '$.cram.startedAt', ?) WHERE json_extract(settings_json, '$.cram.id') = ?`).run(startedAt, s.cram!.id)
  }
  const list = (items: { key: string }[]): string[] => items.map((i) => i.key).sort()

  it('round 1 asks the 8 weakest', () => {
    const quizId = quiz(range(1, 12))
    const first = attempts.startAttempt(db, {
      quizId,
      settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    finish(first, ['q3', 'q5', 'q6', 'q7', 'q9', 'q10', 'q11', 'q12'])
    expect(keys(startCram(db, req()))).toEqual(['q3', 'q5', 'q6', 'q7', 'q9', 'q10', 'q11', 'q12'])
  })

  it('is a practice attempt in the module’s bank quiz that shows each answer and has its own label', () => {
    quiz(range(1, 12))
    const id = startCram(db, req({ minutes: 45 }))
    const s = attempts.getSession(db, id)
    expect(s.isPractice).toBe(true)
    expect(s.quizTitle).toBe('Cram, round 1')
    expect(s.settings).toMatchObject({ feedback: 'each', practice: true, timeLimitMinutes: null })
    expect(s.settings.cram).toMatchObject({ round: 1, minutes: 45, topics: [] })
    expect(db.prepare('SELECT kind FROM quizzes WHERE id = ?').pluck().get(s.quizId)).toBe('bank')
    finish(id)
    expect(attempts.getResult(db, id).attempt.quizTitle).toBe('Cram, round 1')
  })

  it('a missed question comes back next round, a right one doesn’t', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    finish(r1, ['q2', 'q7'])
    const r2 = nextRound(db, r1)
    expect(keys(r2)).toEqual(['q2', 'q7', 'q9', 'q10', 'q11', 'q12'])
    expect(settingsOf(r2).cram).toEqual({ ...settingsOf(r1).cram, round: 2 })
    expect(settingsOf(r2).set?.label).toBe('Cram, round 2')
  })

  it('a missed question keeps coming back until it is right, and then the session ends', () => {
    quiz(range(1, 3))
    const r1 = startCram(db, req({ minutes: null }))
    finish(r1, ['q2'])
    const r2 = nextRound(db, r1)
    expect(keys(r2)).toEqual(['q2'])
    finish(r2, ['q2'])
    const r3 = nextRound(db, r2)
    expect(keys(r3)).toEqual(['q2'])
    finish(r3)
    expect(cramStatus(db, r3)).toMatchObject({ more: false, secondsLeft: null })
    expect(() => nextRound(db, r3)).toThrow(/right/)
  })

  it('every missed question comes back, also when a group took the round over 8', () => {
    quiz([...range(1, 6), ...['g1', 'g2', 'g3', 'g4'].map((k) => single(k, 'Logic', 'g', k === 'g1' ? 'Stem' : '')), ...range(7, 9)])
    const r1 = startCram(db, req())
    const first = keys(r1)
    expect(first).toHaveLength(10)
    finish(r1, first)
    expect(keys(nextRound(db, r1))).toEqual(first)
  })

  it('a question missed then right is in fixed, not stillWeak', () => {
    quiz(range(1, 4))
    const r1 = startCram(db, req())
    finish(r1, ['q1', 'q2'])
    const r2 = nextRound(db, r1)
    finish(r2, ['q2'])
    const s = cramStatus(db, r1)
    expect(s.fixed).toEqual([{ key: 'q1', prompt: 'Question q1', topic: 'Logic' }])
    expect(list(s.stillWeak)).toEqual(['q2'])
    expect(s.asked).toBe(4)
    expect(s.rounds).toEqual([
      { attemptId: r1, right: 2, questions: 4 },
      { attemptId: r2, right: 1, questions: 2 }
    ])
    expect(s).toMatchObject({ moduleId, moduleName: 'Logic', more: true, inProgressAttemptId: null })
    expect(s.cram.round).toBe(2)
  })

  it('stopping early leaves the questions never answered out of the round and out of the record', () => {
    quiz(range(1, 10))
    const r1 = startCram(db, req())
    finish(r1, ['q2'], ['q4', 'q8'])
    const s = cramStatus(db, r1)
    expect(list(s.stillWeak)).toEqual(['q2'])
    expect(s).toMatchObject({ asked: 6, rounds: [{ attemptId: r1, right: 5, questions: 6 }] })
    expect(historyByKey(db, moduleId).has('q4')).toBe(false)
    const result = attempts.getResult(db, r1)
    expect(result.questions).toHaveLength(6)
    expect(db.prepare('SELECT display_position FROM responses WHERE attempt_id = ? ORDER BY 1').pluck().all(r1)).toEqual([1, 2, 3, 4, 5, 6])
    expect(result.attempt.marksAvailable).toBe(6)
    expect(result.attempt.percentage).toBeCloseTo(83.33, 1)
    // They are still to be asked: after the missed one, with the rest.
    expect(keys(nextRound(db, r1))).toEqual(expect.arrayContaining(['q2', 'q4', 'q8', 'q9', 'q10']))
  })

  it('a round stopped before any answer counts for nothing', () => {
    quiz(range(1, 10))
    const r1 = startCram(db, req())
    attempts.submitAttempt(db, r1)
    expect(cramStatus(db, r1)).toMatchObject({ rounds: [], asked: 0, stillWeak: [], inProgressAttemptId: null, more: true })
    expect(historyByKey(db, moduleId).size).toBe(0)
  })

  it('a round written while time ran out still counts, and more is false', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req({ minutes: 15 }))
    passMinutes(r1, 16)
    finish(r1, ['q1'])
    const s = cramStatus(db, r1)
    expect(s).toMatchObject({ secondsLeft: 0, more: false, asked: 8 })
    expect(s.rounds).toHaveLength(1)
    expect(list(s.stillWeak)).toEqual(['q1'])
    expect(() => nextRound(db, r1)).toThrow(/time is up/i)
  })

  it('counts the time left from when the session started, across rounds', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req({ minutes: 15 }))
    const start = Date.parse(settingsOf(r1).cram!.startedAt)
    expect(cramStatus(db, r1, new Date(start + 60_000)).secondsLeft).toBe(14 * 60)
    finish(r1)
    expect(cramStatus(db, nextRound(db, r1), new Date(start + 120_000)).secondsLeft).toBe(13 * 60)
    // A clock behind the one that started the session doesn't give more time than was chosen.
    expect(cramStatus(db, r1, new Date(start - 3_600_000)).secondsLeft).toBe(15 * 60)
  })

  it('an unfinished round is offered as inProgressAttemptId', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    expect(cramStatus(db, r1)).toMatchObject({ inProgressAttemptId: r1, rounds: [], asked: 0 })
    finish(r1)
    const r2 = nextRound(db, r1)
    expect(cramStatus(db, r1).inProgressAttemptId).toBe(r2)
    // Asking again goes back to it instead of making a second one, also once time is up.
    expect(nextRound(db, r1)).toBe(r2)
    passMinutes(r1, 60)
    expect(cramStatus(db, r1)).toMatchObject({ inProgressAttemptId: r2, more: false })
    expect(nextRound(db, r1)).toBe(r2)
  })

  it('a discarded round is left out, and the session goes on', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    finish(r1, ['q1'])
    const r2 = nextRound(db, r1)
    attempts.abandonAttempt(db, r2)
    const s = cramStatus(db, r2)
    expect(s).toMatchObject({ inProgressAttemptId: null, more: true })
    expect(s.rounds).toHaveLength(1)
    expect(settingsOf(nextRound(db, r2)).cram?.round).toBe(2)
  })

  it('topics limit every round', () => {
    quiz([...range(1, 5, 'Sets'), ...range(6, 14, 'Logic')])
    const r1 = startCram(db, req({ topics: ['sets'] }))
    expect(keys(r1)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5'])
    expect(settingsOf(r1).set?.label).toBe('Cram, round 1 · sets')
    finish(r1, ['q3'])
    const r2 = nextRound(db, r1)
    expect(keys(r2)).toEqual(['q3'])
    finish(r2)
    expect(cramStatus(db, r2).more).toBe(false)
    expect(() => startCram(db, req({ topics: ['Calculus'] }))).toThrow(/No questions match/)
  })

  it('keeps the label short however many topics were chosen', () => {
    expect(cramLabel({ round: 2, topics: ['Logic', 'Sets'] })).toBe('Cram, round 2 · Logic, Sets')
    expect(cramLabel({ round: 1, topics: ['Logic', 'Sets', 'Graphs'] })).toBe('Cram, round 1 · Logic, Sets and 1 more topic')
    expect(cramLabel({ round: 1, topics: Array.from({ length: 100 }, () => 'x'.repeat(200)) }).length).toBeLessThan(490)
  })

  it('groups stay whole', () => {
    quiz([...range(1, 7), single('g1', 'Logic', 'g', 'The stem'), single('g2', 'Logic', 'g'), single('g3', 'Logic', 'g'), ...range(8, 10)])
    const r1 = startCram(db, req())
    expect(keys(r1).slice(-3)).toEqual(['g1', 'g2', 'g3'])
    finish(r1, ['g2'])
    // One part missed: the group comes back together, with its stem.
    const r2 = nextRound(db, r1)
    expect(keys(r2).slice(0, 3)).toEqual(['g1', 'g2', 'g3'])
    expect(attempts.getSession(db, r2).questions[1].group).toMatchObject({ stem: 'The stem', index: 2, size: 3 })
  })

  it('leaves written questions out, with the group one belongs to, and says so when nothing else is there', () => {
    const w = quiz([written('w1')], 'Written')
    expect(w).toBeGreaterThan(0)
    expect(() => startCram(db, req())).toThrow(/written/)
    quiz([written('x1', 'Logic', 'x', 'A stem'), single('x2', 'Logic', 'x'), single('q1')], 'Mixed')
    const r1 = startCram(db, req())
    expect(keys(r1)).toEqual(['q1'])
  })

  it('a short answer whose working waits for marking counts as missed until it earns full marks', () => {
    quiz(['s1,What is 2+2?,,,short,4,Sums,,,,[1] adds', ...range(1, 2)])
    const r1 = startCram(db, req())
    const q = attempts.getSession(db, r1).questions.find((x) => x.type === 'short')!
    attempts.saveWritten(db, r1, q.id, '5')
    attempts.saveWorking(db, r1, q.id, '2+2')
    finish(r1)
    expect(list(cramStatus(db, r1).stillWeak)).toEqual(['s1'])
    expect(keys(nextRound(db, r1))).toEqual(['s1'])
  })

  it('what was missed in a round can be retried, apart from the session', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req({ topics: ['Logic'] }))
    finish(r1, ['q1', 'q2'])
    const result = attempts.getResult(db, r1)
    // The renderer can't make a cram round of its own.
    expect(settingsSchema.safeParse(result.settings).success).toBe(false)
    const sent = settingsSchema.parse(retrySettings(result.settings))
    const retry = attempts.startAttempt(db, { quizId: result.attempt.quizId, settings: sent, practiceFromAttemptId: r1, replaceInProgress: false })
    expect(keys(retry)).toEqual(['q1', 'q2'])
    expect(settingsOf(retry).cram).toBeUndefined()
    expect(attempts.getSession(db, retry).quizTitle).toBe('Retry: mistakes from a cram round')
    finish(retry)
    expect(cramStatus(db, r1)).toMatchObject({ rounds: [{ attemptId: r1 }], asked: 8 })
    expect(list(cramStatus(db, r1).stillWeak)).toEqual(['q1', 'q2'])
  })

  it('“I don’t know” counts as missed: still weak, and back next round', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    answer(r1)
    const q3 = attempts.getSession(db, r1).questions.find((q) => keyOf(q.id) === 'q3')!
    attempts.setUnsure(db, r1, q3.id, true)
    attempts.revealAnswer(db, r1, q3.id)
    attempts.submitAttempt(db, r1)
    const s = cramStatus(db, r1)
    expect(list(s.stillWeak)).toEqual(['q3'])
    expect(s.rounds[0]).toMatchObject({ right: 7, questions: 8 })
    const r2 = nextRound(db, r1)
    expect(keys(r2)[0]).toBe('q3')
    expect(attempts.getSession(db, r2).questions[0].unsure).toBe(false)
  })

  it('follows the student’s hint setting', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    expect(settingsOf(r1).hints).toBe(false)
    finish(r1)
    setHintsOn(db, true)
    expect(settingsOf(nextRound(db, r1)).hints).toBe(true)
  })

  it('sessions are kept apart', () => {
    quiz(range(1, 12))
    const a = startCram(db, req())
    finish(a, ['q1'])
    const b = startCram(db, req())
    expect(settingsOf(b).cram?.id).not.toBe(settingsOf(a).cram?.id)
    expect(cramStatus(db, b)).toMatchObject({ rounds: [], asked: 0, inProgressAttemptId: b })
    expect(cramStatus(db, a)).toMatchObject({ inProgressAttemptId: null, asked: 8 })
  })

  it('never drops another unfinished attempt without being told to', () => {
    quiz(range(1, 12))
    const r1 = startCram(db, req())
    expect(() => startCram(db, req())).toThrow(/unfinished/)
    expect(startCram(db, req({ replaceInProgress: true }))).not.toBe(r1)
    const live = attempts.inProgress(db)[0].id
    finish(live)
    const set = startSet(db, { moduleId, quizId: null, kind: 'bank', count: 3, topics: [], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: false })
    expect(() => nextRound(db, live)).toThrow(/dashboard/)
    expect(attempts.inProgress(db).map((x) => x.id)).toEqual([set])
  })

  it('refuses an archived or empty module, and an attempt that isn’t a cram round', () => {
    expect(() => startCram(db, req())).toThrow(/Add a quiz/)
    const quizId = quiz(range(1, 12))
    const plain = attempts.startAttempt(db, {
      quizId,
      settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
      practiceFromAttemptId: null,
      replaceInProgress: true
    })
    expect(() => cramStatus(db, plain)).toThrow(/cram/)
    expect(() => cramStatus(db, 9999)).toThrow(/no longer exists/)
    const r1 = startCram(db, req())
    finish(r1)
    archiveModule(db, moduleId, true)
    expect(() => startCram(db, req())).toThrow(/archive/)
    expect(() => nextRound(db, r1)).toThrow(/archive/)
  })
})
