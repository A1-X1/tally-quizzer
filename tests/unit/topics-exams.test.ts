import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase, type DB } from '../../src/main/db/connection'
import * as attempts from '../../src/main/services/attempts'
import { countdown, daysLeft, listExams, setExam } from '../../src/main/services/exams'
import { archiveModule, createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { readModuleSettings, setModuleSettings } from '../../src/main/services/quizSettings'
import { startSet, studyOverview } from '../../src/main/services/study'
import { topicMap } from '../../src/main/services/topics'
import { mergeInto } from '../../src/main/sync/merge'
import { tileBand } from '../../src/shared/topics'
import { daysText, fmtExamDate, minutesText, toGoText } from '../../src/renderer/src/lib/exams'
import { freshDb, tmpDir } from './helpers'

const newModule = (db: DB, name: string): number => createModule(db, { name, code: null, colour: 'cobalt', description: null }).id

/** A quiz of yes/no questions (yes is right), each `id:topic`. */
function quiz(db: DB, moduleId: number, title: string, qs: string[]): number {
  const rows = qs.map((q) => {
    const [id, topic] = q.split(':')
    return `${id},Question ${id},yes,no,single,A,${topic}`
  })
  const text = ['id,question,option_a,option_b,type,correct,topic', ...rows].join('\n')
  return commitImport(db, { moduleId, filename: 'q.csv', text, title, mode: 'new', targetQuizId: null }).quizId
}

/** Take a quiz, getting `wrong` wrong and leaving `blank` out, with `seconds` on each question. */
function take(db: DB, quizId: number, at: string, o: { wrong?: string[]; blank?: string[]; seconds?: number | number[] } = {}): void {
  const attemptId = attempts.startAttempt(db, {
    quizId,
    settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
    practiceFromAttemptId: null,
    replaceInProgress: true
  })
  attempts.getSession(db, attemptId).questions.forEach((q, i) => {
    const key = db.prepare('SELECT qkey FROM questions WHERE id = ?').pluck().get(q.id) as string
    if (!o.blank?.includes(key)) attempts.saveAnswer(db, { attemptId, questionId: q.id, selected: [q.options[o.wrong?.includes(key) ? 1 : 0].id] })
    const s = Array.isArray(o.seconds) ? o.seconds[i] : (o.seconds ?? 0)
    db.prepare('UPDATE responses SET time_spent_seconds = ? WHERE attempt_id = ? AND question_id = ?').run(s, attemptId, q.id)
  })
  attempts.submitAttempt(db, attemptId, at)
}

const DAY1 = '2026-12-01T10:00:00.000Z'
const DAY2 = '2026-12-02T10:00:00.000Z'
const DAY3 = '2026-12-03T10:00:00.000Z'

describe('topic map', () => {
  it('tiles count each question once by id and merge topic spellings', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    quiz(db, m, 'One', ['a:Sets', 'b:sets', 'c:Logic'])
    quiz(db, m, 'Two', ['a:Sets', 'd:SETS'])
    expect(topicMap(db, m).map((t) => [t.topic, t.questions])).toEqual([
      ['sets', 3], // the spelling the Study panel shows
      ['Logic', 1]
    ])
    expect(studyOverview(db, m).topics.map((t) => t.topic)).toEqual(['sets', 'Logic'])
  })

  it('uses the spelling in the module settings', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    quiz(db, m, 'One', ['a:sets'])
    setModuleSettings(db, m, { topics: ['Sets', 'Nothing on this'] })
    // A listed topic without questions has nothing to practise, so it gets no tile.
    expect(topicMap(db, m).map((t) => t.topic)).toEqual(['Sets'])
  })

  it('weakest tile first, unseen after, secure last', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['s:Secure', 'l:Learning', 'w:Weak', 'w2:Weaker', 'w3:Weaker', 'w4:Weak'])
    quiz(db, m, 'Two', ['u:Unseen'])
    take(db, q, DAY1, { wrong: ['l', 'w', 'w2', 'w3'] })
    take(db, q, DAY2, { wrong: ['w', 'w2', 'w3'] })
    take(db, q, DAY3, { wrong: ['w', 'w2', 'w3'] })
    const tiles = topicMap(db, m)
    expect(tiles.map((t) => t.topic)).toEqual(['Weaker', 'Weak', 'Learning', 'Unseen', 'Secure'])
    expect(tiles[1]).toEqual({ topic: 'Weak', questions: 2, weak: 1, learning: 0, secure: 1, unseen: 0, percentage: 50 })
    expect(tiles[3].percentage).toBeNull()
  })

  it('agrees with the Study panel, and puts questions without a topic in one tile at the end', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['a:Sets', 'b:Logic', 'c:', 'd:'])
    quiz(db, m, 'Two', ['e:Logic'])
    take(db, q, DAY1, { wrong: ['a', 'c'] })
    const tiles = topicMap(db, m)
    expect(tiles.map((t) => t.topic)).toEqual(['Sets', 'Logic', ''])
    expect(tiles[2]).toMatchObject({ questions: 2, weak: 1, learning: 1 })
    const total = { weak: 0, learning: 0, secure: 0, unseen: 0 }
    for (const t of tiles) for (const k of ['weak', 'learning', 'secure', 'unseen'] as const) total[k] += t[k]
    const study = studyOverview(db, m)
    expect(total).toEqual(study.strength)
    for (const t of study.topics) expect(tiles.find((x) => x.topic === t.topic)).toMatchObject({ questions: t.questions, percentage: t.percentage })
  })

  it('is empty without questions, and refuses a module that has gone', () => {
    const { db } = freshDb()
    expect(topicMap(db, newModule(db, 'M'))).toEqual([])
    expect(() => topicMap(db, 999)).toThrow(/no longer exists/)
  })

  it('a tile starts a set of that topic, whatever its spelling in each quiz', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    quiz(db, m, 'One', ['a:Sets', 'b:sets', 'c:Logic'])
    const topic = topicMap(db, m).find((t) => t.questions === 2)!.topic
    const id = startSet(db, { moduleId: m, quizId: null, kind: 'review', count: 20, topics: [topic], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: false })
    expect(attempts.getSession(db, id).questions.map((q) => q.prompt)).toEqual(['Question a', 'Question b'])
  })

  it('names a state for the whole topic', () => {
    const band = (weak: number, learning: number, secure: number, unseen: number): string =>
      tileBand({ questions: weak + learning + secure + unseen, weak, learning, secure, unseen })
    expect(band(0, 0, 0, 4)).toBe('unseen')
    expect(band(0, 0, 4, 0)).toBe('secure')
    expect(band(0, 0, 4, 1)).toBe('learning') // one not seen: not secure yet
    expect(band(1, 0, 0, 9)).toBe('weak') // judged on what has been answered
    expect(band(2, 1, 1, 0)).toBe('weak')
    expect(band(1, 1, 8, 0)).toBe('learning')
  })
})

describe('exam countdown', () => {
  const TZ = process.env.TZ
  afterEach(() => {
    if (TZ === undefined) delete process.env.TZ
    else process.env.TZ = TZ
  })

  it('daysLeft is 0 all day on the day, 1 the evening before, and right across a clock change', () => {
    // London goes forward on 28 March 2027 and back on 31 October; Auckland and Honolulu are far from UTC.
    for (const zone of ['Europe/London', 'Pacific/Auckland', 'Pacific/Honolulu']) {
      process.env.TZ = zone
      expect(daysLeft('2027-01-15', new Date(2027, 0, 15, 0, 0, 1))).toBe(0)
      expect(daysLeft('2027-01-15', new Date(2027, 0, 15, 23, 59, 59))).toBe(0)
      expect(daysLeft('2027-01-15', new Date(2027, 0, 14, 23, 59))).toBe(1)
      expect(daysLeft('2027-01-15', new Date(2027, 0, 16, 0, 0))).toBe(-1)
      expect(daysLeft('2027-03-29', new Date(2027, 2, 27, 23, 30))).toBe(2)
      expect(daysLeft('2027-03-29', new Date(2027, 2, 28, 0, 30))).toBe(1)
      expect(daysLeft('2027-11-01', new Date(2027, 9, 31, 0, 30))).toBe(1)
      expect(daysLeft('2027-11-01', new Date(2027, 9, 30, 23, 30))).toBe(2)
    }
    process.env.TZ = 'Europe/London'
    expect(new Date(2027, 6, 1).getTimezoneOffset()).toBe(-60) // the zone really changed
  })

  const NOW = new Date(2026, 11, 10, 9)

  it("time to go uses the median time of the module's own answers", () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['a:S', 'b:S', 'c:S', 'd:S', 'e:S', 'f:S'])
    const other = quiz(db, newModule(db, 'Other'), 'Other', ['a:S', 'b:S', 'c:S', 'd:S', 'e:S'])
    take(db, other, DAY1, { seconds: 1000 })
    // The blank one's 1 second and the one left open for an hour don't set the pace.
    take(db, q, DAY1, { blank: ['f'], seconds: [20, 30, 40, 50, 3600, 1] })
    setExam(db, m, '2026-12-22', NOW)
    expect(countdown(db, m, NOW)).toEqual({
      moduleId: m, moduleName: 'M', moduleColour: 'cobalt', date: '2026-12-22', daysLeft: 12, questions: 6, toGo: 6, seconds: 240
    })
  })

  it('quick "I don\'t know" presses don\'t set the pace', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['a:S', 'b:S', 'c:S', 'd:S', 'e:S', 'f:S', 'g:S', 'h:S'])
    take(db, q, DAY1, { seconds: [40, 40, 40, 40, 40, 1, 1, 1] })
    db.prepare('UPDATE responses SET unsure = 1 WHERE time_spent_seconds = 1').run()
    db.prepare('UPDATE responses SET time_spent_seconds = 60 WHERE id IN (SELECT id FROM responses WHERE unsure = 0 LIMIT 3)').run()
    setExam(db, m, '2026-12-22', NOW)
    const c = countdown(db, m, NOW)!
    expect(c.seconds).toBe(60 * c.toGo)
  })

  it('no estimate under 5 timed answers', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['a:S', 'b:S', 'c:S', 'd:S', 'e:S'])
    setExam(db, m, '2026-12-22', NOW)
    take(db, q, DAY1, { seconds: [20, 30, 40, 50, 0] })
    expect(countdown(db, m, NOW)!.seconds).toBeNull()
    take(db, q, DAY2, { seconds: [20, 30, 40, 50, 0] })
    expect(countdown(db, m, NOW)!.seconds).toBe(5 * 35) // even number of answers: the middle two
  })

  it('what is left agrees with the Study panel, and is nothing once all are secure', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    const q = quiz(db, m, 'One', ['a:S', 'b:', 'c:L'])
    setExam(db, m, '2026-12-22', NOW)
    for (const d of [DAY1, DAY2]) take(db, q, d, { seconds: 30 })
    take(db, q, DAY3, { wrong: ['c'], seconds: 30 })
    const s = studyOverview(db, m)
    expect(countdown(db, m, NOW)).toMatchObject({ questions: s.questions, toGo: s.questions - s.strength.secure, seconds: 30 })
    for (const d of ['2026-12-04', '2026-12-05', '2026-12-06']) take(db, q, `${d}T10:00:00.000Z`, { seconds: 30 })
    expect(countdown(db, m, NOW)).toMatchObject({ toGo: 0, seconds: 0 })
  })

  it('passed exams leave the list after the day, archived modules are left out, soonest first', () => {
    const { db } = freshDb()
    const [late, soon, gone, none] = ['Late', 'Soon', 'Gone', 'None'].map((n) => newModule(db, n))
    setExam(db, late, '2027-01-20', NOW)
    setExam(db, soon, '2026-12-22', NOW)
    setExam(db, gone, '2026-12-12', NOW)
    archiveModule(db, gone, true)
    expect(listExams(db, NOW).map((e) => e.moduleName)).toEqual(['Soon', 'Late'])
    expect(listExams(db, new Date(2026, 11, 22, 23, 59)).map((e) => [e.moduleName, e.daysLeft])).toEqual([['Soon', 0], ['Late', 29]])
    const after = new Date(2026, 11, 23, 0, 0)
    expect(listExams(db, after).map((e) => e.moduleName)).toEqual(['Late'])
    // The module page still says when it was.
    expect(countdown(db, soon, after)!.daysLeft).toBe(-1)
    expect(countdown(db, none, NOW)).toBeNull()
  })

  it('setting, changing and removing the date keeps the topics; a past or unreal date is refused', () => {
    const { db } = freshDb()
    const m = newModule(db, 'M')
    setModuleSettings(db, m, { topics: ['Sets'] })
    expect(setExam(db, m, '2026-12-10', NOW)!.daysLeft).toBe(0) // today is fine
    expect(setExam(db, m, '2026-12-22', NOW)!.daysLeft).toBe(12)
    expect(() => setExam(db, m, '2026-12-09', NOW)).toThrow(/This date has passed/)
    expect(() => setExam(db, m, '2027-02-30', NOW)).toThrow(/Choose a date/)
    expect(readModuleSettings(db, m)).toEqual({ topics: ['Sets'], examDate: '2026-12-22', examSetAt: NOW.toISOString() })
    expect(setExam(db, m, null, NOW)).toBeNull()
    expect(readModuleSettings(db, m)).toEqual({ topics: ['Sets'], examDate: null, examSetAt: NOW.toISOString() })
    expect(() => setExam(db, 999, null, NOW)).toThrow(/no longer exists/)
  })
})

describe('exam dates when two computers are combined', () => {
  it("takes the other side's date only when this one has none, and keeps this one's topics", async () => {
    const { db: home } = freshDb()
    const [a, b, c] = ['A', 'B', 'C'].map((n) => newModule(home, n))
    setModuleSettings(home, a, { topics: ['Sets'] })
    const file = path.join(tmpDir(), 'userdata.sqlite')
    await home.backup(file)
    const laptop = openDatabase(file)
    setModuleSettings(laptop, a, { topics: ['Other'], examDate: '2027-01-15' })
    setModuleSettings(laptop, b, { topics: [], examDate: '2027-01-16' })
    setModuleSettings(home, b, { topics: [], examDate: '2027-02-01' })
    setModuleSettings(home, c, { topics: [], examDate: '2027-03-01' })
    mergeInto(home, laptop)
    expect(readModuleSettings(home, a)).toEqual({ topics: ['Sets'], examDate: '2027-01-15' })
    expect(readModuleSettings(home, b).examDate).toBe('2027-02-01')
    expect(readModuleSettings(home, c).examDate).toBe('2027-03-01')
  })
})

describe('exam wording', () => {
  it('says how long is left', () => {
    expect([12, 1, 0, -1, -9].map(daysText)).toEqual(['12 days left', '1 day left', 'Today', 'Passed', 'Passed'])
  })
  it('rounds the time to something sayable', () => {
    expect([20, 60, 150, 2400, 3500, 3600, 4700, 7200].map(minutesText)).toEqual([
      '1 minute', '1 minute', '3 minutes', '40 minutes', '1 hour', '1 hour', '1 hour 20 minutes', '2 hours'
    ])
  })
  it('says what is left to learn', () => {
    const t = (questions: number, toGo: number, seconds: number | null): string => toGoText({ questions, toGo, seconds })
    expect(t(80, 34, 2400)).toBe("34 of 80 questions aren't secure yet, about 40 minutes to go through at your pace.")
    expect(t(80, 1, null)).toBe("1 of 80 questions isn't secure yet.")
    expect(t(80, 80, null)).toBe('None of the 80 questions are secure yet.')
    expect(t(1, 1, null)).toBe("The only question isn't secure yet.")
    expect(t(80, 0, 0)).toBe('All 80 questions are secure.')
    expect(t(1, 0, 0)).toBe('The only question is secure.')
    expect(t(0, 0, null)).toBe('No questions in this module yet.')
  })
  it('shows the calendar date itself in any time zone', () => {
    const before = process.env.TZ
    for (const zone of ['Pacific/Honolulu', 'Pacific/Auckland', 'UTC']) {
      process.env.TZ = zone
      expect(fmtExamDate('2027-01-15')).toMatch(/15/)
    }
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  })
})
