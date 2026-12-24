import { beforeEach, describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import { archiveModule, createModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { search } from '../../src/main/services/search'
import { startAttempt } from '../../src/main/services/attempts'
import { csv, freshDb } from './helpers'

let db: DB
let moduleId: number
let n = 0

beforeEach(() => {
  db = freshDb().db
  moduleId = createModule(db, { name: 'Cell Biology', code: 'BIO101', colour: 'teal', description: null }).id
})

const quiz = (title: string, prompts: string[], into = moduleId, target: number | null = null): number =>
  commitImport(db, {
    moduleId: into,
    filename: 'q.csv',
    text: csv(prompts.map((p) => [`"${p.replace(/"/g, '""')}"`, 'Zebrafish', 'Wrongone', 'Third', 'Fourth', 'Fifth', 'single', 'A', '1', 'Becausezz', 'Organelles'])),
    title,
    mode: target ? 'version' : 'new',
    targetQuizId: target
  } as Parameters<typeof commitImport>[1]).quizId

const material = (label: string, text: string, kind = 'pdf', into = moduleId): number =>
  Number(
    db
      .prepare(
        `INSERT INTO materials (module_id, label, filename, kind, content_sha256, bytes, chars, text, copy_name, added_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?, NULL, '2026-01-01')`
      )
      .run(into, label, `${label}.${kind}`, kind, `sha${++n}`, text.length, text).lastInsertRowid
  )
const mark = (materialId: number, page: number, quote: string, note = '', question: string | null = null, answer: string | null = null): number =>
  Number(
    db
      .prepare(`INSERT INTO doc_marks (material_id, page, quote, colour, note, question, answer, created_at, updated_at) VALUES (?, ?, ?, 'yellow', ?, ?, ?, '2026-01-01', '2026-01-01')`)
      .run(materialId, page, quote, note, question, answer).lastInsertRowid
  )
const titles = (q: string): string[] => search(db, q).map((h) => h.title)

describe('search', () => {
  it('every word must match, in any order and any case', () => {
    const id = quiz('Membranes and transport', ['What is osmosis?'])
    expect(search(db, 'TRANSPORT membr')).toMatchObject([{ kind: 'quiz', title: 'Membranes and transport', detail: 'Cell Biology', href: `#/quiz/${id}` }])
    expect(search(db, 'transport zzz')).toEqual([])
    expect(titles('  osmosis   WHAT ')).toEqual(['What is osmosis?'])
  })

  it('a word can name where the thing is, but not on its own', () => {
    quiz('Membranes', ['What is osmosis?'])
    expect(titles('osmosis biology')).toEqual(['What is osmosis?'])
    expect(titles('cell biology')).toEqual(['Cell Biology'])
  })

  it('finds a module by its code', () => {
    expect(search(db, 'bio101')).toMatchObject([{ kind: 'module', title: 'Cell Biology', href: `#/modules/${moduleId}` }])
  })

  it('titles rank above question text, and closer titles first', () => {
    quiz('Everything else', ['How does osmosis work?'])
    quiz('More on osmosis', ['A?'])
    quiz('Osmosis', ['B?'])
    expect(search(db, 'osmosis').map((h) => [h.kind, h.title])).toEqual([
      ['quiz', 'Osmosis'],
      ['quiz', 'More on osmosis'],
      ['question', 'How does osmosis work?']
    ])
  })

  it("only the latest version's questions", () => {
    const id = quiz('Versions', ['The oldtimer question?'])
    expect(titles('oldtimer')).toHaveLength(1)
    db.prepare(`INSERT INTO quiz_versions (quiz_id, version_no, content_sha256, csv_text, question_count, total_marks, imported_at) VALUES (?, 2, 'z', '', 1, 1, '2026-02-02')`).run(id)
    const v = db.prepare('SELECT MAX(id) FROM quiz_versions').pluck().get()
    db.prepare(`INSERT INTO questions (quiz_version_id, position, prompt, type, marks) VALUES (?, 1, 'The newcomer question?', 'single', 1)`).run(v)
    expect(titles('oldtimer')).toEqual([])
    expect(titles('newcomer')).toEqual(['The newcomer question?'])
  })

  it('archived things rank last and say so', () => {
    const old = createModule(db, { name: 'Osmosis', code: null, colour: 'rose', description: null }).id
    quiz('Osmosis basics', ['x?'], old)
    archiveModule(db, old, true)
    quiz('Diffusion', ['Compare it with osmosis'])
    const hits = search(db, 'osmosis')
    expect(hits.map((h) => h.title)).toEqual(['Compare it with osmosis', 'Osmosis', 'Osmosis basics'])
    expect(hits.map((h) => h.detail.startsWith('Archived'))).toEqual([false, true, true])
  })

  it('% and _ are plain characters', () => {
    quiz('Loss of 50% heat', ['Name the snake_case variable'])
    quiz('Loss of 50 units', ['Name the snakeXcase variable'])
    expect(titles('50%')).toEqual(['Loss of 50% heat'])
    expect(titles('%')).toEqual(['Loss of 50% heat'])
    expect(titles('snake_case')).toEqual(['Name the snake_case variable'])
    expect(titles('_')).toEqual(['Name the snake_case variable'])
  })

  it('odd input is harmless', () => {
    quiz('A', ['b?'])
    for (const q of ['"', "'; DROP TABLE modules; --", '\\', '(((', '*'.repeat(200), '\u0000', '🙂', '$', '^']) expect(() => search(db, q)).not.toThrow()
    expect(titles('Cell')).toContain('Cell Biology')
  })

  it('notes and pack titles are found', () => {
    const m = material('Lecture 3', '[Page 1]\nIntro\n[Page 2]\nThe sodium pump moves ions')
    mark(m, 2, 'The sodium pump', 'Ask about ATP here')
    mark(m, 1, 'Intro', '', 'Why does this matter?', 'Because of **homeostasis**')
    const p = Number(
      db.prepare(`INSERT INTO study_packs (module_id, title, scope_json, stats_json, content_json, source, created_at) VALUES (?, 'Mock exam review', '{}', '{}', '{}', 'x', '2026-01-01')`).run(moduleId).lastInsertRowid
    )
    expect(search(db, 'mock review')).toMatchObject([{ kind: 'pack', title: 'Mock exam review', detail: 'Cell Biology', href: `#/view/pack/${p}?part=report` }])
    expect(search(db, 'atp')).toMatchObject([
      { kind: 'note', title: 'Ask about ATP here', detail: 'Lecture 3, page 2 · Cell Biology', href: `#/view/material/${m}?page=2&find=The+sodium+pump` }
    ])
    expect(search(db, 'homeostasis')).toMatchObject([{ kind: 'note', title: 'Why does this matter?', snippet: 'Because of homeostasis' }])
  })

  it('a question hit never shows the answer', () => {
    const id = quiz('Fish', ['Which animal is it?'])
    db.prepare(`UPDATE questions SET hint = 'Stripyhint', model_answer = 'Modelzz', answers_json = '["Acceptedzz"]'`).run()
    for (const q of ['zebrafish', 'becausezz', 'stripyhint', 'modelzz', 'acceptedzz']) expect(search(db, q)).toEqual([])
    const [hit] = search(db, 'animal')
    expect(hit.href).toBe(`#/quiz/${id}`)
    expect(JSON.stringify(hit)).not.toMatch(/zebrafish|becausezz|stripyhint|modelzz|acceptedzz/i)
  })

  it('matches and shows readable question text, not its LaTeX', () => {
    quiz('Maths', ['Given $\\alpha \\le x^2$, **find** $\\mathrm{H_2O}$'])
    for (const q of ['alpha', 'x^2', 'h2o', 'find h2o']) expect(titles(q)).toEqual(['Given α ≤ x², find H₂O'])
    expect(titles('mathrm')).toEqual([])
  })

  it('finds a question by its topic and says which', () => {
    quiz('Cells', ['Where is ATP made?'])
    expect(search(db, 'organelles')).toMatchObject([{ kind: 'question', title: 'Where is ATP made?', detail: 'Cells · Cell Biology · Organelles' }])
  })

  it('leaves out the copies in practice sets', () => {
    const id = quiz('Cells', ['Where is ATP made?'])
    quiz('Practice sets', ['Where is ATP made?', 'And more?'])
    db.prepare(`UPDATE quizzes SET kind = 'bank' WHERE id <> ?`).run(id)
    expect(search(db, 'atp')).toHaveLength(1)
    expect(search(db, 'practice sets').filter((h) => h.kind !== 'page')).toEqual([])
  })

  it('opens a material, and its text at the page with the words marked', () => {
    const m = material('Lecture 3', '[Page 1]\nIntro\n\n[Page 2]\nThe sodium\npotassium pump moves ions\n\n[Page 3]\nEnd')
    expect(search(db, 'lecture 3')[0]).toMatchObject({ kind: 'material', title: 'Lecture 3', detail: 'Cell Biology', href: `#/view/material/${m}` })
    expect(search(db, 'sodium potas')).toMatchObject([
      { kind: 'material', title: 'Lecture 3', detail: 'Page 2 · Cell Biology', snippet: 'The sodium potassium pump moves ions', href: `#/view/material/${m}?page=2&find=sodium+potassium` }
    ])
    // Words apart on the page still find it; words on different pages don't.
    expect(search(db, 'ions sodium')).toHaveLength(1)
    expect(search(db, 'intro sodium')).toEqual([])
  })

  it('counts parts of a file without pages as its viewer does, and never invents a PDF page', () => {
    const long = `${'plain words here. '.repeat(300)}\n\n${'other text there. '.repeat(100)} the zygote divides`
    const doc = material('Notes', long, 'docx')
    const pdf = material('Scan', long, 'pdf')
    const hits = search(db, 'zygote')
    expect(hits.find((h) => h.href.startsWith(`#/view/material/${doc}?`))?.href).toMatch(/page=2&find=zygote$/)
    expect(hits.find((h) => h.href.startsWith(`#/view/material/${pdf}?`))?.href).toBe(`#/view/material/${pdf}?find=zygote`)
  })

  it('shows only a few hits from inside materials, and leaves room for them', () => {
    for (let i = 0; i < 10; i++) material(`File ${i}`, Array.from({ length: 9 }, (_, p) => `[Page ${p + 1}]\nThe enzyme works`).join('\n'))
    for (let i = 0; i < 50; i++) createModule(db, { name: `Enzyme ${i}`, code: null, colour: 'rose', description: null })
    const hits = search(db, 'enzyme')
    expect(hits).toHaveLength(40)
    const inside = hits.filter((h) => h.snippet)
    expect(inside).toHaveLength(6)
    expect(new Set(inside.map((h) => h.title)).size).toBeGreaterThan(2)
    expect(search(db, 'enzyme', 5)).toHaveLength(5)
  })

  it('sees changes at once', () => {
    const id = quiz('Before', ['x?'])
    expect(titles('before')).toEqual(['Before'])
    db.prepare(`UPDATE quizzes SET title = 'After' WHERE id = ?`).run(id)
    expect(titles('before')).toEqual([])
    expect(titles('after')).toEqual(['After'])
    const m = material('Doc', '[Page 1]\nfirst')
    expect(titles('first')).toEqual(['Doc'])
    db.prepare('DELETE FROM materials WHERE id = ?').run(m)
    expect(titles('first')).toEqual([])
  })

  it('finds pages of the app', () => {
    expect(search(db, 'settings')[0]).toMatchObject({ kind: 'page', title: 'Settings', href: '#/settings' })
    expect(titles('backup')).toContain('Data and devices')
  })

  it('with nothing typed: unfinished attempts, modules, pages', () => {
    const quizId = quiz('Osmosis', ['a?'])
    const settings = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const
    const a = startAttempt(db, { quizId, settings, practiceFromAttemptId: null, replaceInProgress: true })
    const old = createModule(db, { name: 'Gone', code: null, colour: 'rose', description: null }).id
    archiveModule(db, old, true)
    const hits = search(db, '  ')
    expect(hits[0]).toMatchObject({ kind: 'quiz', title: 'Osmosis', detail: 'Unfinished attempt · Cell Biology', href: `#/attempt/${a}` })
    expect(hits[1]).toMatchObject({ kind: 'module', title: 'Cell Biology' })
    expect(hits.slice(2).every((h) => h.kind === 'page')).toBe(true)
    expect(hits.length).toBeGreaterThan(5)
  })
})
