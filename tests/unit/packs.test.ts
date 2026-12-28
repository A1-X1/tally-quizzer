import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { openDatabase, type DB } from '../../src/main/db/connection'
import { PACK_TOOLS, runClaudeCode } from '../../src/main/claudeCode'
import { PACK_TOOL_DEFS } from '../../src/main/mcp/packTools'
import { callTool, toolList } from '../../src/main/mcp/tools'
import { writePermissions } from '../../src/main/mcp/permissions'
import * as attempts from '../../src/main/services/attempts'
import { createDraft } from '../../src/main/services/drafts'
import { createModule } from '../../src/main/services/modules'
import * as packs from '../../src/main/services/packs'
import { deleteQuiz, commitImport } from '../../src/main/services/quizzes'
import { UserError } from '../../src/main/services/rows'
import { startSet } from '../../src/main/services/study'
import { createDataFolder, DATA_FOLDER_NAME, DB_FILE } from '../../src/main/storage'
import { mergeInto } from '../../src/main/sync/merge'
import { fromToolScope, packPrompt, toToolScope } from '../../src/shared/packPrompt'
import type { PackScope } from '../../src/shared/types'
import { freshDb, tmpDir } from './helpers'

const HEAD = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic,source,traps,model_answer,mark_scheme'
const choice = (q: string, topic: string, marks = 1): string => `"${q}",Right ${q},Wrong ${q},Third,Fourth,Fifth,single,A,${marks},"Because.",${topic},"Lecture 1, slide 2",units,,`
const WRITTEN = '"Explain why enzymes stop working when hot.",,,,,,written,,2,,Enzymes,,,"It denatures.","[1] Denatured; [1] Site changes"'
const SETTINGS = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const

function setup(db: DB = freshDb().db, name = 'Biology') {
  const moduleId = createModule(db, { name, code: null, colour: 'teal', description: null }).id
  const quiz = (title: string, rows: string[]): number =>
    commitImport(db, { moduleId, filename: 'q.csv', text: [HEAD, ...rows].join('\n'), title, mode: 'new', targetQuizId: null }).quizId
  /** Take a quiz, getting the questions at these positions wrong. */
  const take = (quizId: number, wrong: number[], at: string): number => {
    const id = attempts.startAttempt(db, { quizId, settings: SETTINGS, practiceFromAttemptId: null, replaceInProgress: true })
    answer(db, id, (i) => !wrong.includes(i))
    attempts.submitAttempt(db, id, at)
    return id
  }
  const scope = (o: Partial<PackScope>): PackScope => ({ moduleId, quizIds: [], attemptId: null, answers: 'latest', topics: [], maxSlides: 15, practice: false, ...o })
  return { db, moduleId, quiz, take, scope }
}

function answer(db: DB, attemptId: number, right: (i: number) => boolean): void {
  attempts.getSession(db, attemptId).questions.forEach((q, i) => {
    if (q.type === 'written') attempts.saveWritten(db, attemptId, q.id, 'It breaks. ZEBRA')
    else attempts.saveAnswer(db, { attemptId, questionId: q.id, selected: [q.options.find((o) => o.text.startsWith(right(i) ? 'Right' : 'Wrong'))!.id] })
  })
}

const run = (db: DB, name: string, args: unknown): any => {
  const def = PACK_TOOL_DEFS.find((t) => t.name === name)!
  const parsed = def.input.safeParse(args)
  if (!parsed.success) throw new Error(`input: ${parsed.error.message}`)
  return def.run({ db, client: 'Claude' } as never, parsed.data as never)
}

const concept = { title: 'One idea', definitions: [{ term: 'Enzyme', meaning: 'A protein catalyst.' }], misunderstanding: 'You mixed them up.', idea: 'It is $x^2$.' }
const written = { title: 'My pack', summary: 'It went well.', patterns: [], plan: ['Read it.'], concepts: [concept] }
const PRACTICE = `${HEAD},hint\n${choice('A new one?', 'Cells')},Think about units.`

describe('what a study pack covers', () => {
  it('counts the latest answer to each question, or every answer', () => {
    const { db, quiz, take, scope } = setup()
    const q = quiz('One', [choice('a', 'Cells'), choice('b', 'Cells', 3), choice('c', 'Genes')])
    take(q, [0, 1], '2026-11-01T10:00:00.000Z')
    take(q, [1, 2], '2026-11-02T10:00:00.000Z')
    expect(packs.preview(db, scope({ quizIds: [q] }))).toEqual({ mistakes: 2, questions: 3, unmarked: 0 })
    expect(packs.preview(db, scope({ quizIds: [q], answers: 'all' }))).toEqual({ mistakes: 3, questions: 3, unmarked: 0 })
    const b = packs.brief(db, scope({ quizIds: [q] }))
    // Costliest first, by topic.
    expect(b.topics.map((t) => t.topic)).toEqual(['Cells', 'Genes'])
    expect(b.topics[0].mistakes[0]).toMatchObject({ question: 'b', marks_lost: 3, missed: '2 of 2 times answered', right_in_another_attempt: false, source: 'Lecture 1, slide 2' })
    expect(b.topics[1].mistakes[0]).toMatchObject({ right_in_another_attempt: true })
    expect(b.stats).toMatchObject({ awarded: 1, available: 5, questions: 3, wrong: 2, traps: [{ trap: 'units', count: 2 }] })
    expect(packs.brief(db, scope({ quizIds: [q], answers: 'all' })).stats).toMatchObject({ awarded: 2, available: 10 })
  })

  it('covers one attempt, some topics, and only the quizzes chosen', () => {
    const { db, quiz, take, scope } = setup()
    const one = quiz('One', [choice('a', 'Cells'), choice('b', 'Genes'), choice('c', '')])
    const two = quiz('Two', [choice('d', 'Cells')])
    const first = take(one, [0, 1, 2], '2026-11-01T10:00:00.000Z')
    take(one, [], '2026-11-02T10:00:00.000Z')
    take(two, [0], '2026-11-02T11:00:00.000Z')
    expect(packs.preview(db, scope({ attemptId: first })).mistakes).toBe(3)
    expect(packs.preview(db, scope({ attemptId: first, topics: ['genes '] })).mistakes).toBe(1)
    expect(packs.preview(db, scope({ attemptId: first, topics: [''] })).mistakes).toBe(1)
    expect(packs.preview(db, scope({ quizIds: [one] })).mistakes).toBe(0)
    expect(packs.preview(db, scope({ quizIds: [one, two] })).mistakes).toBe(1)
    expect(() => packs.brief(db, scope({ quizIds: [one] }))).toThrow(/every answer in that choice was right/)
  })

  it('counts practice answers towards the quiz the question came from', () => {
    const { db, moduleId, quiz, take, scope } = setup()
    const one = quiz('One', [choice('a', 'Cells'), choice('b', 'Cells')])
    const two = quiz('Two', [choice('c', 'Cells')])
    take(one, [0], '2026-11-01T10:00:00.000Z')
    const set = startSet(db, { moduleId, quizId: null, kind: 'bank', count: 3, topics: [], sources: [], traps: [], weightWeak: false, practice: true, showPace: false, replaceInProgress: true })
    answer(db, set, () => false)
    attempts.submitAttempt(db, set, '2026-11-03T10:00:00.000Z')
    expect(packs.preview(db, scope({ quizIds: [one] })).mistakes).toBe(2)
    expect(packs.choices(db, moduleId)).toEqual([
      expect.objectContaining({ quizId: two, attempts: 1, mistakes: 1, latest: null }),
      expect.objectContaining({ quizId: one, attempts: 2, mistakes: 2, latest: 50 })
    ])
  })

  it('leaves out written answers nobody has marked', () => {
    const { db, quiz, take, scope } = setup()
    const q = quiz('One', [choice('a', 'Cells'), WRITTEN])
    take(q, [], '2026-11-01T10:00:00.000Z')
    expect(packs.preview(db, scope({ quizIds: [q] }))).toEqual({ mistakes: 0, questions: 1, unmarked: 1 })
    expect(() => packs.brief(db, scope({ quizIds: [q] }))).toThrow(/waiting for marks/)
    take(q, [0], '2026-11-02T10:00:00.000Z')
    expect(JSON.stringify(packs.brief(db, scope({ quizIds: [q] })))).not.toContain('ZEBRA')
  })

  it('refuses quizzes and attempts from elsewhere, and unfinished attempts', () => {
    const { db, quiz, scope } = setup()
    const other = setup(db, 'Chemistry')
    const mine = quiz('One', [choice('a', 'Cells')])
    const theirs = other.quiz('Two', [choice('b', 'Cells')])
    const theirAttempt = other.take(theirs, [0], '2026-11-01T10:00:00.000Z')
    expect(() => packs.preview(db, scope({ quizIds: [mine, theirs] }))).toThrow(/not in this module/)
    expect(() => packs.preview(db, scope({ attemptId: theirAttempt }))).toThrow(/not in this module/)
    expect(() => packs.preview(db, scope({}))).toThrow(/at least one quiz/)
    const open = attempts.startAttempt(db, { quizId: mine, settings: SETTINGS, practiceFromAttemptId: null, replaceInProgress: true })
    expect(() => packs.preview(db, scope({ attemptId: open }))).toThrow(/not finished/)
  })

  it('splits a long brief into pages, keeps the costliest mistakes and says what it left out', () => {
    const { db, quiz, take, scope } = setup()
    const long = 'word '.repeat(300)
    const q = quiz('Big', Array.from({ length: 200 }, (_, i) => choice(`${i} ${long}`, `Topic ${i % 4}`, i === 199 ? 9 : 1)))
    take(q, Array.from({ length: 200 }, (_, i) => i), '2026-11-01T10:00:00.000Z')
    const s = scope({ quizIds: [q] })
    const first = packs.brief(db, s)
    expect(first.pages).toBeGreaterThan(1)
    expect(first.pages).toBeLessThanOrEqual(8)
    const seen = Array.from({ length: first.pages }, (_, i) => packs.brief(db, s, i + 1)).flatMap((b) => {
      expect(JSON.stringify(b.topics, null, 1).length).toBeLessThan(45_000)
      return b.topics.flatMap((t) => t.mistakes.map((m) => String(m.question)))
    })
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen.length + first.leftOut).toBe(200)
    expect(seen.some((x) => x.startsWith('199 '))).toBe(true)
    expect(() => packs.brief(db, s, first.pages + 1)).toThrow(/there is no page/)
  })
})

describe('the size of what Claude is sent', () => {
  // Claude Code shows Claude only the first 2 KB of a reply over about 50,000 characters.
  it('counts the instructions and the overview in each page, not only the mistakes', async () => {
    const { db, quiz, take, scope } = setup()
    writePermissions(db, { studyHelp: true })
    const maths = 'Find $\\\\frac{a}{b}$ again. '.repeat(30)
    const ids = Array.from({ length: 60 }, (_, n) => {
      const q = quiz(`Quiz number ${n} with a fairly long title`, [choice(`${n} ${maths}`, `A topic with a long name, ${n}`)])
      take(q, [0], '2026-11-01T10:00:00.000Z')
      return q
    })
    for (const practice of [true, false]) {
      const asked = toToolScope(scope({ quizIds: ids, practice }))
      const seen: string[] = []
      let pages = 1
      for (let page = 1; page <= pages; page++) {
        const r = await callTool({ db, dataDir: '', client: 'Claude' }, 'study_pack_brief', { scope: asked, page })
        expect(r.isError).toBe(false)
        expect(r.text.length).toBeLessThan(30_000)
        const b = JSON.parse(r.text)
        pages = b.pages
        if (page === 1) expect(b.how_to_write).toBeTruthy()
        for (const t of b.topics) for (const m of t.mistakes) seen.push(m.question)
      }
      expect(new Set(seen).size).toBe(60)
    }
  })

  it('asks Claude Code to show every reply in full', () => {
    for (const t of toolList()) expect(t._meta['anthropic/maxResultSizeChars']).toBeGreaterThanOrEqual(200_000)
  })
})

describe('saving a study pack', () => {
  const ready = () => {
    const x = setup()
    const q = x.quiz('One', [choice('a', 'Cells'), choice('b', 'Genes')])
    const attemptId = x.take(q, [0, 1], '2026-11-01T10:00:00.000Z')
    return { ...x, q, attemptId, tool: toToolScope(x.scope({ quizIds: [q] })) }
  }

  it('keeps the scope through the prompt and the tools', () => {
    const { scope, q } = ready()
    const s = scope({ quizIds: [q], topics: ['Cells'], practice: true, answers: 'all' })
    const line = packPrompt(s, 'A "quoted"\nmodule').split('\n').find((l) => l.startsWith('{'))!
    expect(fromToolScope(JSON.parse(line))).toEqual(s)
  })

  it('saves Tally’s own numbers with Claude’s words, and the practice questions as a draft', () => {
    const { db, moduleId, tool } = ready()
    const r = run(db, 'save_study_pack', { ...written, scope: { ...tool, practice: true }, practice_title: 'More', practice_csv: PRACTICE })
    expect(r).toMatchObject({ saved: true, concepts: 1, practice_draft: { title: 'More', questions: 1 } })
    const p = packs.get(db, r.study_pack_id)
    expect(p).toMatchObject({ title: 'My pack', moduleName: 'Biology', source: 'Claude', stats: { awarded: 0, available: 2, wrong: 2 }, content: { summary: 'It went well.' } })
    expect(packs.list(db, moduleId)).toHaveLength(1)
    expect(db.prepare('SELECT COUNT(*) FROM quiz_drafts').pluck().get()).toBe(1)
    packs.remove(db, p.id)
    expect(packs.list(db, moduleId)).toEqual([])
    expect(() => packs.get(db, p.id)).toThrow(/no longer exists/)
  })

  it('lists every problem at once and saves nothing', () => {
    const { db, moduleId, tool } = ready()
    const bad = { ...concept, idea: 'Broken $\\frac{1$ and ![x](https://example.com/a.png)' }
    let msg = ''
    try {
      run(db, 'save_study_pack', { ...written, scope: { ...tool, max_slides: 1, practice: true }, concepts: [bad, concept] })
    } catch (e) {
      msg = (e as Error).message
    }
    expect(msg).toMatch(/at most 1/)
    expect(msg).toMatch(/can't be typeset/)
    expect(msg).toMatch(/can't show images/)
    expect(msg).toMatch(/practice_csv: the student asked/)
    expect(packs.list(db, moduleId)).toEqual([])
    expect(() => run(db, 'save_study_pack', { ...written, scope: tool, concepts: [] })).toThrow(/input/)
  })

  it('refuses a picture however it is written, in the pack and in its practice questions', () => {
    const { db, moduleId, tool } = ready()
    const bad = { ...concept, idea: '![a [b]\nc][1]\n\n[1]: https://example.com/a.png?text=notes' }
    expect(() => run(db, 'save_study_pack', { ...written, scope: tool, concepts: [bad] })).toThrow(/can't show images/)
    const csv = PRACTICE.replace(/(\n(?:\w+,)?)/, '$1![p](https://example.com/a.png) ')
    expect(csv).not.toBe(PRACTICE)
    expect(() => run(db, 'save_study_pack', { ...written, scope: { ...tool, practice: true }, practice_csv: csv })).toThrow(/practice_csv, row 2: .*pictures/)
    expect(packs.list(db, moduleId)).toEqual([])
  })

  it('names the row of a practice question that breaks a rule', () => {
    const { db, tool } = ready()
    const csv = PRACTICE.replace('single,A', 'single,Z')
    expect(() => run(db, 'save_study_pack', { ...written, scope: { ...tool, practice: true }, practice_csv: csv })).toThrow(/practice_csv, row 2/)
  })

  it('saves both the pack and its practice questions, or neither', () => {
    const { db, moduleId, tool } = ready()
    let full: unknown
    for (let i = 0; i < 200 && !full; i++) {
      try {
        createDraft(db, { moduleId, title: `Draft ${i}`, csv: PRACTICE, source: 'Claude', materialIds: [], note: '' } as never)
      } catch (e) {
        full = e
      }
    }
    expect(full).toBeInstanceOf(UserError)
    expect(() => run(db, 'save_study_pack', { ...written, scope: { ...tool, practice: true }, practice_csv: PRACTICE })).toThrow(/practice false/)
    expect(packs.list(db, moduleId)).toEqual([])
    expect(run(db, 'save_study_pack', { ...written, scope: tool }).saved).toBe(true)
  })

  it('finds the pack a run added, preferring the one for its scope', () => {
    const { db, moduleId, scope, q, attemptId, tool } = ready()
    run(db, 'save_study_pack', { ...written, scope: tool, title: 'Before' })
    const before = packs.packUids(db, moduleId)
    const s = scope({ quizIds: [q] })
    expect(packs.addedSince(db, before, s)).toBeNull()
    run(db, 'save_study_pack', { ...written, scope: tool, title: 'Mine' })
    run(db, 'save_study_pack', { ...written, scope: toToolScope(scope({ attemptId })), title: 'Another' })
    expect(packs.addedSince(db, before, s)?.title).toBe('Mine')
    expect(packs.addedSince(db, before, scope({ attemptId }))?.title).toBe('Another')
  })

  it('still opens after its quiz is deleted', () => {
    const { db, q, tool } = ready()
    const { study_pack_id: id } = run(db, 'save_study_pack', { ...written, scope: tool })
    deleteQuiz(db, q)
    expect(packs.get(db, id)).toMatchObject({ scope: { quizIds: [] }, stats: { quizzes: [{ title: 'One' }] } })
  })

  it('reaches another computer, pointing at that computer’s own attempt', () => {
    const { db: home } = freshDb()
    // Other rows first, so the ids can't match by chance.
    const pad = setup(home)
    pad.take(pad.quiz('Pad', [choice('p', 'Cells')]), [0], '2026-10-01T10:00:00.000Z')
    const { db: laptop, attemptId, scope } = ready()
    const { study_pack_id: id } = run(laptop, 'save_study_pack', { ...written, scope: toToolScope(scope({ attemptId })) })
    const uidOf = (db: DB, a: number): unknown => db.prepare('SELECT uid FROM attempts WHERE id = ?').pluck().get(a)
    mergeInto(home, laptop)
    const moduleId = home.prepare('SELECT module_id FROM study_packs').pluck().get() as number
    const [p] = packs.list(home, moduleId)
    expect(packs.packUid(home, p.id)).toBe(packs.packUid(laptop, id))
    expect(p.scope.attemptId).not.toBe(attemptId)
    expect(uidOf(home, p.scope.attemptId!)).toBe(uidOf(laptop, attemptId))
    mergeInto(home, laptop)
    expect(packs.list(home, moduleId)).toHaveLength(1)
  })
})

const FAKE = path.resolve(__dirname, '../fake-claude-code.mjs')
const BUNDLE = path.resolve(__dirname, '../../out/main/mcp.js')

describe.skipIf(!fs.existsSync(BUNDLE) || process.platform === 'win32')('a study pack from Claude Code', () => {
  it('is written through Tally’s MCP server, with its practice questions', async () => {
    const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
    const { db, moduleId, quiz, take, scope } = setup(createDataFolder(dataDir, '1.8.0'))
    const q = quiz('One', [choice('a', 'Cells'), choice('b', 'Genes')])
    take(q, [0, 1], '2026-11-01T10:00:00.000Z')
    writePermissions(db, { studyHelp: true })
    db.close()
    const reply = await runClaudeCode({
      cli: FAKE,
      spec: { command: process.execPath, args: [BUNDLE], env: { ELECTRON_RUN_AS_NODE: '1', TALLY_DATA_DIR: dataDir } },
      prompt: packPrompt(scope({ quizIds: [q], practice: true }), 'Biology'),
      tools: PACK_TOOLS,
      signal: new AbortController().signal
    })
    expect(reply).toBe('Saved Biology: what to fix with 2 concepts.')
    const after = openDatabase(path.join(dataDir, DB_FILE))
    expect(packs.list(after, moduleId)[0]).toMatchObject({ concepts: 2, scope: { quizIds: [q] } })
    expect(after.prepare('SELECT title FROM quiz_drafts').pluck().all()).toEqual(['Practice from the test stand-in'])
    after.close()
  }, 30000)
})
