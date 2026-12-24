import { afterEach, describe, expect, it, vi } from 'vitest'
import type { GenerateRequest, ParsedQuestion } from '../../src/shared/types'
import { joinList, splitList } from '../../src/shared/lists'
import { FULL_EXAMPLE } from '../../src/shared/prompts'
import { questionsToCsv } from '../../src/main/ai/generate'
import { validateQuizCsv } from '../../src/main/csv/validate'
import { commitImport } from '../../src/main/services/quizzes'
import { createModule } from '../../src/main/services/modules'
import { freshDb, readSample } from './helpers'

// The AI itself is stood in for: each test says what it answers.
const reply = vi.hoisted(() => ({ text: '' }))
vi.mock('../../src/main/ai/openrouter', () => ({
  AiError: class extends Error {},
  chat: async () => reply.text,
  chatOnce: async () => reply.text,
  listModels: async () => []
}))
vi.mock('../../src/main/ai/keystore', () => ({
  aiSettings: () => ({ model: 'test/model' }),
  loadKey: () => 'sk-or-test',
  setModel: () => undefined
}))
const { generate } = await import('../../src/main/ai/service')

const read = (csv: string): ParsedQuestion[] => {
  const v = validateQuizCsv(csv, { images: 'any' })
  expect(v.errors).toEqual([])
  return v.questions
}

/** Every column and question type, with the awkward values each one can hold. */
const EVERYTHING = `id,question,option_a,option_b,option_c,option_d,option_e,option_f,type,correct,marks,option_marks,scoring,explanation,topic,source,traps,image,group,group_stem,items,option_feedback,pin,answer_rules,model_answer,mark_scheme
s-1,"Which, of ""these""?",One,Two,Three,,,,single,B,2,,classic_partial,"Line one
line two",Topic,"Lecture 3, page 4",off by one;sign\\; error,images/a.svg,,,,"no;yes\\; right;",C,,,
,Six options?,a,b,c,d,e,f,multi,A;F,,1.5;-1;0;0;-0.5;1.5,custom,,,,,,g,"Shared $a\\;b$ stem ![x](images/b.svg)",,,,,,
,Second in the group?,a,b,Both A and B,,,,multi,A,1,,partial,,,,,,g,,,,,,,
m-1,Match,x,y,z,,,,match,1:B;2:A;3:B,3,,all_or_nothing,,,,,,,,$a;b$;two\\; parts;$$c;d$$,fx;;fz,,,,
,Short with working,,,,,,,short,0.5 tol=0.01;1/2;\\$5\\; about,3,,,,,,,,,,,,,zeros=keep,"Worked, solution","[1] Reads $x$
on the graph; [2] Says 0.5; or a half"
,Short plain,,,,,,,short,B2,,,,,,,,,,,,,,base=16,,
w-1,Written,,,,,,,written,,2.5,,,Why,T2,,,,,,,,,,Model answer,"[1.5] First; [1] Second (accept: ""x"")"
,Twice?,a,b,,,,,single,A,1,,,,,,,,,,,,,,,
,Twice?,a,b,,,,,single,B,1,,,,,,,,,,,,,,,`

describe('writing questions back to CSV', () => {
  const cases: [string, string][] = [
    ...['example_quiz.csv', 'example_exam_features.csv', 'example_new_formats.csv', 'study_example.csv', 'template.csv', 'example_bundle/graphs.csv'].map(
      (n): [string, string] => [n, readSample(n)]
    ),
    ['the example in the prompts', FULL_EXAMPLE],
    ['every column and type', EVERYTHING]
  ]
  it.each(cases)('keeps everything in %s, ids included', (_name, csv) => {
    const before = read(csv)
    expect(read(questionsToCsv(before))).toEqual(before)
  })

  it('keeps a semicolon inside $$…$$ as it is', () => {
    for (const items of [['$$a;b$$', 'c'], ['x', '$$a\\;b$$ ; y'], ['\\$5; or so', '$z$']]) expect(splitList(joinList(items))).toEqual(items)
  })
})

const PIC = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')

describe('adding questions to a quiz', () => {
  afterEach(() => {
    reply.text = ''
  })
  const request = (moduleId: number, extendQuizId: number): GenerateRequest => ({
    moduleId, topic: 'More', count: 3, difficulty: 'mixed', format: 'choice', instructions: null, sourceTokens: [], materialIds: [], extendQuizId
  })
  const setup = () => {
    const { db } = freshDb()
    const m = createModule(db, { name: 'M', code: null, colour: 'teal', description: null })
    const assets = { 'images/a.svg': PIC, 'images/b.svg': PIC }
    const r = commitImport(db, { moduleId: m.id, filename: 'q.csv', text: EVERYTHING, assets, title: 'All sorts', mode: 'new', targetQuizId: null })
    reply.text = JSON.stringify({
      questions: [{ type: 'single', question: 'New one?', options: ['1', '2', '3', '4', '5'], correct: ['D'], topic: 'New', source: 'Notes, page 2' }]
    })
    return { db, moduleId: m.id, quizId: r.quizId }
  }

  it('keeps every existing question, its id and its pictures', async () => {
    const { db, moduleId, quizId } = setup()
    const r = await generate(db, request(moduleId, quizId))
    expect(r.added).toBe(1)
    const now = read(r.csv)
    expect(now.slice(0, -1)).toEqual(read(EVERYTHING))
    expect(now.at(-1)).toMatchObject({ prompt: 'New one?', source: 'Notes, page 2' })
    expect(Object.keys(r.preview.assets).sort()).toEqual(['images/a.svg', 'images/b.svg'])
    // Saved the way the app does it: the preview's pictures go back with the file.
    commitImport(db, { moduleId, filename: r.filename, text: r.csv, assets: r.preview.assets, title: 'All sorts', mode: 'version', targetQuizId: quizId })
    const keys = db.prepare(
      `SELECT qu.qkey FROM questions qu JOIN quiz_versions v ON v.id = qu.quiz_version_id WHERE v.quiz_id = ? AND v.version_no = ? ORDER BY qu.position`
    ).pluck()
    expect(keys.all(quizId, 2).slice(0, -1)).toEqual(keys.all(quizId, 1))
    expect(db.prepare('SELECT COUNT(*) FROM quiz_assets').pluck().get()).toBe(4)
  })

  it('never drops the existing questions when their file breaks a newer rule', async () => {
    const { db, moduleId, quizId } = setup()
    db.prepare(`UPDATE quiz_versions SET csv_text = replace(csv_text, 'match,1:B', 'match,1:Q')`).run()
    await expect(generate(db, request(moduleId, quizId))).rejects.toThrow(/All sorts.*row 5/)
  })
})
