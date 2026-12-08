import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDataFolder, DATA_FOLDER_NAME, DB_FILE } from '../../src/main/storage'
import { openDatabase } from '../../src/main/db/connection'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import * as attempts from '../../src/main/services/attempts'
import { writePermissions } from '../../src/main/mcp/permissions'
import { childEnv, claudeCodeArgs, ClaudeCodeError, explainFailure, findClaudeCli, MARKING_TOOLS, runClaudeCode } from '../../src/main/claudeCode'
import { markingPrompt } from '../../src/shared/claudeMarking'
import { tmpDir } from './helpers'

const FAKE = path.resolve(__dirname, '../fake-claude-code.mjs')
const BUNDLE = path.resolve(__dirname, '../../out/main/mcp.js')

const CSV = [
  'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic,model_answer,mark_scheme',
  '"Explain why enzymes stop working at high temperatures.",,,,,,written,,3,,Enzymes,"It denatures.","[1] Enzyme is denatured; [1] Active site changes shape; [1] Substrate no longer fits"'
].join('\n')

function student(): { dataDir: string; attemptId: number } {
  const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
  const db = createDataFolder(dataDir, '1.4.0')
  const m = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null })
  const q = commitImport(db, { moduleId: m.id, filename: 'e.csv', text: CSV, title: 'Enzymes', mode: 'new', targetQuizId: null })
  const id = attempts.startAttempt(db, {
    quizId: q.quizId,
    settings: { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' },
    practiceFromAttemptId: null,
    replaceInProgress: true
  })
  const qid = attempts.getSession(db, id).questions[0].id
  attempts.saveWritten(db, id, qid, 'The enzyme is denatured so the substrate no longer fits.')
  attempts.submitAttempt(db, id)
  writePermissions(db, { markAnswers: true })
  db.close()
  return { dataDir, attemptId: id }
}

const spec = (dataDir: string) => ({ command: process.execPath, args: [BUNDLE], env: { ELECTRON_RUN_AS_NODE: '1', TALLY_DATA_DIR: dataDir } })

describe('finding Claude Code', () => {
  it('looks on PATH and in the usual install folders', () => {
    const dir = tmpDir()
    expect(findClaudeCli('linux', dir, { PATH: dir })).toBeNull()
    fs.writeFileSync(path.join(dir, 'claude'), '')
    expect(findClaudeCli('linux', tmpDir(), { PATH: dir })).toBe(path.join(dir, 'claude'))
    const home = tmpDir()
    fs.mkdirSync(path.join(home, '.local', 'bin'), { recursive: true })
    fs.writeFileSync(path.join(home, '.local', 'bin', 'claude'), '')
    expect(findClaudeCli('linux', home, { PATH: '' })).toBe(path.join(home, '.local', 'bin', 'claude'))
  })

  it('runs with only Tally and its two marking tools, and no built-in tools', () => {
    const a = claudeCodeArgs('/tmp/mcp.json', MARKING_TOOLS)
    expect(a).toContain('--strict-mcp-config')
    expect(a[a.indexOf('--tools') + 1]).toBe('')
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('mcp__tally__unmarked_answers,mcp__tally__save_marking')
  })

  it('keeps the existing PATH, spelled "Path" on Windows, and adds the install folders to it', () => {
    const win = childEnv({ Path: 'C:\\nodejs', ELECTRON_RUN_AS_NODE: '1', APPDATA: 'C:\\Users\\sam\\AppData\\Roaming' }, 'win32', 'C:\\Users\\sam')
    expect(Object.keys(win).filter((k) => k.toUpperCase() === 'PATH')).toEqual(['Path'])
    expect(win.Path?.split(';')[0]).toBe('C:\\nodejs')
    expect(win.Path).toContain('npm')
    expect(win.ELECTRON_RUN_AS_NODE).toBeUndefined()
    const mac = childEnv({ PATH: '/usr/bin' }, 'darwin', '/Users/sam')
    expect(mac.PATH?.split(':').slice(0, 2)).toEqual(['/usr/bin', '/Users/sam/.local/bin'])
  })

  it('explains sign-in and limit problems plainly', () => {
    expect(explainFailure('Not logged in · Please run /login').code).toBe('NOT_SIGNED_IN')
    expect(explainFailure('Claude AI usage limit reached').code).toBe('LIMIT')
    expect(explainFailure('something else').code).toBe('FAILED')
  })
})

describe.skipIf(!fs.existsSync(BUNDLE) || process.platform === 'win32')('marking with Claude Code', () => {
  it('marks through Tally’s MCP server and the marks are saved', async () => {
    const { dataDir, attemptId } = student()
    const reply = await runClaudeCode({ cli: FAKE, spec: spec(dataDir), prompt: markingPrompt(attemptId, 'Enzymes'), tools: MARKING_TOOLS, signal: new AbortController().signal })
    expect(reply).toBe('Marked 1 answers.')
    const db = openDatabase(path.join(dataDir, DB_FILE))
    const r = attempts.getResult(db, attemptId)
    expect(r.needsMarking).toBe(0)
    expect(r.questions[0].written?.marking).toMatchObject({ markedBy: 'claude', model: 'Claude' })
    expect(r.questions[0].marksAwarded).toBe(2)
    db.close()
  }, 30000)

  it('reports when Claude Code is not signed in, and can be stopped', async () => {
    const { dataDir, attemptId } = student()
    process.env.FAKE_CLAUDE_MODE = 'signed-out'
    try {
      const e = await runClaudeCode({ cli: FAKE, spec: spec(dataDir), prompt: markingPrompt(attemptId, 'Enzymes'), tools: MARKING_TOOLS, signal: new AbortController().signal }).catch((x) => x)
      expect(e).toBeInstanceOf(ClaudeCodeError)
      expect((e as ClaudeCodeError).code).toBe('NOT_SIGNED_IN')
    } finally {
      delete process.env.FAKE_CLAUDE_MODE
    }
    const stop = new AbortController()
    stop.abort()
    const c = await runClaudeCode({ cli: FAKE, spec: spec(dataDir), prompt: 'x', tools: MARKING_TOOLS, signal: stop.signal }).catch((x) => x)
    expect((c as ClaudeCodeError).code).toBe('CANCELLED')
  }, 30000)
})
