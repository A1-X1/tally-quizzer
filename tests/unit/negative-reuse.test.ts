import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { validateQuizCsv } from '../../src/main/csv/validate'
import { markOptionMarks } from '../../src/main/marking'
import { writePermissions } from '../../src/main/mcp/permissions'
import { callTool } from '../../src/main/mcp/tools'
import * as attempts from '../../src/main/services/attempts'
import { approveDraft, draftCsv, listDrafts } from '../../src/main/services/drafts'
import { planMakeQuiz } from '../../src/main/services/makeQuiz'
import { createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { reusableCount } from '../../src/main/services/reuse'
import { historyByKey } from '../../src/main/services/study'
import { createDataFolder, DATA_FOLDER_NAME } from '../../src/main/storage'
import { reuseCount } from '../../src/shared/makeQuizPrompt'
import { negativeProblems } from '../../src/shared/negativeMarking'
import type { MakeQuizRequest } from '../../src/shared/types'
import { tmpDir } from './helpers'

const HEAD = 'id,question,option_a,option_b,option_c,option_d,type,correct,marks,option_marks,option_feedback,explanation,hint,topic'
const row = (o: { id?: string; q?: string; type?: string; correct?: string; marks?: string | number; om?: string; fb?: string } = {}): string => {
  const c = { id: '', q: 'Which are prime?', type: 'multi', correct: 'A;B', marks: 10, om: '5;5;-5;-10', fb: ';;4 is 2 times 2.;1 has only one factor.', ...o }
  return [c.id, `"${c.q}"`, 'Two', 'Three', 'Four', 'One', c.type, c.correct, c.marks, c.om, `"${c.fb}"`, 'Count the factors.', 'Count how many numbers divide it.', 'Primes'].join(',')
}
const problems = (...rows: string[]): string[] => {
  const v = validateQuizCsv([HEAD, ...rows].join('\n'))
  expect(v.errors).toEqual([])
  return v.questions.flatMap((q) => negativeProblems(q))
}

const SVG = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9" fill="white"/></svg>').toString('base64')}`
const OLD = [
  'id,question,option_a,option_b,option_c,type,correct,marks,topic,image,group,group_stem,hint',
  'cells-1,"Which organelle makes ATP, as shown?",Mitochondrion,Ribosome,Nucleus,single,A,1,Cells,images/x.svg,,,',
  'code-1,What is first?,One,Two,Three,single,A,1,Code,,g,"The list: one, two",Look.',
  'code-2,What is second?,One,Two,Three,single,B,1,Code,,g,,Look.',
  ',"Name the green pigment.",,,,short,chlorophyll,1,Plants,,,,Think of leaves.'
].join('\n')

function setup() {
  const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
  const db = createDataFolder(dataDir, '1.12.0')
  const moduleId = createModule(db, { name: 'Biology', code: null, colour: 'teal', description: null }).id
  const other = createModule(db, { name: 'Physics', code: null, colour: 'rose', description: null }).id
  const quiz = (m: number, text = OLD): number => commitImport(db, { moduleId: m, filename: 'q.csv', text, assets: { 'images/x.svg': SVG }, title: 'Old', mode: 'new', targetQuizId: null }).quizId
  writePermissions(db, { createQuiz: true })
  const tool = (name: string, args: unknown) => callTool({ db, dataDir, client: 'Claude' }, name, args)
  const req = (r: Partial<MakeQuizRequest> = {}): MakeQuizRequest => ({
    moduleId, count: 10, format: 'choice', difficulty: 'mixed', topic: 'Cells', instructions: '', materialIds: [], negativeMarking: false, reusePercent: 0, ...r
  })
  const bank = async (extra: object = {}) => JSON.parse((await tool('reusable_questions', { module: moduleId, ...extra })).text)
  return { db, moduleId, other, quiz, tool, req, bank }
}

describe('negative marking', () => {
  it('scores exactly as the rules say, and never below 0', () => {
    const marks = new Map([[1, 5], [2, 5], [3, -5], [4, -10]])
    const score = (...t: number[]): number => markOptionMarks(marks, t, 10).marksAwarded
    expect([score(1, 2), score(1), score(1, 2, 3), score(1, 2, 4), score(1, 4), score(), score(3, 4)]).toEqual([10, 5, 5, 0, 0, 0, 0])
  })

  it('accepts even splits and refuses anything else', () => {
    expect(problems(row())).toEqual([])
    expect(problems(row({ correct: 'A;B;C', om: '3;3;4;-5', fb: ';;;Only one factor.' }))).toEqual([])
    expect(problems(row({ om: '8;2;-5;-5' })).join()).toMatch(/evenly/)
    expect(problems(row({ om: '5;5;-3;-5' })).join()).toMatch(/-5 or -10/)
    expect(problems(row({ om: '5;5;0;-5' })).join()).toMatch(/-5 or -10/)
    expect(problems(row({ om: '5;4;-5;-5', marks: 9 })).join()).toMatch(/10 marks/)
    expect(problems(row({ fb: ';;Not prime.;' })).join()).toMatch(/option D/)
    expect(problems(row({ om: '' })).join()).toMatch(/option_marks/)
    expect(problems(row({ type: 'single', correct: 'A', om: '10;-5;-5;-5' })).join()).toMatch(/multi/)
    expect(problems(row({ correct: 'A', om: '10;-5;-5;-5', fb: ';No.;No.;No.' })).join()).toMatch(/at least two/)
  })

  it('is checked by the tool, which saves nothing until it is right', async () => {
    const { db, moduleId, tool } = setup()
    const send = (...rows: string[]) => tool('create_quiz_from_csv', { module: moduleId, title: 'Primes', csv: [HEAD, ...rows].join('\n'), negative_marking: true })
    const bad = await send(row({ om: '6;4;-5;-10' }))
    expect(bad.isError).toBe(true)
    expect(bad.text).toMatch(/row 2.*evenly/s)
    expect(listDrafts(db, moduleId)).toEqual([])
    expect((await send(row())).isError).toBe(false)
    expect((await tool('get_quiz_csv_guide', { negative_marking: true })).text).toMatch(/never carry/i)
    expect((await tool('get_quiz_csv_guide', {})).text).not.toMatch(/never carry/i)
  })

  it('hides the marks until the question is answered', async () => {
    const { db, moduleId, tool } = setup()
    await tool('create_quiz_from_csv', { module: moduleId, title: 'Primes', csv: [HEAD, row()].join('\n'), negative_marking: true })
    const { quizId } = approveDraft(db, listDrafts(db, moduleId)[0].id, 'Primes')
    const settings = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const
    const id = attempts.startAttempt(db, { quizId, settings, practiceFromAttemptId: null, replaceInProgress: true })
    const q = attempts.getSession(db, id).questions[0]
    expect(JSON.stringify(q)).not.toMatch(/-10|-5|only one factor/)
    attempts.saveAnswer(db, { attemptId: id, questionId: q.id, selected: q.options.filter((o) => ['Two', 'Three', 'Four'].includes(o.text)).map((o) => o.id) })
    attempts.submitAttempt(db, id)
    const done = attempts.getResult(db, id).questions[0]
    expect(done.marksAwarded).toBe(5)
    expect(done.options.map((o) => [o.marks, o.feedback])).toEqual([[5, null], [5, null], [-5, '4 is 2 times 2.'], [-10, '1 has only one factor.']])
  })
})

describe('reusing questions', () => {
  it('rounds the percentage, and never promises more than there are', () => {
    expect([reuseCount(10, 30, 99), reuseCount(7, 50, 99), reuseCount(7, 30, 99), reuseCount(10, 50, 2), reuseCount(3, 100, 9), reuseCount(5, 0, 9)]).toEqual([3, 4, 2, 2, 3, 0])
  })

  it('counts and lists only this module’s questions of the right type', async () => {
    const { db, moduleId, other, quiz, bank } = setup()
    quiz(moduleId)
    quiz(other)
    expect([reusableCount(db, moduleId, 'choice'), reusableCount(db, moduleId, 'mixed'), reusableCount(db, moduleId, 'written')]).toEqual([3, 4, 0])
    const b = await bank({ types: 'choice' })
    expect(b.questions).toHaveLength(3)
    expect(b.questions.find((q: any) => q.question.includes('second'))).toMatchObject({ right_answer: ['B: Two'], shared_stem: 'The list: one, two' })
    expect((await bank({ topics: ['plants'] })).questions.map((q: any) => q.question)).toEqual(['Name the green pigment.'])
  })

  it('copies them exactly beside the new ones, with pictures, stem and history', async () => {
    const { db, moduleId, quiz, tool, bank } = setup()
    const old = quiz(moduleId)
    const settings = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const
    attempts.submitAttempt(db, attempts.startAttempt(db, { quizId: old, settings, practiceFromAttemptId: null, replaceInProgress: true }))
    const all = (await bank()).questions
    const pick = (s: string) => ({ question_id: all.find((q: any) => q.question.includes(s)).question_id })
    // The picture's name is taken by a new drawing, and the old question has no hint.
    const csv = 'question,option_a,option_b,type,correct,hint,image\nNew one?,Yes,No,single,A,Think.,images/x.svg'
    const images = [{ path: 'images/x.svg', svg: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 5 5"><rect width="5" height="5" fill="white"/></svg>' }]
    const r = await tool('create_quiz_from_csv', { module: moduleId, title: 'Mix', csv, images, reuse: [pick('ATP'), pick('second'), pick('pigment')] })
    expect(r.isError, r.text).toBe(false)
    expect(JSON.parse(r.text)).toMatchObject({ questions: 4, reused: 3 })
    const d = draftCsv(db, listDrafts(db, moduleId)[0].id)
    expect(Object.keys(d.assets)).toHaveLength(2)
    expect(Object.values(d.assets)).toContain(SVG)
    const v = validateQuizCsv(d.csv, { images: new Set(Object.keys(d.assets)) })
    expect(v.errors).toEqual([])
    expect(v.questions[1]).toMatchObject({ prompt: 'Which organelle makes ATP, as shown?', key: 'cells-1', type: 'single', marks: 1 })
    expect(v.questions[2]).toMatchObject({ key: 'code-2', groupStem: 'The list: one, two' })
    const { quizId } = approveDraft(db, listDrafts(db, moduleId)[0].id, 'Mix')
    const keys = db.prepare('SELECT qkey FROM questions q JOIN quiz_versions v ON v.id = q.quiz_version_id WHERE v.quiz_id = ? ORDER BY position').pluck().all(quizId) as string[]
    for (const k of keys.slice(1)) expect(historyByKey(db, moduleId).get(k)).toHaveLength(1)
  })

  it('with negative marking, a reused question gets marks and reasons but keeps its words', async () => {
    const { db, moduleId, quiz, tool, bank } = setup()
    quiz(moduleId)
    const all = (await bank({ types: 'choice' })).questions
    const question_id = all.find((q: any) => q.question.includes('ATP')).question_id
    const send = (reuse: object) => tool('create_quiz_from_csv', { module: moduleId, title: 'All old', negative_marking: true, reuse: [reuse] })
    expect((await send({ question_id })).text).toMatch(/option_marks/)
    const r = await send({ question_id, option_marks: [10, -10, -5], option_feedback: ['', 'It makes proteins; not ATP.', 'It stores DNA.'] })
    expect(r.isError, r.text).toBe(false)
    const d = draftCsv(db, listDrafts(db, moduleId)[0].id)
    const [q] = validateQuizCsv(d.csv, { images: new Set(Object.keys(d.assets)) }).questions
    expect(q).toMatchObject({ prompt: 'Which organelle makes ATP, as shown?', type: 'multi', marks: 10 })
    expect(q.options.map((o) => [o.text, o.marks, o.feedback])).toEqual([['Mitochondrion', 10, null], ['Ribosome', -10, 'It makes proteins; not ATP.'], ['Nucleus', -5, 'It stores DNA.']])
  })

  it('ignores option marks sent without negative marking, or for a written question', async () => {
    const { db, moduleId, quiz, tool, bank } = setup()
    quiz(moduleId)
    const all = (await bank()).questions
    const id = (s: string) => all.find((q: any) => q.question.includes(s)).question_id
    const extra = { option_marks: [10, -5, -5], option_feedback: ['', 'No.', 'No.'] }
    const plain = await tool('create_quiz_from_csv', { module: moduleId, title: 'Plain', reuse: [{ question_id: id('ATP'), ...extra }] })
    expect(plain.isError, plain.text).toBe(false)
    const negative = await tool('create_quiz_from_csv', { module: moduleId, title: 'Neg', negative_marking: true, reuse: [{ question_id: id('pigment'), ...extra }] })
    expect(negative.isError, negative.text).toBe(false)
    const made = listDrafts(db, moduleId).map((d) => {
      const c = draftCsv(db, d.id)
      return validateQuizCsv(c.csv, { images: new Set(Object.keys(c.assets)) }).questions[0]
    })
    expect(made.map((q) => [q.type, q.marks]).sort()).toEqual([['short', 1], ['single', 1]])
  })

  it('refuses a question from another module, twice over, or nothing at all', async () => {
    const { db, moduleId, other, quiz, tool, bank } = setup()
    quiz(moduleId)
    quiz(other)
    const foreign = db.prepare('SELECT qu.id FROM questions qu JOIN quiz_versions v ON v.id = qu.quiz_version_id JOIN quizzes q ON q.id = v.quiz_id WHERE q.module_id = ?').pluck().get(other)
    const mine = (await bank()).questions[0].question_id
    const send = (reuse: object[] | undefined) => tool('create_quiz_from_csv', { module: moduleId, title: 'X', reuse })
    expect((await send([{ question_id: foreign }])).text).toMatch(/not in this module/)
    expect((await send([{ question_id: mine }, { question_id: mine }])).text).toMatch(/twice/)
    expect((await send(undefined)).isError).toBe(true)
  })

  it('keeps every page of a big bank small enough for Claude to read', async () => {
    const { moduleId, quiz, bank } = setup()
    quiz(moduleId, ['question,option_a,option_b,type,correct', ...Array.from({ length: 300 }, (_, i) => `${i} ${'word '.repeat(80)},Yes ${i},No,single,A`)].join('\n'))
    const first = await bank()
    expect(first.pages).toBeGreaterThan(1)
    const seen = new Set<number>()
    for (let page = 1; page <= first.pages; page++) {
      const b = await bank({ page })
      expect(JSON.stringify(b, null, 1).length).toBeLessThan(30_000)
      for (const q of b.questions) seen.add(q.question_id)
    }
    expect(seen.size + (first.left_out ?? 0)).toBe(300)
  })
})

describe('what Claude is asked for', () => {
  it('says how many to reuse and to write, and sends the switch to the tools', () => {
    const { db, moduleId, quiz, req } = setup()
    const plain = planMakeQuiz(db, req())
    expect(plain).not.toMatch(/reuse|negative_marking/)
    expect(planMakeQuiz(db, req({ reusePercent: 50 }))).not.toMatch(/reusable_questions/)
    quiz(moduleId)
    const p = planMakeQuiz(db, req({ count: 8, reusePercent: 30, negativeMarking: true }))
    expect(p).toMatch(/exactly 2 .*reuse/s)
    expect(p).toMatch(/exactly 6 new questions/)
    expect(p).toMatch(/negative_marking: true/)
    const all = planMakeQuiz(db, req({ count: 3, reusePercent: 100 }))
    expect(all).not.toMatch(/get_quiz_csv_guide|new questions/)
    expect(planMakeQuiz(db, req({ format: 'written', negativeMarking: true }))).not.toMatch(/negative_marking/)
  })
})
