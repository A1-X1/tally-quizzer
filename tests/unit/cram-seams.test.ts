import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DB } from '../../src/main/db/connection'

// Cram where it meets the rest of Tally: the channel the quiz page submits through, clocks that
// change, and modules with thousands of questions.

const channels = vi.hoisted(() => new Map<string, (event: unknown, payload: unknown) => Promise<{ ok: boolean; data?: unknown; error?: string }>>())
vi.mock('electron', () => {
  const app = { getPath: () => '/nowhere', getVersion: () => '0.0.0', isPackaged: true, on: () => undefined }
  return {
    app,
    ipcMain: { handle: (name: string, fn: never) => channels.set(name, fn) },
    BrowserWindow: { getAllWindows: () => [] },
    nativeTheme: { on: () => undefined },
    protocol: {}, session: {}, shell: {}, dialog: {}, clipboard: {}, net: {}, screen: {}, safeStorage: {}, powerMonitor: {}
  }
})
vi.mock('../../src/main/updates', () => ({ checkForUpdates: vi.fn(), installUpdate: vi.fn(), isOfferedDownload: vi.fn(), startInAppUpdate: vi.fn(), updateProgress: vi.fn(), hardenUpdaterSession: vi.fn(), isAllowedUpdateRequest: vi.fn() }))

import { ctx } from '../../src/main/context'
import { registerIpc } from '../../src/main/ipc'
import * as attempts from '../../src/main/services/attempts'
import { cramStatus, nextRound, startCram } from '../../src/main/services/cram'
import { countdown, setExam } from '../../src/main/services/exams'
import * as analytics from '../../src/main/services/analytics'
import { answerRows } from '../../src/main/services/exportData'
import { mergeInto } from '../../src/main/sync/merge'
import { retrySettings } from '../../src/shared/cram'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { studyOverview } from '../../src/main/services/study'
import { topicMap } from '../../src/main/services/topics'
import { freshDb } from './helpers'

registerIpc()

describe('cram seams', () => {
  let db: DB
  let dir: string
  let moduleId: number
  beforeEach(() => {
    ;({ db, dir } = freshDb())
    ctx.db = db
    ctx.dataDir = dir
    moduleId = createModule(db, { name: 'Logic', code: null, colour: 'cobalt', description: null }).id
  })
  afterEach(() => {
    ctx.db = null
    db.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const quiz = (n: number, from = 0): void => {
    const rows = Array.from({ length: n }, (_, i) => `q${from + i + 1},Question ${from + i + 1},yes,no,single,A,Topic ${i % 40}`)
    commitImport(db, { moduleId, filename: 'q.csv', text: ['id,question,option_a,option_b,type,correct,topic', ...rows].join('\n'), title: `Quiz ${from}`, mode: 'new', targetQuizId: null })
  }
  const call = (name: string, payload: unknown): Promise<{ ok: boolean; data?: unknown; error?: string }> =>
    channels.get(name)!({ senderFrame: { url: 'app://tally/index.html' } }, payload)
  const answer = (id: number, right: boolean): void => {
    for (const q of attempts.getSession(db, id).questions) {
      const yes = q.options.find((o) => (o.text === 'yes') === right)!.id
      attempts.saveAnswer(db, { attemptId: id, questionId: q.id, selected: [yes] })
    }
  }

  it('stopping a round with nothing answered is not an error, so the page can go on', async () => {
    quiz(10)
    const id = startCram(db, { moduleId, minutes: 15, topics: [], replaceInProgress: false })
    expect(await call('attempts:submit', { id })).toEqual({ ok: true, data: null })
    expect(await call('cram:status', { attemptId: id })).toMatchObject({ ok: true, data: { rounds: [], asked: 0, inProgressAttemptId: null } })
  })

  it('a shortened round keeps part answers and working, and reads the same in exports, a retry and on another computer', () => {
    const head = 'id,question,option_a,option_b,option_c,type,correct,topic,group,group_stem,mark_scheme,items'
    const rows = [
      's1,Name it,,,,short,42,Cells,,,[2] adds up,',
      'm1,Match,x,y,z,match,1:A;2:B,Cells,,,,one;two',
      'g1,Part one,yes,no,,single,A,Cells,g,The stem,,',
      'g2,Part two,yes,no,,single,A,Cells,g,,,',
      ...[1, 2, 3, 4].map((i) => `q${i},Question ${i},yes,no,,single,A,Cells,,,,`)
    ]
    const p = commitImport(db, { moduleId, filename: 'q.csv', text: [head, ...rows].join('\n'), title: 'Mixed', mode: 'new', targetQuizId: null })
    expect(p.quizId).toBeGreaterThan(0)
    const id = startCram(db, { moduleId, minutes: null, topics: [], replaceInProgress: false })
    // The other computer has the round as it was before anything was answered.
    const other = freshDb()
    mergeInto(other.db, db)
    const q = (prompt: string) => attempts.getSession(db, id).questions.find((x) => x.prompt === prompt)!
    attempts.saveWorking(db, id, q('Name it').id, '6 times 7')
    attempts.saveMatch(db, { attemptId: id, questionId: q('Match').id, answer: [q('Match').options[0].id, null] })
    attempts.saveAnswer(db, { attemptId: id, questionId: q('Part two').id, selected: [q('Part two').options[0].id] })
    expect(attempts.submitAttempt(db, id)).toBe(true)

    const kept = ['Name it', 'Match', 'Part two']
    const r = attempts.getResult(db, id)
    expect(r.questions.map((x) => x.prompt)).toEqual(kept)
    expect(r.questions[0]).toMatchObject({ working: '6 times 7' })
    expect(r.questions[2].group).toMatchObject({ stem: 'The stem', index: 1, size: 1 })
    expect(r.attempt.marksAvailable).toBe(r.questions.reduce((n, x) => n + x.marks, 0))
    expect(answerRows(db, [id]).map((x) => x.position)).toEqual([1, 2, 3])
    expect(analytics.history(db, { moduleId, quizId: null, from: null, to: null, minScore: null, maxScore: null, includePractice: true })[0]).toMatchObject({ id, questionCount: 3 })

    mergeInto(other.db, db)
    const there = other.db.prepare(`SELECT id FROM attempts WHERE status = 'submitted'`).pluck().get() as number
    expect(attempts.getResult(other.db, there).questions.map((x) => x.prompt)).toEqual(kept)
    expect(cramStatus(other.db, there)).toMatchObject({ asked: 3, inProgressAttemptId: null, more: true })
    other.db.close()
    fs.rmSync(other.dir, { recursive: true, force: true })

    const retry = attempts.startAttempt(db, { quizId: r.attempt.quizId, settings: retrySettings(r.settings), practiceFromAttemptId: id, replaceInProgress: false })
    expect(attempts.getSession(db, retry).questions.map((x) => x.prompt)).toEqual(r.questions.filter((x) => !x.isCorrect).map((x) => x.prompt))
  })

  it('a quiz re-imported mid-session is asked in its new version, and what it no longer has is not asked', () => {
    quiz(10)
    const quizId = db.prepare(`SELECT id FROM quizzes WHERE kind = 'quiz'`).pluck().get() as number
    const r1 = startCram(db, { moduleId, minutes: null, topics: [], replaceInProgress: false })
    const text = ['id,question,option_a,option_b,type,correct,topic', ...[2, 3, 9].map((i) => `q${i},Reworded ${i},yes,no,single,A,T`)].join('\n')
    commitImport(db, { moduleId, filename: 'q.csv', text, title: 'Quiz', mode: 'version', targetQuizId: quizId })
    answer(r1, false)
    attempts.submitAttempt(db, r1)
    const r2 = nextRound(db, r1)
    expect(attempts.getSession(db, r2).questions.map((x) => x.prompt)).toEqual(['Reworded 2', 'Reworded 3', 'Reworded 9'])
    answer(r2, true)
    attempts.submitAttempt(db, r2)
    expect(cramStatus(db, r1)).toMatchObject({ more: false, asked: 9 })
    expect(cramStatus(db, r1).fixed).toHaveLength(2)
    expect(cramStatus(db, r1).stillWeak).toHaveLength(6)
  })

  it('follows the order of the rounds when the computer clock is put back between them', () => {
    quiz(3)
    const r1 = startCram(db, { moduleId, minutes: null, topics: [], replaceInProgress: false })
    answer(r1, false)
    attempts.submitAttempt(db, r1, new Date(Date.now() + 3_600_000).toISOString())
    const r2 = nextRound(db, r1)
    answer(r2, true)
    attempts.submitAttempt(db, r2)
    const s = cramStatus(db, r2)
    expect(s.rounds.map((r) => r.attemptId)).toEqual([r1, r2])
    expect(s.fixed).toHaveLength(3)
    expect(s).toMatchObject({ stillWeak: [], more: false })
  })

  it('the topic map, countdown and Study panel agree, and stay quick with 5,000 questions', () => {
    for (let i = 0; i < 10; i++) quiz(500, i * 500)
    setExam(db, moduleId, '2099-01-01')
    const id = startCram(db, { moduleId, minutes: null, topics: [], replaceInProgress: false })
    answer(id, true)
    attempts.submitAttempt(db, id)
    const t = performance.now()
    const map = topicMap(db, moduleId)
    const study = studyOverview(db, moduleId)
    const exam = countdown(db, moduleId)!
    expect(cramStatus(db, id).more).toBe(true)
    const ms = performance.now() - t
    const sum = (k: 'questions' | 'weak' | 'learning' | 'secure' | 'unseen'): number => map.reduce((n, x) => n + x[k], 0)
    expect(sum('questions')).toBe(study.questions)
    expect(exam.questions).toBe(study.questions)
    expect({ weak: sum('weak'), learning: sum('learning'), secure: sum('secure'), unseen: sum('unseen') }).toEqual(study.strength)
    expect(exam.toGo).toBe(study.questions - study.strength.secure)
    expect(ms).toBeLessThan(2000)
  })
})
