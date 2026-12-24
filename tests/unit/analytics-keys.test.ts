import { describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import { dashboard, missedQuestions, quizTiming, topicStats, topicTime } from '../../src/main/services/analytics'
import * as attempts from '../../src/main/services/attempts'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { createAttempt } from '../../src/main/services/attempts'
import { bankQuiz } from '../../src/main/services/study'
import { freshDb } from './helpers'

const SETTINGS = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const
const HEAD = 'id,question,option_a,option_b,type,correct,topic'

function setup() {
  const { db } = freshDb()
  const moduleId = createModule(db, { name: 'M', code: null, colour: 'teal', description: null }).id
  const add = (title: string, text: string, target: number | null = null) =>
    commitImport(db, { moduleId, filename: 'q.csv', text, title, mode: target ? 'version' : 'new', targetQuizId: target }).quizId
  return { db, moduleId, add }
}

/** Finish a quiz, choosing the nth option of each question, spending the given seconds on each. */
function take(db: DB, quizId: number, picks: (number | string)[], at: string, seconds = 10): number {
  const id = attempts.startAttempt(db, { quizId, settings: { ...SETTINGS }, practiceFromAttemptId: null, replaceInProgress: true })
  attempts.getSession(db, id).questions.forEach((q, i) => {
    const p = picks[i]
    if (typeof p === 'string') attempts.saveWritten(db, id, q.id, p)
    else attempts.saveAnswer(db, { attemptId: id, questionId: q.id, selected: [q.options[p].id] })
    attempts.tick(db, { attemptId: id, questionId: q.id, seconds: seconds * (i + 1), position: i })
  })
  attempts.submitAttempt(db, id, at)
  return id
}

describe('statistics follow a question by its id, not its wording', () => {
  it('adds up a question reworded in a new version, or used in another quiz of the module', () => {
    const { db, moduleId, add } = setup()
    const a = add('A', `${HEAD}\nq1,Old wording,x,y,single,A,T`)
    take(db, a, [1], '2026-01-01T10:00:00.000Z')
    add('A', `${HEAD}\nq1,New wording,x,y,single,A,T`, a)
    take(db, a, [1], '2026-01-02T10:00:00.000Z')
    const b = add('B', `${HEAD}\nq1,In another quiz,x,y,single,A,T`)
    take(db, b, [0], '2026-01-01T12:00:00.000Z')
    // One question, worded as it was when last answered.
    expect(missedQuestions(db, moduleId)).toEqual([{ quizId: a, quizTitle: 'A', moduleName: 'M', prompt: 'New wording', topic: 'T', seen: 3, missed: 2 }])
    expect(quizTiming(db, a).questions).toMatchObject([{ prompt: 'New wording', seen: 2, perQuestion: 10, accuracy: 0 }])
  })

  it('keeps two questions with the same wording apart', () => {
    const { db, moduleId, add } = setup()
    const a = add('A', `${HEAD}\nq1,What is shown?,x,y,single,A,T\nq2,What is shown?,p,q,single,A,T`)
    take(db, a, [0, 1], '2026-01-01T10:00:00.000Z')
    expect(missedQuestions(db, moduleId)).toMatchObject([{ seen: 1, missed: 1 }])
    expect(quizTiming(db, a).questions).toMatchObject([
      { seen: 1, perQuestion: 10, accuracy: 100 },
      { seen: 1, perQuestion: 20, accuracy: 0 }
    ])
  })
})

describe('statistics and written answers', () => {
  const MIXED = `question,option_a,option_b,type,correct,marks,topic,model_answer,mark_scheme
Pick,x,y,single,A,1,Choice,,
Explain,,,written,,2,Writing,Because,[2] Because
Type,,,short,7,1,Typing,,`

  it('does not count an answer waiting for marks as wrong', () => {
    const { db, moduleId, add } = setup()
    const a = add('A', MIXED)
    const id = take(db, a, [0, 'My answer', '7'], '2026-01-01T10:00:00.000Z')
    expect(missedQuestions(db, moduleId)).toEqual([])
    expect(topicStats(db, moduleId).map((t) => t.topic).sort()).toEqual(['Choice', 'Typing'])
    expect(topicTime(db, moduleId).map((t) => t.topic).sort()).toEqual(['Choice', 'Typing'])
    expect(quizTiming(db, a).questions[1]).toMatchObject({ seen: 1, perQuestion: 20, accuracy: null })
    expect(dashboard(db, null, 'all').patterns.types.map((t) => t.type).sort()).toEqual(['short', 'single'])
    expect(attempts.getResult(db, id).topicHistory.find((t) => t.topic === 'Writing')!.attempts).toEqual([])
  })

  it('counts typed answers as answered', () => {
    const { db, add } = setup()
    take(db, add('A', MIXED), [0, 'My answer', '7'], '2026-01-01T10:00:00.000Z')
    expect(dashboard(db, null, 'all').totals.questionsAnswered).toBe(3)
  })
})

describe('groups in a practice set', () => {
  const group = (p: string): string => `id,question,option_a,option_b,type,correct,topic,group,group_stem
${p}1,${p}1,x,y,single,A,T,t,Stem ${p}
${p}2,${p}2,x,y,single,A,T,t,`

  it('keeps groups of the same name from two quizzes apart, and whole when retried', () => {
    const { db, moduleId, add } = setup()
    add('A', group('a'))
    add('B', group('b'))
    const bank = bankQuiz(db, moduleId)
    const questionIds = db.prepare('SELECT id FROM questions ORDER BY id').pluck().all() as number[]
    const id = createAttempt(db, { ...bank, isPractice: true, parentId: null, settings: { ...SETTINGS }, questionIds, replaceInProgress: false })
    const groups = attempts.getSession(db, id).questions.map((q) => q.group!)
    expect(groups.map((g) => [g.stem, g.index, g.size])).toEqual([['Stem a', 1, 2], ['Stem a', 2, 2], ['Stem b', 1, 2], ['Stem b', 2, 2]])
    expect(new Set(groups.map((g) => g.key)).size).toBe(2)
    attempts.submitAttempt(db, id)
    const retry = attempts.startAttempt(db, { quizId: bank.quizId, settings: { ...SETTINGS }, practiceFromAttemptId: id, replaceInProgress: false })
    expect(attempts.getSession(db, retry).questions.map((q) => q.prompt)).toEqual(['a1', 'a2', 'b1', 'b2'])
  })
})
