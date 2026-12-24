import { afterEach, describe, expect, it, vi } from 'vitest'
import { MAX_TICK_SECONDS } from '../../src/shared/api'
import * as attempts from '../../src/main/services/attempts'
import { createModule } from '../../src/main/services/modules'
import { remember } from '../../src/main/sync/refind'
import { quizTitled, titleFor } from '../../src/renderer/src/lib/importTitle'
import { sendSeconds, TypedSaves } from '../../src/renderer/src/lib/saves'
import { freshDb, seedQuiz } from './helpers'

describe('typed answers', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('are saved before the attempt is submitted, however soon after the last key', async () => {
    vi.useFakeTimers()
    const { db } = freshDb()
    const { quizId } = seedQuiz(db, 'question,type,correct\nTwo?,short,2')
    const id = attempts.startAttempt(db, {
      quizId,
      settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
      practiceFromAttemptId: null,
      replaceInProgress: false
    })
    const q = attempts.getSession(db, id).questions[0]
    const saves = new TypedSaves()
    const type = (text: string): void => saves.queue('answer', async () => attempts.saveWritten(db, id, q.id, text), 500)
    type('1')
    type('2')
    await saves.flush()
    attempts.submitAttempt(db, id)
    expect(attempts.getResult(db, id).questions[0]).toMatchObject({ writtenAnswer: '2', isCorrect: true })
  })

  it('waits for a save already on its way, and saves each box once', async () => {
    vi.useFakeTimers()
    const saves = new TypedSaves()
    const done: string[] = []
    let finish = (): void => undefined
    saves.queue('a', () => new Promise((r) => (finish = () => (done.push('a'), r()))), 10)
    saves.queue('b', () => Promise.reject(new Error('disk')), 1000)
    vi.advanceTimersByTime(20)
    let flushed = false
    const f = saves.flush().then(() => (flushed = true))
    await Promise.resolve()
    expect(flushed).toBe(false)
    finish()
    await f
    vi.advanceTimersByTime(5000)
    expect(done).toEqual(['a'])
  })
})

describe('active time', () => {
  it('goes in ticks the app accepts, keeping what could not be sent', async () => {
    const sent: number[] = []
    expect(await sendSeconds(75, async (n) => sent.push(n))).toBe(0)
    expect(sent).toEqual([30, 30, 15])
    expect(Math.max(...sent)).toBeLessThanOrEqual(MAX_TICK_SECONDS)
    let calls = 0
    const once = async (): Promise<void> => {
      if (calls++) throw new Error('busy')
    }
    expect(await sendSeconds(75, once)).toBe(45)
  })
})

describe('the title offered for a new quiz', () => {
  const quizzes = [
    { quizId: 1, title: 'Lecture 3 - Sets' },
    { quizId: 2, title: 'lecture 3 - sets' }
  ]
  it('is the quiz the AI wrote for, so it is saved as its next version', () => {
    const file = { filename: 'Lecture 3 - Sets.csv' }
    const ai = { filename: file.filename, title: 'Set theory' }
    const title = titleFor(file, 'Lecture 3 Sets', ai, quizzes[1])
    expect(title).toBe('lecture 3 - sets')
    expect(quizTitled(quizzes, title, 2)?.quizId).toBe(2)
    expect(titleFor(file, 'Lecture 3 Sets', ai, null)).toBe('Set theory')
    expect(titleFor({ filename: 'other.csv' }, 'Other', ai, quizzes[1])).toBe('Other')
    expect(quizTitled(quizzes, ' LECTURE 3 - Sets ', null)?.quizId).toBe(1)
    expect(quizTitled(quizzes, 'New', 1)).toBeNull()
  })
})

describe('finding a module again after a sync', () => {
  it('goes by its uid when the new copy numbers it differently', () => {
    const { db: before } = freshDb()
    const { db: after } = freshDb()
    const make = (db: typeof before, name: string) => createModule(db, { name, code: null, colour: 'teal', description: null }).id
    const id = make(before, 'Logic')
    make(after, 'Another')
    const moved = make(after, 'Logic')
    after.prepare('UPDATE modules SET uid = ? WHERE id = ?').run(before.prepare('SELECT uid FROM modules WHERE id = ?').pluck().get(id), moved)
    expect(moved).not.toBe(id)
    expect(remember(before, 'modules', id)(after)).toBe(moved)
    expect(remember(before, 'modules', null)(after)).toBeNull()
  })
})
