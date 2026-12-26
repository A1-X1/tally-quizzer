import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { createDataFolder, DATA_FOLDER_NAME } from '../../src/main/storage'
import { createModule } from '../../src/main/services/modules'
import { approveDraft, createDraft, listDrafts, renameDraft, saveOwnDraft } from '../../src/main/services/drafts'
import { commitImport } from '../../src/main/services/quizzes'
import { readQuizSettings } from '../../src/main/services/quizSettings'
import type { GenerationRecord } from '../../src/shared/types'
import { tmpDir } from './helpers'

const CSV = 'question,option_a,option_b,type,correct,hint\nWhat moves in osmosis?,Water,Salt,single,A,Think small.'

function setup() {
  const db = createDataFolder(path.join(tmpDir(), DATA_FOLDER_NAME), '1.10.3')
  const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
  return { db, moduleId, own: { moduleId, title: 'Osmosis', text: CSV } }
}
const generations = (db: ReturnType<typeof setup>['db']) => db.prepare('SELECT COUNT(*) FROM quiz_versions WHERE generation_json IS NOT NULL').pluck().get()

describe('drafts you save yourself', () => {
  it('wait without becoming a quiz', () => {
    const { db, own } = setup()
    const d = saveOwnDraft(db, own)
    expect(d).toMatchObject({ title: 'Osmosis', questionCount: 1, mine: true })
    expect(db.prepare('SELECT COUNT(*) FROM quizzes').pluck().get()).toBe(0)
  })

  it('keep the settings chosen when they were saved, and are not put down to AI', () => {
    const { db, own } = setup()
    const d = saveOwnDraft(db, { ...own, settings: { timeLimitMinutes: 25 } })
    const { quizId } = approveDraft(db, d.id, 'Osmosis')
    expect(readQuizSettings(db, quizId).timeLimitMinutes).toBe(25)
    expect(generations(db)).toBe(0)
    expect(listDrafts(db, null)).toEqual([])
  })

  it('remember how an AI quiz was generated', () => {
    const { db, own } = setup()
    const generation: GenerationRecord = { topic: 'Osmosis', count: 1, difficulty: 'hard', format: 'choice', instructions: null, model: 'some/model', extended: false, materialIds: [], oneOffNames: ['notes.pdf'] }
    approveDraft(db, saveOwnDraft(db, { ...own, generation }).id, 'Osmosis')
    expect(JSON.parse(db.prepare('SELECT generation_json FROM quiz_versions').pluck().get() as string)).toMatchObject({ model: 'some/model', difficulty: 'hard' })
  })

  it('are refused when the same questions are already a draft or a quiz there', () => {
    const { db, own } = setup()
    saveOwnDraft(db, own)
    expect(() => saveOwnDraft(db, { ...own, title: 'Again' })).toThrow('already in Drafts as “Osmosis”')
    const b = setup()
    commitImport(b.db, { moduleId: b.moduleId, filename: 'a.csv', text: CSV, title: 'Real', mode: 'new', targetQuizId: null })
    expect(() => saveOwnDraft(b.db, b.own)).toThrow('already in this module')
  })

  it('leave Claude’s drafts as they were', () => {
    const { db, moduleId } = setup()
    const d = createDraft(db, { moduleId, title: 'From Claude', csv: CSV, source: 'Claude', materialIds: [], note: null })
    expect(d.mine).toBe(false)
    // Older versions could store an exam preset's name here.
    db.prepare("UPDATE quiz_drafts SET preset = 'uk-alevel'").run()
    approveDraft(db, d.id, '')
    expect(generations(db)).toBe(1)
  })
})

it('keeping a draft saves its new title', () => {
  const { db, own } = setup()
  const d = saveOwnDraft(db, own)
  expect(renameDraft(db, d.id, '  Water   potential ').title).toBe('Water potential')
  expect(() => renameDraft(db, d.id, '  ')).toThrow('Give the quiz a title.')
})
