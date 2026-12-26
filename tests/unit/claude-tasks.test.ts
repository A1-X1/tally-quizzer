import { describe, expect, it } from 'vitest'
import { buildGenerationMessages } from '../../src/main/ai/generate'
import { buildMarkingMessages } from '../../src/main/ai/mark'
import { claudeCodeArgs, explainFailure, MARKING_TOOLS } from '../../src/main/claudeCode'
import { setTaskSettings, taskSettings, withInstructions } from '../../src/main/services/claudeTasks'
import { CLAUDE_MODELS, isModelName, systemPromptFor } from '../../src/shared/claudeTasks'
import { freshDb } from './helpers'

describe('a model and instructions for each Claude task', () => {
  it('starts with Claude Code’s own model and no instructions, and keeps each task separate', () => {
    const { db } = freshDb()
    expect(taskSettings(db).explain).toEqual({ model: '', instructions: '' })
    setTaskSettings(db, 'explain', { model: 'claude-opus-5-6', instructions: '  Use analogies.  ' })
    setTaskSettings(db, 'quiz', { model: 'claude-sonnet-5-6' })
    const all = taskSettings(db)
    expect(all.explain).toEqual({ model: 'claude-opus-5-6', instructions: 'Use analogies.' })
    expect(all.quiz).toEqual({ model: 'claude-sonnet-5-6', instructions: '' })
    expect(all.pack).toEqual({ model: '', instructions: '' })
    // Changing one part leaves the other.
    setTaskSettings(db, 'explain', { model: '' })
    expect(taskSettings(db).explain).toEqual({ model: '', instructions: 'Use analogies.' })
  })

  it('survives a damaged setting', () => {
    const { db } = freshDb()
    db.prepare("INSERT INTO settings (key, value) VALUES ('claude_tasks', ?)").run('{"explain":{"model":7},"pack":null')
    expect(taskSettings(db).explain).toEqual({ model: '', instructions: '' })
    db.prepare("UPDATE settings SET value = ? WHERE key = 'claude_tasks'").run('{"explain":{"model":"--bad","instructions":7},"pack":null}')
    expect(taskSettings(db).explain).toEqual({ model: '', instructions: '' })
    expect(taskSettings(db).pack).toEqual({ model: '', instructions: '' })
  })

  it('takes only model names that are safe on a command line', () => {
    for (const m of CLAUDE_MODELS) expect(isModelName(m.id)).toBe(true)
    expect(CLAUDE_MODELS.map((m) => m.id)).toEqual(expect.arrayContaining(['opus', 'sonnet', 'haiku']))
    expect(isModelName('opus')).toBe(true)
    for (const bad of ['--help', 'a b', 'x"&calc', '%PATH%', '', 'x'.repeat(101)]) expect(isModelName(bad)).toBe(false)
    const { db } = freshDb()
    expect(() => setTaskSettings(db, 'quiz', { model: 'x & y' })).toThrow(/model/i)
  })

  it('passes the model and the instructions file to Claude Code only when they are set', () => {
    const plain = claudeCodeArgs('/tmp/mcp.json', MARKING_TOOLS)
    expect(plain).not.toContain('--model')
    expect(plain).not.toContain('--append-system-prompt-file')
    const a = claudeCodeArgs('/tmp/mcp.json', MARKING_TOOLS, { model: 'claude-opus-5-6', systemFile: '/tmp/system.txt' })
    expect(a[a.indexOf('--model') + 1]).toBe('claude-opus-5-6')
    expect(a[a.indexOf('--append-system-prompt-file') + 1]).toBe('/tmp/system.txt')
  })

  it('adds the instructions to a prompt that is pasted into Claude Desktop', () => {
    const { db } = freshDb()
    expect(withInstructions(db, 'ask', 'Do it.')).toBe('Do it.')
    setTaskSettings(db, 'ask', { instructions: 'Answer in Spanish.' })
    expect(withInstructions(db, 'ask', 'Do it.')).toMatch(/^Do it\.\n\n[\s\S]*Answer in Spanish\.$/)
  })

  it('adds them to what is sent with an AI key, for quizzes and marking', () => {
    const req = { moduleId: 1, topic: 'T', count: 2, difficulty: 'mixed', format: 'mixed', instructions: null } as never
    expect(buildGenerationMessages(req, null, [], 'Use UK spelling.')[0].content).toContain('Use UK spelling.')
    expect(buildMarkingMessages('Q', 1, [], '', 'A', null, 'Be brief.')[0].content).toContain('Be brief.')
    expect(buildMarkingMessages('Q', 1, [], '', 'A')[0].content).not.toContain(systemPromptFor('x').slice(0, 30))
  })

  it('says where to change a model that Claude cannot use', () => {
    const e = explainFailure("There's an issue with the selected model (claude-nope-9). It may not exist or you may not have access to it.")
    expect(e.message).toContain('Settings')
    expect(e.code).toBe('MODEL')
  })
})
