import { describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import { callTool } from '../../src/main/mcp/tools'
import { writePermissions } from '../../src/main/mcp/permissions'
import * as attempts from '../../src/main/services/attempts'
import { answerRows, formatAnswers } from '../../src/main/services/exportData'
import { mistakeBrief } from '../../src/main/services/mistakes'
import { brief } from '../../src/main/services/packs'
import { quizDetail } from '../../src/main/services/quizzes'
import { historyByKey, startSet, studyOverview } from '../../src/main/services/study'
import { strengthOf } from '../../src/shared/study'
import type { AttemptSettings, QuestionHistoryEntry } from '../../src/shared/types'
import { freshDb, seedQuiz } from './helpers'

const CSV = [
  'id,question,option_a,option_b,option_c,type,correct,marks,explanation,topic,items,model_answer,mark_scheme',
  'si,What is $5^2$?,10,25,52,single,B,1,,Powers,,,',
  'mu,Which are even?,2,3,4,multi,A;C,2,,Numbers,,,',
  'ma,Match them,One,Two,,match,1:A;2:B,2,,Numbers,1;2,,',
  'sh,"Work out $3 \\times 4$",,,,short,12,2,,Products,,Add 4 three times.,[1] Adds three fours; [1] Gives 12',
  'wr,Why is $0$ even?,,,,written,,2,,Numbers,,It is $2 \\times 0$.,[1] Defines even; [1] Shows 0 fits'
].join('\n')
const KEYS = ['si', 'mu', 'ma', 'sh', 'wr'] as const
type Key = (typeof KEYS)[number]
const HINT = 'SECRET-HINT for '

function setup() {
  const { db } = freshDb()
  const { moduleId, quizId } = seedQuiz(db, CSV)
  db.prepare(`UPDATE questions SET hint = '${HINT}' || qkey WHERE qkey <> 'wr'`).run()
  const ids = Object.fromEntries(
    (db.prepare('SELECT id, qkey FROM questions').all() as { id: number; qkey: string }[]).map((r) => [r.qkey, r.id])
  ) as Record<Key, number>
  return { db, moduleId, quizId, ids }
}

function start(db: DB, quizId: number, settings: Partial<AttemptSettings> = {}): number {
  return attempts.startAttempt(db, {
    quizId,
    settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'partial', ...settings },
    practiceFromAttemptId: null,
    replaceInProgress: true
  })
}

/** Answer a question fully right, or wrong. */
function answer(db: DB, attemptId: number, questionId: number, right = true): void {
  const q = attempts.getSession(db, attemptId).questions.find((x) => x.id === questionId)!
  const opt = (text: string): number => q.options.find((o) => o.text === text)!.id
  if (q.type === 'single') attempts.saveAnswer(db, { attemptId, questionId, selected: [opt(right ? '25' : '10')] })
  if (q.type === 'multi') attempts.saveAnswer(db, { attemptId, questionId, selected: right ? [opt('2'), opt('4')] : [opt('3')] })
  if (q.type === 'match') attempts.saveMatch(db, { attemptId, questionId, answer: right ? [opt('One'), opt('Two')] : [opt('Two'), opt('One')] })
  if (q.type === 'short') {
    attempts.saveWritten(db, attemptId, questionId, right ? '12' : '11')
    attempts.saveWorking(db, attemptId, questionId, '4 + 4 + 4')
  }
  if (q.type === 'written') attempts.saveWritten(db, attemptId, questionId, 'Because it is.')
}

const inSession = (db: DB, attemptId: number, id: number) => attempts.getSession(db, attemptId).questions.find((q) => q.id === id)!
const inResult = (db: DB, attemptId: number, id: number) => attempts.getResult(db, attemptId).questions.find((q) => q.id === id)!

describe('hints', () => {
  it('are off by default and the session never contains hint text', () => {
    const { db, quizId, ids, moduleId } = setup()
    expect(attempts.hintsOn(db)).toBe(false)
    const off = attempts.getSession(db, start(db, quizId))
    expect(off.questions.some((q) => q.hasHint)).toBe(false)
    expect(JSON.stringify(off)).not.toContain(HINT)

    attempts.setHintsOn(db, true)
    expect(attempts.hintsOn(db)).toBe(true)
    const id = start(db, quizId)
    const on = attempts.getSession(db, id)
    expect(on.questions.map((q) => q.hasHint)).toEqual([true, true, true, true, false])
    expect(JSON.stringify(on)).not.toContain(HINT)
    // Asked for: that one and no other.
    expect(attempts.useHint(db, id, ids.si)).toBe(`${HINT}si`)
    expect(inSession(db, id, ids.si).hint).toBe(`${HINT}si`)
    expect(JSON.stringify(attempts.getSession(db, id)).split(HINT)).toHaveLength(2)

    // A choice for one attempt beats the setting, and sets follow it.
    expect(attempts.getSession(db, start(db, quizId, { hints: false })).questions.some((q) => q.hasHint)).toBe(false)
    const set = startSet(db, { moduleId, quizId: null, kind: 'review', count: 5, topics: [], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: true })
    expect(attempts.getSession(db, set).settings.hints).toBe(true)
    attempts.setHintsOn(db, false)
    expect(attempts.hintsOn(db)).toBe(false)
  })

  it("useHint refuses when the attempt doesn't offer hints", () => {
    const { db, quizId, ids } = setup()
    const off = start(db, quizId)
    expect(() => attempts.useHint(db, off, ids.si)).toThrow(/hints/i)
    expect(db.prepare('SELECT SUM(hint_used) FROM responses').pluck().get()).toBe(0)
    const on = start(db, quizId, { hints: true, feedback: 'each' })
    expect(() => attempts.useHint(db, on, ids.wr)).toThrow(/no hint/i)
    // Once the answer is showing a hint is no use, and must not count against it.
    answer(db, on, ids.si)
    attempts.revealAnswer(db, on, ids.si)
    expect(() => attempts.useHint(db, on, ids.si)).toThrow(/already checked/)
    // One used before can still be read.
    attempts.useHint(db, on, ids.mu)
    attempts.setUnsure(db, on, ids.mu, true)
    attempts.revealAnswer(db, on, ids.mu)
    expect(attempts.useHint(db, on, ids.mu)).toBe(`${HINT}mu`)
  })

  it('point pictures at the right quiz in a practice set', () => {
    const { db, moduleId, ids } = setup()
    db.prepare('UPDATE questions SET hint = ? WHERE id = ?').run('See ![a](pic.svg)', ids.si)
    attempts.setHintsOn(db, true)
    const set = startSet(db, { moduleId, quizId: null, kind: 'review', count: 5, topics: [], sources: [], traps: [], weightWeak: false, practice: false, showPace: false, replaceInProgress: true })
    const version = db.prepare('SELECT quiz_version_id FROM questions WHERE id = ?').pluck().get(ids.si) as number
    expect(attempts.useHint(db, set, ids.si)).toBe(`See ![a](<v${version}/pic.svg>)`)
    expect(inSession(db, set, ids.si).hint).toBe(`See ![a](<v${version}/pic.svg>)`)
  })

  it('a right answer with a hint keeps the mark and the level', () => {
    const { db, quizId, moduleId, ids } = setup()
    const take = (hint: boolean): number => {
      const id = start(db, quizId, { hints: true })
      if (hint) attempts.useHint(db, id, ids.si)
      answer(db, id, ids.si)
      attempts.submitAttempt(db, id)
      return id
    }
    take(false)
    const id = take(true)
    expect(inResult(db, id, ids.si)).toMatchObject({ marksAwarded: 1, isCorrect: true, hintUsed: true, hint: `${HINT}si`, strength: { level: 1 } })
    const h = historyByKey(db, moduleId).get('si')!
    expect(h.map((x) => !!x.hinted)).toEqual([false, true])
    take(false)
    expect(strengthOf(historyByKey(db, moduleId).get('si')!)!.level).toBe(2)
  })

  it('a wrong answer with a hint still goes to weak', () => {
    const entry = (isCorrect: boolean, awarded: number, hinted = false): QuestionHistoryEntry => ({ attemptId: 1, at: '2026-12-01T00:00:00Z', awarded, marks: 2, isCorrect, hinted })
    const right = [entry(true, 2), entry(true, 2)]
    expect(strengthOf([...right, entry(false, 0, true)])!.level).toBe(0)
    expect(strengthOf([...right, entry(false, 1, true)])!.level).toBe(1)
    expect(strengthOf([...right, entry(true, 2, true)])!.level).toBe(2)
    // Seen, but not known yet.
    expect(strengthOf([entry(true, 2, true)])).toMatchObject({ level: 0, lastFailedAt: null })
  })

  it('results never send a hint that was not asked for', () => {
    const { db, quizId } = setup()
    for (const hints of [false, true]) {
      const id = start(db, quizId, { hints })
      attempts.submitAttempt(db, id)
      expect(JSON.stringify(attempts.getResult(db, id))).not.toContain(HINT)
    }
  })

  it('the quiz page knows how many questions have one', () => {
    const { db, quizId } = setup()
    expect(quizDetail(db, quizId).version.hintCount).toBe(4)
  })
})

describe('"I don\'t know"', () => {
  it('clears the answer, scores 0 and is recorded, for every type', () => {
    const { db, quizId, moduleId, ids } = setup()
    const id = start(db, quizId)
    for (const k of KEYS) {
      answer(db, id, ids[k])
      attempts.setUnsure(db, id, ids[k], true)
      expect(inSession(db, id, ids[k])).toMatchObject({ unsure: true, selected: [], writtenAnswer: '', working: '' })
    }
    expect(inSession(db, id, ids.ma).matchAnswer).toEqual([null, null])
    attempts.submitAttempt(db, id)
    const r = attempts.getResult(db, id)
    expect(r.attempt).toMatchObject({ marksAwarded: 0, percentage: 0 })
    expect(r.questions.every((q) => q.unsure && !q.answered && !q.isCorrect && q.marksAwarded === 0)).toBe(true)
    // Nothing left for Claude or the student to mark.
    expect(r.needsMarking).toBe(0)
    expect(attempts.unmarkedWritten(db, id)).toEqual([])
    expect(attempts.attemptsNeedingMarking(db)).toEqual([])
    const h = historyByKey(db, moduleId)
    for (const k of KEYS) {
      expect(h.get(k)).toMatchObject([{ unsure: true, isCorrect: false }])
      expect(strengthOf(h.get(k)!)!.level).toBe(0)
    }
  })

  it('shows the answer at once and scores 0 with feedback after each question', () => {
    const { db, quizId, ids } = setup()
    const id = start(db, quizId, { feedback: 'each', aiMarking: true })
    for (const k of KEYS) {
      answer(db, id, ids[k])
      attempts.setUnsure(db, id, ids[k], true)
      const fb = attempts.revealAnswer(db, id, ids[k])
      expect(fb).toMatchObject({ isCorrect: false, marksAwarded: 0 })
      if (fb.written) expect(fb.written.marking).not.toBeNull()
    }
    attempts.submitAttempt(db, id)
    expect(attempts.getResult(db, id)).toMatchObject({ needsMarking: 0, attempt: { marksAwarded: 0 } })
  })

  it('is cleared by answering after it, or pressing it again', () => {
    const { db, quizId, ids } = setup()
    const id = start(db, quizId)
    for (const k of KEYS) {
      attempts.setUnsure(db, id, ids[k], true)
      answer(db, id, ids[k])
      expect(inSession(db, id, ids[k]).unsure).toBe(false)
    }
    attempts.setUnsure(db, id, ids.sh, true)
    attempts.saveWorking(db, id, ids.sh, 'Four threes')
    expect(inSession(db, id, ids.sh).unsure).toBe(false)
    attempts.setUnsure(db, id, ids.si, true)
    attempts.setUnsure(db, id, ids.si, false)
    attempts.submitAttempt(db, id)
    // Undone and left alone: a blank, not "I don't know".
    expect(inResult(db, id, ids.si)).toMatchObject({ unsure: false, answered: false, marksAwarded: 0 })
    expect(inResult(db, id, ids.mu)).toMatchObject({ unsure: false, isCorrect: true })
  })

  it("a revealed question can't change", () => {
    const { db, quizId, ids } = setup()
    const id = start(db, quizId, { feedback: 'each' })
    answer(db, id, ids.si)
    attempts.revealAnswer(db, id, ids.si)
    expect(() => attempts.setUnsure(db, id, ids.si, true)).toThrow(/already checked/)
    attempts.setUnsure(db, id, ids.mu, true)
    attempts.revealAnswer(db, id, ids.mu)
    expect(() => attempts.setUnsure(db, id, ids.mu, false)).toThrow(/already checked/)
    expect(() => answer(db, id, ids.mu)).toThrow(/already checked/)
    attempts.submitAttempt(db, id)
    expect(inResult(db, id, ids.si)).toMatchObject({ unsure: false, isCorrect: true })
    expect(() => attempts.setUnsure(db, id, ids.ma, true)).toThrow(/finished/)
  })
})

describe('traps', () => {
  it('"I don\'t know" is not falling for a trap; a wrong answer is', () => {
    const { db, quizId, moduleId, ids } = setup()
    db.prepare(`UPDATE questions SET traps_json = '["sign error"]' WHERE qkey IN ('si', 'mu')`).run()
    const traps = () => brief(db, { moduleId, quizIds: [quizId], attemptId: null, answers: 'all', topics: [], maxSlides: 10, practice: false }).stats.traps
    const take = (wrong: boolean): number => {
      const id = start(db, quizId)
      attempts.setUnsure(db, id, ids.si, true)
      if (wrong) answer(db, id, ids.mu, false)
      else answer(db, id, ids.mu)
      attempts.submitAttempt(db, id)
      return id
    }
    expect(attempts.getResult(db, take(false)).traps).toEqual([])
    expect(studyOverview(db, moduleId).traps).toEqual([])
    expect(traps()).toEqual([])
    expect(attempts.getResult(db, take(true)).traps).toEqual([{ trap: 'sign error', here: 1, total: 1 }])
    expect(traps()).toEqual([{ trap: 'sign error', count: 1 }])
  })
})

describe('what Claude and exports are told', () => {
  function finished() {
    const s = setup()
    const id = start(s.db, s.quizId, { hints: true })
    attempts.setUnsure(s.db, id, s.ids.si, true)
    attempts.useHint(s.db, id, s.ids.mu)
    answer(s.db, id, s.ids.mu, false)
    answer(s.db, id, s.ids.ma, false)
    attempts.submitAttempt(s.db, id)
    return { ...s, id }
  }

  it("the mistake brief says the student didn't know", () => {
    const { db, id, ids } = finished()
    const unsure = mistakeBrief(db, id, ids.si)
    expect(unsure.student_answer).toMatchObject({ answered: false, said_i_dont_know: true })
    expect(String(unsure.rules)).toMatch(/from scratch/)
    const wrong = mistakeBrief(db, id, ids.mu)
    expect(wrong.student_answer).toMatchObject({ used_a_hint: true })
    expect(String(wrong.rules)).not.toMatch(/from scratch/)
    expect(mistakeBrief(db, id, ids.ma).student_answer).not.toHaveProperty('used_a_hint')
  })

  it('so do the study pack brief and get_attempt', async () => {
    const { db, id, moduleId } = finished()
    const b = JSON.stringify(brief(db, { moduleId, quizIds: [], attemptId: id, answers: 'latest', topics: [], maxSlides: 10, practice: false }))
    expect(b).toMatch(/I don't know/)
    expect(b.match(/used_a_hint/g)).toHaveLength(1)
    writePermissions(db, { progress: true })
    const r = await callTool({ db, dataDir: '', client: 'Claude' }, 'get_attempt', { attempt_id: id })
    const qs = JSON.parse(r.text).questions as Record<string, unknown>[]
    expect(qs[0]).toMatchObject({ said_i_dont_know: true })
    expect(qs[1]).toMatchObject({ used_a_hint: true })
    expect(qs[2]).not.toHaveProperty('said_i_dont_know')
    expect(qs[2]).not.toHaveProperty('used_a_hint')
  })

  it('exports have a column for each', () => {
    const { db, id } = finished()
    const rows = answerRows(db, [id])
    expect(rows.map((r) => [r.hint_used, r.dont_know])).toEqual([[false, true], [true, false], [false, false], [false, false], [false, false]])
    const lines = formatAnswers(rows, 'csv').trim().split(/\r?\n/)
    expect(lines[0]).toMatch(/time_seconds,hint_used,dont_know$/)
    expect(lines[1]).toMatch(/,no,yes$/)
    expect(lines[2]).toMatch(/,yes,no$/)
  })
})
