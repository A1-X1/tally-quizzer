import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDataFolder, DATA_FOLDER_NAME } from '../../src/main/storage'
import { archiveModule, createModule } from '../../src/main/services/modules'
import { addMaterial } from '../../src/main/services/materials'
import { createDraft, listDrafts } from '../../src/main/services/drafts'
import { madeDraft, planMakeQuiz } from '../../src/main/services/makeQuiz'
import { draftUids } from '../../src/main/services/passageQuiz'
import { callTool } from '../../src/main/mcp/tools'
import { writePermissions } from '../../src/main/mcp/permissions'
import { MAKE_QUIZ_TOOLS } from '../../src/main/claudeCode'
import type { MakeQuizRequest } from '../../src/shared/types'
import { tmpDir } from './helpers'

const CSV = 'question,option_a,option_b,type,correct,hint\nWhat moves in osmosis?,Water,Salt,single,A,Think small.'

async function setup() {
  const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
  const db = createDataFolder(dataDir, '1.10.1')
  const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
  const other = createModule(db, { name: 'Physics', code: null, colour: 'rose', description: null }).id
  const add = async (m: number, label: string): Promise<number> => (await addMaterial(db, dataDir, m, `${label}.md`, new TextEncoder().encode(`[Page 1]\nNotes on ${label}: water moves from high to low water potential across a membrane.`), label)).id
  const lecture = await add(moduleId, 'Lecture 3')
  const foreign = await add(other, 'Waves')
  const req = (r: Partial<MakeQuizRequest> = {}): MakeQuizRequest => ({ moduleId, count: 12, format: 'mixed', difficulty: 'hard', topic: 'Osmosis', instructions: 'Two calculations.', materialIds: [lecture], negativeMarking: false, reusePercent: 0, ...r })
  return { db, dataDir, moduleId, other, lecture, foreign, req }
}

describe('a quiz made from the form', () => {
  it('asks for what the student chose, through the same guide and tools as Claude’s own quizzes', async () => {
    const { db, moduleId, lecture, req } = await setup()
    const p = planMakeQuiz(db, req())
    for (const s of ['12 questions', `module ${moduleId}`, `material_id ${lecture}`, 'Lecture 3', 'Osmosis', 'Two calculations.', 'hard', 'get_quiz_csv_guide', 'create_quiz_from_csv', 'Markdown table', 'SVG']) expect(p).toContain(s)
    expect(MAKE_QUIZ_TOOLS.map((t) => t.replace('mcp__tally__', '')).sort()).toEqual(['create_quiz_from_csv', 'get_quiz_csv_guide', 'read_material', 'reusable_questions'])
  })

  it('without materials it does not ask Claude to read any', async () => {
    const { db, req } = await setup()
    const p = planMakeQuiz(db, req({ materialIds: [], instructions: '' }))
    expect(p).not.toContain('read_material')
    expect(p).toContain('Osmosis')
  })

  it('each format asks for the right kinds of question', async () => {
    const { db, req } = await setup()
    expect(planMakeQuiz(db, req({ format: 'choice' }))).toMatch(/only multiple-choice/i)
    expect(planMakeQuiz(db, req({ format: 'written' }))).toMatch(/only written/i)
    expect(planMakeQuiz(db, req({ count: 1, format: 'mixed' }))).toContain('1 question ')
  })

  it('says what is missing before Claude starts', async () => {
    const { db, moduleId, foreign, req } = await setup()
    expect(() => planMakeQuiz(db, req({ materialIds: [], topic: '  ' }))).toThrow(/topic|material/i)
    expect(() => planMakeQuiz(db, req({ materialIds: [foreign] }))).toThrow(/not in this module/i)
    writePermissions(db, { materials: false })
    expect(() => planMakeQuiz(db, req())).toThrow(/Read study materials/)
    expect(planMakeQuiz(db, req({ materialIds: [] }))).toContain('Osmosis')
    archiveModule(db, moduleId, true)
    expect(() => planMakeQuiz(db, req({ materialIds: [] }))).toThrow(/archived/i)
  })

  it('refuses when the module has no room for another draft', async () => {
    const { db, moduleId, req } = await setup()
    for (let i = 0; i < 20; i++) createDraft(db, { moduleId, title: `D${i}`, csv: CSV, source: 'Claude', materialIds: [], note: null })
    expect(() => planMakeQuiz(db, req())).toThrow(/20 drafts/)
  })

  it('a run through the real tools ends in a draft with its table and drawing', async () => {
    const { db, dataDir, moduleId, req } = await setup()
    writePermissions(db, { createQuiz: true })
    const { default: claude } = await import('../fake-claude/makeQuiz.mjs' as string)
    await claude(planMakeQuiz(db, req({ count: 7 })), async (name: string, args: unknown) => {
      const r = await callTool({ db, dataDir, client: 'Claude' }, name, args)
      if (r.isError) throw new Error(`${name}: ${r.text}`)
      return name === 'get_quiz_csv_guide' ? r.text : JSON.parse(r.text)
    })
    expect(listDrafts(db, moduleId)).toMatchObject([{ title: 'Osmosis', questionCount: 7, imageCount: 1, materials: ['Lecture 3'] }])
  })

  it('finds the draft this run saved, in this module only', async () => {
    const { db, dataDir, moduleId, other } = await setup()
    writePermissions(db, { createQuiz: true })
    const since = new Date(Date.now() - 1000).toISOString()
    createDraft(db, { moduleId, title: 'Earlier', csv: CSV, source: 'Claude', materialIds: [], note: null })
    const before = draftUids(db)
    createDraft(db, { moduleId: other, title: 'Elsewhere', csv: CSV, source: 'Claude', materialIds: [], note: null })
    expect(madeDraft(db, moduleId, before, since)).toBeNull()
    const r = await callTool({ db, dataDir, client: 'Claude' }, 'create_quiz_from_csv', { module: moduleId, title: 'Osmosis', csv: CSV })
    expect(r.isError, r.text).toBe(false)
    expect(madeDraft(db, moduleId, before, since)?.title).toBe('Osmosis')
  })
})
