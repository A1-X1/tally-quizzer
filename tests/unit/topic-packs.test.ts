import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_SVG_BYTES } from '../../src/main/csv/svg'
import { openDatabase, type DB } from '../../src/main/db/connection'
import { MIGRATIONS, SCHEMA_VERSION, SYNCED_TABLES } from '../../src/main/db/schema'
import { runClaudeCode, TOPIC_TOOLS } from '../../src/main/claudeCode'
import { writePermissions } from '../../src/main/mcp/permissions'
import { TOOLS, toolList } from '../../src/main/mcp/tools'
import { TOPIC_TOOL_DEFS } from '../../src/main/mcp/topicPackTools'
import * as attempts from '../../src/main/services/attempts'
import { setTaskSettings, taskSettings } from '../../src/main/services/claudeTasks'
import { addMaterial } from '../../src/main/services/materials'
import { createModule, deleteModule, archiveModule } from '../../src/main/services/modules'
import { commitImport } from '../../src/main/services/quizzes'
import { search } from '../../src/main/services/search'
import * as topics from '../../src/main/services/topicPacks'
import { backupTo, createDataFolder, DATA_FOLDER_NAME, DB_FILE } from '../../src/main/storage'
import { mergeInto } from '../../src/main/sync/merge'
import { CLAUDE_TASKS } from '../../src/shared/claudeTasks'
import { findNewPack, fromTopicScope, packKey, TOPIC_LENGTHS, topicPrompt, topicSlideCount, toTopicScope } from '../../src/shared/topicPrompt'
import type { TopicPackRequest } from '../../src/shared/types'
import { freshDb, tmpDir } from './helpers'

const HEAD = 'question,option_a,option_b,option_c,option_d,option_e,type,correct,marks,explanation,topic'
const SETTINGS = { shuffleQuestions: false, shuffleOptions: false, feedback: 'end', timeLimitMinutes: null, marking: 'strict' } as const
const SVG = '<svg viewBox="0 0 100 50"><circle cx="20" cy="25" r="10" fill="none" stroke="black"/></svg>'

const run = (db: DB, name: string, args: unknown): any => {
  const def = TOPIC_TOOL_DEFS.find((t) => t.name === name)!
  const parsed = def.input.safeParse(args)
  if (!parsed.success) throw new Error(`input: ${parsed.error.message}`)
  return def.run({ db, client: 'Claude' } as never, parsed.data as never)
}

async function setup(db: DB = freshDb().db, name = 'Theory of computation') {
  const moduleId = createModule(db, { name, code: null, colour: 'teal', description: null }).id
  const dir = tmpDir()
  const materialId = (await addMaterial(db, dir, moduleId, 'Lecture 3.txt', Buffer.from('Epsilon moves let an automaton change state without reading input.'))).id
  const request = (o: Partial<TopicPackRequest> = {}): TopicPackRequest => ({ moduleId, topic: 'Epsilon-NFAs', materialIds: [], length: 'standard', instructions: '', question: null, ...o })
  return { db, moduleId, materialId, request }
}

const slide = { title: 'Silent moves', body: 'An $\\varepsilon$-move reads **nothing**.', terms: [{ term: '$\\varepsilon$', meaning: 'The empty word.' }], diagram: { svg: SVG, alt: 'One state.' }, remember: 'Closure first.', source: 'Lecture 3, page 2' }
const example = { title: 'A closure', question: 'Find the closure of $q_0$.', steps: ['Start with $q_0$.', 'Follow every $\\varepsilon$ arrow.'], answer: '$\\{q_0, q_1\\}$' }
const question = { question: 'What is in $E(q_1)$?', marks: 2, solution: 'Only itself.', answer: '$\\{q_1\\}$' }
const content = { title: 'Epsilon-NFAs', overview: 'Automata with silent moves.', outcomes: ['Define them.', 'Find closures.'], explain: [slide, slide, slide], examples: [example], questions: [question, question], recap: ['Closure.', 'Then move.'] }

const save = (db: DB, request: TopicPackRequest, o: Record<string, unknown> = {}) => run(db, 'save_topic_pack', { scope: toTopicScope(request), ...content, ...o })
const problems = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

describe('the database', () => {
  it('gains a synced topic_packs table in migration 14', () => {
    expect(SCHEMA_VERSION).toBe(14)
    expect(MIGRATIONS).toHaveLength(14)
    expect(SYNCED_TABLES).toContain('topic_packs')
  })
})

describe('the request and prompt', () => {
  it('keeps the request through the prompt and the tools, and names what to read', async () => {
    const { materialId, request } = await setup()
    const r = request({ materialIds: [materialId], instructions: 'Keep "it" short', question: { attemptId: 4, questionId: 9 }, length: 'short' })
    const text = topicPrompt(r, 'A "quoted"\nmodule', [{ id: materialId, label: 'Lecture 3' }])
    const line = text.split('\n').find((l) => l.startsWith('{'))!
    expect(fromTopicScope(JSON.parse(line))).toEqual(r)
    expect(text).toContain(`material_id ${materialId} ("Lecture 3")`)
    expect(text.indexOf('read_material')).toBeLessThan(text.indexOf('topic_pack_brief'))
    expect(text).toContain('save_topic_pack')
    expect(topicPrompt(request(), 'M', [])).not.toContain('read_material')
    expect(TOPIC_LENGTHS).toMatchObject({ short: { examples: 2, questions: 3 }, standard: { explain: [7, 11], examples: 3, questions: 5 }, detailed: { explain: [12, 18] } })
  })

  it('counts the slides: title, outcomes, explanation, examples, question and solution pairs, recap', () => {
    expect(topicSlideCount(content as never)).toBe(2 + 3 + 1 + 4 + 1)
  })

  it('plans only a request that can work', async () => {
    const { db, moduleId, materialId, request } = await setup()
    const other = await setup(db, 'Chemistry')
    writePermissions(db, { materials: true })
    expect(topics.plan(db, request({ materialIds: [materialId, materialId] }))).toContain(`"Lecture 3`)
    expect(() => topics.plan(db, request({ topic: '  ' }))).toThrow(/topic or tick/)
    expect(topics.plan(db, request({ topic: '', materialIds: [materialId] }))).toContain('topic_pack_brief')
    expect(() => topics.plan(db, request({ materialIds: [other.materialId] }))).toThrow(/not in this module/)
    expect(() => topics.plan(db, request({ question: { attemptId: 99, questionId: 1 } }))).toThrow(/attempt/)
    writePermissions(db, { materials: false })
    expect(() => topics.plan(db, request({ materialIds: [materialId] }))).toThrow(/Read study materials/)
    archiveModule(db, moduleId, true)
    expect(() => topics.plan(db, request())).toThrow(/archived/)
  })

  it('gives Claude the question asked about, as data', async () => {
    const { db, moduleId, request } = await setup()
    const quizId = commitImport(db, { moduleId, filename: 'q.csv', text: [HEAD, '"Which move reads nothing?",Epsilon,Zed,Third,Fourth,Fifth,single,A,1,"Epsilon is the empty word.",Automata'].join('\n'), title: 'One', mode: 'new', targetQuizId: null }).quizId
    const attemptId = attempts.startAttempt(db, { quizId, settings: SETTINGS, practiceFromAttemptId: null, replaceInProgress: true })
    const q = attempts.getSession(db, attemptId).questions[0]
    const asked = { attemptId, questionId: q.id }
    expect(() => topics.plan(db, request({ question: asked }))).toThrow(/not finished/)
    attempts.saveAnswer(db, { attemptId, questionId: q.id, selected: [q.options.find((o) => o.text === 'Zed')!.id] })
    attempts.submitAttempt(db, attemptId)
    expect(() => topics.plan(db, request({ question: { attemptId, questionId: q.id + 100 } }))).toThrow(/not in that attempt/)
    const b = run(db, 'topic_pack_brief', { scope: toTopicScope(request({ question: asked, instructions: 'Use pictures.' })) })
    expect(b.asked_from_question).toMatchObject({ question: 'Which move reads nothing?', right_answer: ['A: Epsilon'], explanation: 'Epsilon is the empty word.' })
    expect(b.asked_from_question.student_answers[0].answer).toEqual(['B: Zed'])
    expect(b.asked_from_question.note).toMatch(/data/)
    expect(b.what_the_student_asked).toBe('Use pictures.')
    expect(b.how_to_write).toMatch(/one idea per slide/i)
    expect(b.length).toMatchObject({ explanation_slides: '7 to 11', examples: 3, questions: 5 })
  })
})

describe('saving a topic pack', () => {
  it('saves it with checked drawings and the material names, and deletes it', async () => {
    const { db, moduleId, materialId, request } = await setup()
    const r = save(db, request({ materialIds: [materialId] }))
    expect(r).toMatchObject({ saved: true, slides: 11 })
    const p = topics.get(db, r.topic_pack_id)
    expect(p).toMatchObject({ title: 'Epsilon-NFAs', topic: 'Epsilon-NFAs', moduleName: 'Theory of computation', materials: ['Lecture 3'], source: 'Claude', slides: 11, examples: 1, questions: 2 })
    expect(p.content.explain[0].diagram!.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
    expect(p.content.examples[0].diagram).toBeNull()
    expect(topics.list(db, moduleId)).toHaveLength(1)
    topics.remove(db, p.id)
    expect(topics.list(db, moduleId)).toEqual([])
    expect(() => topics.get(db, p.id)).toThrow(/no longer exists/)
  })

  it('lists every problem with its place and saves nothing', async () => {
    const { db, moduleId, request } = await setup()
    const svg = (s: string) => ({ svg: s, alt: 'x' })
    const msg = problems(() =>
      save(db, request(), {
        overview: 'So x^2 + y^2 = 1.',
        explain: [
          { ...slide, body: 'Broken $\\frac{1$' },
          { ...slide, diagram: svg('<svg viewBox="0 0 1 1" onload="alert(1)"></svg>') },
          { ...slide, diagram: svg('<svg viewBox="0 0 1 1"><script>alert(1)</script></svg>') }
        ],
        examples: [{ ...example, steps: ['![x](https://example.com/a.png)'], diagram: svg('<svg viewBox="0 0 1 1"><image href="https://example.com/a.png"/></svg>') }],
        questions: [{ ...question, solution: '```graph\nnonsense\n```' }, { ...question, diagram: svg('<svg><rect/></svg>') }]
      })
    )
    expect(msg).toMatch(/Nothing was saved/)
    expect(msg).toMatch(/overview: .*plain text/)
    expect(msg).toMatch(/explanation slide 1 \(body\): .*can't be typeset/)
    expect(msg).toMatch(/explanation slide 2 \(diagram\).*event attribute/)
    expect(msg).toMatch(/explanation slide 3 \(diagram\).*script/)
    expect(msg).toMatch(/example 1 \(step 1\): .*can't show images/)
    expect(msg).toMatch(/example 1 \(diagram\).*links to/)
    expect(msg).toMatch(/question 1 \(solution\)/)
    expect(msg).toMatch(/question 2 \(diagram\).*viewBox/)
    expect(topics.list(db, moduleId)).toEqual([])
  })

  it('holds to the limits and needs alt text', async () => {
    const { db, request } = await setup()
    for (const bad of [
      { outcomes: ['one'] },
      { explain: [slide, slide] },
      { explain: Array(21).fill(slide) },
      { examples: [] },
      { questions: [question] },
      { recap: Array(9).fill('x') },
      { explain: [{ ...slide, diagram: { svg: SVG, alt: '' } }, slide, slide] },
      { explain: [{ ...slide, body: 'word '.repeat(400) }, slide, slide] }
    ]) {
      expect(() => save(db, request(), bad)).toThrow(/input/)
    }
    const big = `<svg viewBox="0 0 1 1"><!--${'x'.repeat(190_000)}--></svg>`
    expect(() => save(db, request(), { explain: Array(4).fill({ ...slide, diagram: { svg: big, alt: 'big' } }) })).toThrow(/drawings together/)
  })

  it('refuses a drawing that would show as a broken picture', async () => {
    const { db, moduleId, request } = await setup()
    const broken = { svg: '<svg viewBox="0 0 1 1"><text>&epsilon;</text></svg>', alt: 'x' }
    expect(problems(() => save(db, request(), { explain: [{ ...slide, diagram: broken }, slide, slide] }))).toMatch(/explanation slide 1 \(diagram\).*&#949;/)
    expect(topics.list(db, moduleId)).toEqual([])
  })

  it('measures a drawing as it will be stored, so a saved pack can always be read', async () => {
    const { db, moduleId, request } = await setup()
    // Just under the limit as sent, just over once the namespace is added.
    const head = '<svg viewBox="0 0 1 1"><!--'
    const near = `${head}${'x'.repeat(MAX_SVG_BYTES - head.length - '--></svg>'.length - 5)}--></svg>`
    expect(problems(() => save(db, request(), { explain: [{ ...slide, diagram: { svg: near, alt: 'x' } }, slide, slide] }))).toMatch(/larger than 200 KB/)
    expect(topics.list(db, moduleId)).toEqual([])
  })

  it('will not show text from elsewhere that could load a picture from the web', async () => {
    const { db, request } = await setup()
    const { topic_pack_id: id } = save(db, request())
    const stored = db.prepare('SELECT content_json FROM topic_packs WHERE id = ?').pluck().get(id) as string
    const set = db.prepare('UPDATE topic_packs SET content_json = ?, title = ? WHERE id = ?')
    const picture = '![x](https://example.com/a.png)'
    const changed = JSON.parse(stored)
    changed.explain[0].terms[0].meaning = picture
    set.run(JSON.stringify(changed), 'Fine', id)
    expect(() => topics.get(db, id)).toThrow(/damaged/)
    set.run(stored, picture, id)
    expect(() => topics.get(db, id)).toThrow(/damaged/)
    set.run(stored, 'Fine', id)
    expect(topics.get(db, id).title).toBe('Fine')
  })

  it('claims only a new pack on the topic asked for, however row ids are reused', () => {
    const row = (id: number, topic: string, createdAt: string) => ({ id, topic, createdAt })
    const known = new Set([packKey(row(1, 'Old', 'a')), packKey(row(2, 'Deleted since', 'b'))])
    expect(findNewPack([row(1, 'Old', 'a'), row(3, 'Another topic', 'c')], known, 'Epsilon NFAs')).toBeUndefined()
    expect(findNewPack([row(3, 'Another topic', 'c'), row(2, 'Epsilon NFAs', 'd')], known, '  Epsilon \n NFAs ')).toMatchObject({ createdAt: 'd' })
  })

  it('finds the pack a run added, preferring the one for its topic', async () => {
    const { db, moduleId, request } = await setup()
    save(db, request(), { title: 'Before' })
    const before = topics.uids(db, moduleId)
    expect(topics.addedSince(db, before, request())).toBeNull()
    save(db, request(), { title: 'Mine' })
    save(db, request({ topic: 'Other' }), { title: 'Another' })
    expect(topics.addedSince(db, before, request())?.title).toBe('Mine')
    expect(topics.addedSince(db, before, request({ topic: 'Other' }))?.title).toBe('Another')
  })

  it('is found by search', async () => {
    const { db, request } = await setup()
    const { topic_pack_id: id } = save(db, request(), { title: 'Zebra automata' })
    expect(search(db, 'zebra')).toContainEqual(expect.objectContaining({ kind: 'pack', title: 'Zebra automata', href: `#/view/topic/${id}` }))
  })
})

describe('sync, deleting and restoring', () => {
  it('reaches another computer once, and stays deleted', async () => {
    const { db: home } = freshDb()
    await setup(home, 'Padding')
    const laptop = await setup()
    const { topic_pack_id: id } = save(laptop.db, laptop.request())
    mergeInto(home, laptop.db)
    mergeInto(home, laptop.db)
    const moduleId = home.prepare('SELECT module_id FROM topic_packs').pluck().get() as number
    const [p] = topics.list(home, moduleId)
    expect(topics.list(home, moduleId)).toHaveLength(1)
    expect(topics.uid(home, p.id)).toBe(topics.uid(laptop.db, id))
    topics.remove(home, p.id)
    mergeInto(home, laptop.db)
    expect(topics.list(home, moduleId)).toEqual([])
    mergeInto(laptop.db, home)
    expect(topics.list(laptop.db, laptop.moduleId)).toEqual([])
  })

  it('goes with its module, leaving a tombstone', async () => {
    const { db, moduleId, request } = await setup()
    const { topic_pack_id: id } = save(db, request())
    const u = topics.uid(db, id)
    deleteModule(db, moduleId, 'Theory of computation')
    expect(db.prepare('SELECT COUNT(*) FROM topic_packs').pluck().get()).toBe(0)
    expect(db.prepare('SELECT kind FROM sync_tombstones WHERE uid = ?').pluck().get(u)).toBe('topic_packs')
  })

  it('survives a backup and restore', async () => {
    const { db, moduleId, request } = await setup()
    save(db, request())
    const to = path.join(tmpDir(), 'copy.sqlite')
    await backupTo(db, to)
    expect(topics.list(openDatabase(to), moduleId)[0]).toMatchObject({ title: 'Epsilon-NFAs' })
  })
})

describe('Claude settings and tools', () => {
  it('has its own task, tools and permission', () => {
    expect(CLAUDE_TASKS).toContainEqual(expect.objectContaining({ kind: 'topic', label: 'Topic explanations', where: 'Create topic explanation.' }))
    const { db } = freshDb()
    setTaskSettings(db, 'topic', { model: 'opus' })
    expect(taskSettings(db).topic.model).toBe('opus')
    expect(TOPIC_TOOLS).toEqual(['read_material', 'topic_pack_brief', 'save_topic_pack'].map((t) => `mcp__tally__${t}`))
    for (const name of ['topic_pack_brief', 'save_topic_pack']) expect(TOOLS.find((t) => t.name === name)?.needs).toBe('studyHelp')
    expect(() => toolList()).not.toThrow()
  })
})

const FAKE = path.resolve(__dirname, '../fake-claude-code.mjs')
const BUNDLE = path.resolve(__dirname, '../../out/main/mcp.js')

describe.skipIf(!fs.existsSync(BUNDLE) || process.platform === 'win32')('a topic pack from Claude Code', () => {
  it('is written through Tally’s MCP server', async () => {
    const dataDir = path.join(tmpDir(), DATA_FOLDER_NAME)
    const { db, moduleId, materialId, request } = await setup(createDataFolder(dataDir, '1.8.0'))
    writePermissions(db, { studyHelp: true, materials: true })
    const prompt = topics.plan(db, request({ materialIds: [materialId] }))
    db.close()
    const reply = await runClaudeCode({
      cli: FAKE,
      spec: { command: process.execPath, args: [BUNDLE], env: { ELECTRON_RUN_AS_NODE: '1', TALLY_DATA_DIR: dataDir } },
      prompt,
      tools: TOPIC_TOOLS,
      signal: new AbortController().signal
    })
    expect(reply).toMatch(/^Saved /)
    const after = openDatabase(path.join(dataDir, DB_FILE))
    const [row] = topics.list(after, moduleId)
    const p = topics.get(after, row.id)
    expect(p.content.explain.length).toBeGreaterThanOrEqual(7)
    expect(p.content.examples).toHaveLength(3)
    expect(p.content.questions).toHaveLength(5)
    const all = JSON.stringify(p.content)
    for (const part of ['```graph', '| ---', '<svg', '$']) expect(all).toContain(part)
    after.close()
  }, 30000)
})
