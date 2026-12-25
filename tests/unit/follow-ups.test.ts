import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import * as attempts from '../../src/main/services/attempts'
import { claudeCodeArgs, runClaudeCode } from '../../src/main/claudeCode'
import { followUpPrompt, saveFollowUp, saveMistake } from '../../src/main/services/mistakes'
import { freshDb, seedQuiz } from './helpers'

function wrongAnswer() {
  const { db } = freshDb()
  const { quizId } = seedQuiz(db)
  const attemptId = attempts.startAttempt(db, {
    quizId,
    settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'partial' },
    practiceFromAttemptId: null,
    replaceInProgress: true
  })
  attempts.submitAttempt(db, attemptId)
  const questionId = attempts.getResult(db, attemptId).questions[0].id
  const explain = (why: string) => saveMistake(db, { attemptId, questionId, why, correct: 'The right idea.', tip: '', similarCsv: null, source: 'Claude' })
  const mistake = () => attempts.getResult(db, attemptId).questions[0].mistake
  return { db, attemptId, questionId, explain, mistake }
}

describe('follow-up questions about an explanation', () => {
  it('needs an explanation first, and a question', () => {
    const { db, attemptId, questionId, explain } = wrongAnswer()
    expect(() => followUpPrompt(db, attemptId, questionId, 'Why?')).toThrow(/explain/i)
    explain('You left it blank.')
    expect(() => followUpPrompt(db, attemptId, questionId, '   ')).toThrow(/question/i)
    expect(() => followUpPrompt(db, attemptId, questionId, 'x'.repeat(2001))).toThrow(/shorter/i)
  })

  it('gives Claude the question, the explanation and the conversation so far', () => {
    const { db, attemptId, questionId, explain, mistake } = wrongAnswer()
    explain('You left it blank.')
    saveFollowUp(db, attemptId, questionId, 'What is a premise?', 'A starting statement, $p$.')
    const p = followUpPrompt(db, attemptId, questionId, 'And a conclusion?')
    expect(p).toContain('You left it blank.')
    expect(p).toContain('What is a premise?')
    expect(p).toContain('A starting statement, $p$.')
    expect(p.trim().endsWith('And a conclusion?')).toBe(true)
    // Those are for writing an explanation, not for talking about one.
    expect(p).not.toContain('save_mistake_explanation')
    expect(p).not.toContain('similar_csv')
    expect(mistake()!.chat).toMatchObject([{ question: 'What is a premise?', answer: 'A starting statement, $p$.' }])
  })

  it('keeps the conversation when the mistake is explained again, and drops pictures from answers', () => {
    const { db, attemptId, questionId, explain, mistake } = wrongAnswer()
    explain('First.')
    const at = mistake()!.at
    saveFollowUp(db, attemptId, questionId, 'Draw it?', 'Here: ![a set](https://example.com/x.png) done.')
    // Syncing keeps the copy with the later time.
    expect(mistake()!.at >= at).toBe(true)
    explain('Second.')
    expect(mistake()!.why).toBe('Second.')
    expect(mistake()!.chat).toHaveLength(1)
    expect(mistake()!.chat[0].answer).toBe('Here: a set done.')
    expect(() => saveFollowUp(db, attemptId, questionId, 'Q', '  ')).toThrow(/answer/i)
  })

  it('runs without any tools', () => {
    const a = claudeCodeArgs('/tmp/mcp.json', [])
    expect(a).not.toContain('--allowedTools')
    expect(a[a.indexOf('--tools') + 1]).toBe('')
  })

  it('stops cleanly when the temporary folder is still in use, as on Windows', async () => {
    const busy = Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
    const sync = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw busy
    })
    const later = vi.spyOn(fs.promises, 'rm').mockRejectedValue(busy)
    try {
      const stop = new AbortController()
      const run = runClaudeCode({
        cli: path.resolve(__dirname, '../fake-claude-code.mjs'),
        spec: { command: 'none', args: [], env: {} },
        prompt: 'The student now asks:\nWhy?',
        tools: [],
        signal: stop.signal,
        task: 'Answering'
      })
      stop.abort()
      await expect(run).rejects.toThrow('Answering was stopped.')
    } finally {
      sync.mockRestore()
      later.mockRestore()
    }
  })
})
