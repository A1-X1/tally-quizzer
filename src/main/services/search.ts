import type { DB } from '../db/connection'
import type { SearchHit, SearchKind } from '../../shared/types'
import { excerpt, findWord, fold, isUnspaced, plainLine, queryWords } from '../../shared/searchText'
import { readClock } from '../sync/engine'
import { inProgress } from './attempts'
import { splitPages } from './viewer'

/*
 * Quick search reads everything it looks through into memory once and keeps it until something
 * in the database changes, so each letter typed costs a few milliseconds. Question text and
 * materials, which are slow to prepare, are kept through changes to anything else.
 */

/** Hits from inside materials: enough to choose from, few enough to leave room. */
const MAX_INSIDE = 6
const MAX_PER_MATERIAL = 2
/** Room kept for questions when many titles match. */
const MIN_QUESTIONS = 10

interface Item {
  hit: SearchHit
  archived: boolean
  /** The title, folded. */
  title: string
  /** Other names for the thing itself: a code, a file name. */
  also: string
  /** Where it is. Words can match here, but not all of them. */
  place: string
}

interface QuestionText {
  prompt: string
  stem: string | null
  line: string
  folded: string
  stemLine: string
  stemFolded: string
}

interface Question {
  text: QuestionText
  quizId: number
  detail: string
  topic: string
  place: string
  archived: boolean
}

interface MaterialText {
  sha: string
  pages: { page: number | null; label: string; text: string; folded: string }[]
}

interface Material {
  id: number
  label: string
  module: string
  kind: string
  archived: boolean
  text: MaterialText
}

interface Note {
  /** What was written, first to last in how much it says about the note. */
  fields: { line: string; folded: string }[]
  place: string
  detail: string
  href: string
  archived: boolean
}

interface Index {
  clock: number
  items: Item[]
  questions: Question[]
  materials: Material[]
  notes: Note[]
  questionText: Map<number, QuestionText>
  materialText: Map<number, MaterialText>
}

const indexes = new WeakMap<DB, Index>()

// ---------------------------------------------------------------------------
// Pages of the app

const APP_PAGES: { title: string; detail: string; href: string; words: string }[] = [
  { title: 'Dashboard', detail: 'Your scores and progress', href: '#/', words: 'home statistics progress' },
  { title: 'Modules', detail: 'All your modules', href: '#/modules', words: 'subjects courses' },
  { title: 'New quiz', detail: 'Import a CSV or create one with AI', href: '#/upload', words: 'add upload import csv create' },
  { title: 'History', detail: 'Every attempt', href: '#/history', words: 'attempts results past scores' },
  { title: 'Settings', detail: 'Appearance, sync, Claude and data', href: '#/settings', words: 'preferences options dark light theme updates version' },
  { title: 'Help', detail: 'How Tally works', href: '#/help', words: 'guide how to' }
]
const APP_SECTIONS: typeof APP_PAGES = [
  { title: 'Sync', detail: 'Settings', href: '#/settings/sync', words: 'computers google drive folder' },
  { title: 'Claude', detail: 'Settings', href: '#/settings/claude', words: 'connect mcp permissions ai' },
  { title: 'AI key', detail: 'Settings', href: '#/settings/ai', words: 'openrouter api' },
  { title: 'Quick start', detail: 'Help', href: '#/help/start', words: 'getting started begin' },
  { title: 'CSV columns', detail: 'Help', href: '#/help/csv', words: 'format file spreadsheet' },
  { title: 'Template and sample', detail: 'Help', href: '#/help/files', words: 'csv example download' },
  { title: 'Import errors', detail: 'Help', href: '#/help/errors', words: 'csv problems fix' },
  { title: 'Graphs and charts', detail: 'Help', href: '#/help/graphs', words: 'plot draw' },
  { title: 'Quiz settings files', detail: 'Help', href: '#/help/settings', words: 'json preset exam' },
  { title: 'Last-minute revision', detail: 'Help', href: '#/help/revise', words: 'cram hints dont know exam date topic map search shortcut' },
  { title: 'Reading and notes', detail: 'Help', href: '#/help/reading', words: 'highlight ask claude quiz page pdf' },
  { title: 'Sets, review and export', detail: 'Help', href: '#/help/study', words: 'practice mistakes weakest' },
  { title: 'Create quizzes with AI', detail: 'Help', href: '#/help/ai', words: 'claude chatgpt prompt generate' },
  { title: 'Data and devices', detail: 'Help', href: '#/help/data', words: 'backup restore move computer folder' }
]
const pageItem = (p: (typeof APP_PAGES)[number]): Item => ({
  hit: { kind: 'page', title: p.title, detail: p.detail, href: p.href },
  archived: false,
  title: fold(p.title),
  also: fold(p.words),
  place: fold(p.detail)
})
const PAGE_ITEMS = [...APP_PAGES, ...APP_SECTIONS].map(pageItem)

// ---------------------------------------------------------------------------
// Reading everything in

const oneLine = (s: string): string => s.normalize('NFC').replace(/\s+/g, ' ').trim()
const detailOf = (archived: boolean, ...parts: (string | null)[]): string => [archived ? 'Archived' : null, ...parts].filter(Boolean).join(' · ')

function readQuestion(prompt: string, stem: string | null): QuestionText {
  const line = plainLine(prompt)
  const stemLine = stem ? plainLine(stem) : ''
  return { prompt, stem, line, folded: fold(line), stemLine, stemFolded: fold(stemLine) }
}

function readMaterial(sha: string, kind: string, text: string): MaterialText {
  return {
    sha,
    pages: splitPages(text).map((p, i) => {
      // PDFs often write fi and fl as one character, which nobody types.
      const line = oneLine(p.text.replace(/[\ufb00-\ufb04]/g, (c) => c.normalize('NFKC')))
      // Files without pages are shown in the same parts as these. A PDF whose text has no page
      // markers has real pages, but nothing here says which.
      return { page: p.page ?? (kind === 'pdf' ? null : i + 1), label: p.label, text: line, folded: fold(line) }
    })
  }
}

function readIndex(db: DB, clock: number, old: Index | undefined): Index {
  const items: Item[] = [...PAGE_ITEMS]
  const add = (kind: SearchKind, title: string, also: string, module: string | null, archived: boolean, href: string, detail = module ?? ''): void => {
    const shown = oneLine(title)
    items.push({ hit: { kind, title: shown, detail: detailOf(archived, detail), href }, archived, title: fold(shown), also: fold(also), place: fold(module ?? '') })
  }

  type ModuleRow = { id: number; name: string; code: string | null; archived_at: string | null }
  const modules = new Map((db.prepare('SELECT id, name, code, archived_at FROM modules ORDER BY name COLLATE NOCASE').all() as ModuleRow[]).map((m) => [m.id, m]))
  for (const m of modules.values()) add('module', m.name, m.code ?? '', null, !!m.archived_at, `#/modules/${m.id}`, m.code ?? '')
  const moduleOf = (id: number): { name: string; archived: boolean } => ({ name: oneLine(modules.get(id)?.name ?? ''), archived: !!modules.get(id)?.archived_at })

  // Practice sets are copies of questions that are already here, in quizzes that aren't shown.
  type QuizRow = { id: number; title: string; module_id: number; archived_at: string | null }
  const quizzes = new Map((db.prepare(`SELECT id, title, module_id, archived_at FROM quizzes WHERE kind = 'quiz' ORDER BY id DESC`).all() as QuizRow[]).map((q) => [q.id, q]))
  for (const q of quizzes.values()) {
    const m = moduleOf(q.module_id)
    add('quiz', q.title, '', m.name, m.archived || !!q.archived_at, `#/quiz/${q.id}`)
  }

  // Only what the student may see before answering is read: never options, answers or hints.
  const questionText = new Map<number, QuestionText>()
  const questions: Question[] = []
  const rows = db
    .prepare(
      `SELECT x.id, x.prompt, x.group_stem, x.topic, v.quiz_id FROM quiz_versions v
       JOIN questions x ON x.quiz_version_id = v.id
       WHERE v.version_no = (SELECT MAX(version_no) FROM quiz_versions WHERE quiz_id = v.quiz_id)
       ORDER BY v.quiz_id DESC, x.position`
    )
    .raw()
    .iterate() as IterableIterator<[number, string, string | null, string | null, number]>
  let last = null as { id: number; detail: string; place: string; archived: boolean } | null
  for (const [id, prompt, stem, topic, quizId] of rows) {
    const quiz = quizzes.get(quizId)
    if (!quiz) continue
    if (last?.id !== quizId) {
      const m = moduleOf(quiz.module_id)
      const archived = m.archived || !!quiz.archived_at
      const where = `${oneLine(quiz.title)} · ${m.name}`
      last = { id: quizId, detail: detailOf(archived, where), place: fold(where), archived }
    }
    const known = old?.questionText.get(id)
    const text = known && known.prompt === prompt && known.stem === stem ? known : readQuestion(prompt, stem)
    questionText.set(id, text)
    const t = topic ? oneLine(topic) : ''
    questions.push({ text, quizId, detail: t ? `${last.detail} · ${t}` : last.detail, topic: fold(t), place: last.place, archived: last.archived })
  }

  type MaterialRow = { id: number; label: string; filename: string; kind: string; sha: string; module_id: number }
  const materialText = new Map<number, MaterialText>()
  const materials: Material[] = []
  const readText = db.prepare('SELECT text FROM materials WHERE id = ?').pluck()
  for (const r of db.prepare('SELECT id, label, filename, kind, content_sha256 AS sha, module_id FROM materials ORDER BY id DESC').all() as MaterialRow[]) {
    const m = moduleOf(r.module_id)
    const known = old?.materialText.get(r.id)
    const text = known?.sha === r.sha ? known : readMaterial(r.sha, r.kind, readText.get(r.id) as string)
    materialText.set(r.id, text)
    materials.push({ id: r.id, label: oneLine(r.label), module: m.name, kind: r.kind, archived: m.archived, text })
    add('material', r.label, r.filename, m.name, m.archived, `#/view/material/${r.id}`)
  }
  // Live material before archived, so looking inside can stop at enough hits.
  materials.sort((a, b) => Number(a.archived) - Number(b.archived))

  for (const p of db.prepare('SELECT id, title, module_id FROM study_packs ORDER BY id DESC').all() as { id: number; title: string; module_id: number }[]) {
    const m = moduleOf(p.module_id)
    add('pack', p.title, '', m.name, m.archived, `#/view/pack/${p.id}?part=report`)
  }
  for (const p of db.prepare('SELECT id, title, topic, module_id FROM topic_packs ORDER BY id DESC').all() as { id: number; title: string; topic: string; module_id: number }[]) {
    const m = moduleOf(p.module_id)
    add('pack', p.title, p.topic, m.name, m.archived, `#/view/topic/${p.id}`)
  }

  type MarkRow = { page: number; quote: string; note: string; question: string | null; answer: string | null; material_id: number }
  const notes: Note[] = []
  const byId = new Map(materials.map((m) => [m.id, m]))
  for (const r of db.prepare('SELECT page, quote, note, question, answer, material_id FROM doc_marks ORDER BY updated_at DESC, id DESC').all() as MarkRow[]) {
    const m = byId.get(r.material_id)
    if (!m) continue
    const unit = (m.text.pages[r.page - 1]?.label.split(' ')[0] ?? 'Page').toLowerCase()
    const where = `${m.label}${unit === 'text' ? '' : `, ${unit} ${r.page}`} · ${m.module}`
    // The viewer marks the start of the quote: the whole of a long one rarely reads the same twice.
    const find = oneLine(r.quote).split(' ').slice(0, 8).join(' ').slice(0, 120)
    notes.push({
      fields: [oneLine(r.note), oneLine(r.question ?? ''), oneLine(r.quote), plainLine(r.answer ?? '')].filter(Boolean).map((line) => ({ line, folded: fold(line) })),
      place: fold(where),
      detail: detailOf(m.archived, where),
      href: materialHref(r.material_id, r.page, find),
      archived: m.archived
    })
  }
  return { clock, items, questions, materials, notes, questionText, materialText }
}

function materialHref(id: number, page: number | null, find: string): string {
  const q = new URLSearchParams()
  if (page) q.set('page', String(page))
  if (find) q.set('find', find)
  return `#/view/material/${id}?${q.toString()}`
}

function indexOf(db: DB): Index {
  const clock = readClock(db)
  const known = indexes.get(db)
  if (known?.clock === clock) return known
  const fresh = readIndex(db, clock, known)
  indexes.set(db, fresh)
  return fresh
}

// ---------------------------------------------------------------------------
// Searching

interface Found {
  hit: SearchHit
  archived: boolean
  /** Lower is better. */
  score: number
}

/**
 * How well the words match a thing: null unless every one is somewhere in it and at least one is
 * in its own text (`main` or `also`), not just in the name of where it is.
 */
function rate(words: string[][], phrase: string, main: string, also: string, place: string): number | null {
  let own = false
  let worst = 0
  for (const forms of words) {
    const inMain = findWord(main, forms)
    if (inMain) {
      own = true
      if (!inMain.start) worst = Math.max(worst, 2)
      continue
    }
    if (also && findWord(also, forms)) {
      own = true
      worst = Math.max(worst, 3)
    } else if (place && findWord(place, forms)) worst = Math.max(worst, 4)
    else return null
  }
  if (!own) return null
  if (worst > 0) return worst + 1
  return main === phrase ? 0 : main.startsWith(phrase) ? 0.5 : 1
}

/** In order of score, keeping the order things were read in for equals, with archived things last. */
const inOrder = (a: Found, b: Found): number => Number(a.archived) - Number(b.archived) || a.score - b.score

function insideMaterials(ix: Index, words: string[][], phrase: string, query: string): Found[] {
  // A letter or two is on every page.
  if (!words.some((f) => f[0].length >= 3 || isUnspaced(f[0][0]))) return []
  const long = words.reduce((a, b) => (b[0].length > a[0].length ? b : a))
  const out: Found[] = []
  let exact = 0
  for (const m of ix.materials) {
    const here: Found[] = []
    for (const p of m.text.pages) {
      if (words.some((forms) => !forms.some((f) => p.folded.includes(f)))) continue
      const whole = words.length > 1 ? findWord(p.folded, [phrase], true) : null
      const places = words.map((forms) => findWord(p.folded, forms, true))
      if (places.includes(null)) continue
      const at = whole ?? places[words.indexOf(long)]
      if (!at) continue
      // Mark whole words, as far as the end of the one that was being typed.
      let end = at.end
      while (end < p.text.length && end - at.end < 40 && /[\p{L}\p{N}]/u.test(p.text[end])) end++
      const found = p.text.slice(at.at, end)
      here.push({
        hit: {
          kind: 'material',
          title: m.label,
          detail: detailOf(m.archived, p.page && p.label !== 'Text' ? p.label : null, m.module),
          href: materialHref(m.id, p.page, found),
          snippet: excerpt(p.text.slice(Math.max(0, at.at - 200), at.at + 300), whole ? found : query)
        },
        archived: m.archived,
        score: whole || words.length === 1 ? 0 : 1
      })
      if (here.length >= MAX_PER_MATERIAL && here[here.length - 1].score === 0) break
    }
    here.sort(inOrder)
    out.push(...here.slice(0, MAX_PER_MATERIAL))
    exact = out.filter((f) => f.score === 0).length
    if (exact >= MAX_INSIDE) break
  }
  return out.sort(inOrder).slice(0, MAX_INSIDE)
}

/** Everything that matches what was typed, best first. With nothing typed: useful places to go. */
export function search(db: DB, text: string, limit = 40): SearchHit[] {
  const query = text.slice(0, 200)
  const words = queryWords(query)
  if (words.length === 0) return usefulPlaces(db).slice(0, limit)
  const phrase = fold(oneLine(query))
  const ix = indexOf(db)

  const titles: Found[] = []
  for (const it of ix.items) {
    const score = rate(words, phrase, it.title, it.also, it.place)
    if (score !== null) titles.push({ hit: it.hit, archived: it.archived, score })
  }

  const notes: Found[] = []
  for (const n of ix.notes) {
    const all = n.fields.map((f) => f.folded).join('\n')
    const score = rate(words, phrase, all, '', n.place)
    if (score === null) continue
    const [first, ...rest] = n.fields
    const has = (f: string): boolean => words.some((forms) => findWord(f, forms))
    const other = has(first.folded) ? undefined : rest.find((f) => has(f.folded))
    notes.push({
      hit: { kind: 'note', title: excerpt(first.line, query), detail: n.detail, href: n.href, ...(other ? { snippet: excerpt(other.line, query) } : {}) },
      archived: n.archived,
      score
    })
  }

  // Scored first and written out after, as thousands can match.
  const scored: { q: Question; archived: boolean; score: number }[] = []
  for (const q of ix.questions) {
    const also = q.text.stemFolded ? `${q.text.stemFolded}\n${q.topic}` : q.topic
    const score = rate(words, phrase, q.text.folded, also, q.place)
    if (score !== null) scored.push({ q, archived: q.archived, score })
  }
  scored.sort((a, b) => Number(a.archived) - Number(b.archived) || a.score - b.score)
  const questions = scored.slice(0, limit).map(({ q, archived, score }): Found => {
    const inStem = q.text.stemFolded && words.some((forms) => !findWord(q.text.folded, forms) && findWord(q.text.stemFolded, forms))
    return {
      hit: { kind: 'question', title: excerpt(q.text.line || q.text.stemLine || 'Question', query), detail: q.detail, href: `#/quiz/${q.quizId}`, ...(inStem ? { snippet: excerpt(q.text.stemLine, query) } : {}) },
      archived,
      score
    }
  })

  const inside = insideMaterials(ix, words, phrase, query)
  titles.sort(inOrder)
  const named = [...titles, ...notes.sort(inOrder)]
  // Many matching titles still leave room to see that questions and materials match too.
  const keepInside = Math.min(inside.length, Math.floor(limit / 4))
  const keepQuestions = Math.min(questions.length, Math.max(Math.min(MIN_QUESTIONS, Math.floor(limit / 4)), limit - named.length - keepInside))
  const all = [...named.slice(0, limit - keepQuestions - keepInside), ...questions.slice(0, keepQuestions), ...inside.slice(0, keepInside)]
  return [...all.filter((f) => !f.archived), ...all.filter((f) => f.archived)].map((f) => f.hit)
}

/** Read without the index, so the list is there the moment search opens. */
function usefulPlaces(db: DB): SearchHit[] {
  const attempts = inProgress(db)
    .slice(0, 4)
    .map((a): SearchHit => ({ kind: 'quiz', title: oneLine(a.quizTitle), detail: `Unfinished attempt · ${oneLine(a.moduleName)}`, href: `#/attempt/${a.id}` }))
  const modules = (
    db.prepare('SELECT id, name, code FROM modules WHERE archived_at IS NULL ORDER BY name COLLATE NOCASE LIMIT 12').all() as { id: number; name: string; code: string | null }[]
  ).map((m): SearchHit => ({ kind: 'module', title: oneLine(m.name), detail: m.code ?? '', href: `#/modules/${m.id}` }))
  return [...attempts, ...modules, ...PAGE_ITEMS.slice(0, APP_PAGES.length).map((i) => i.hit)]
}

/** Read everything in before the first letter is typed. */
export function prepareSearch(db: DB): void {
  indexOf(db)
}

/** Give back the memory; the next search reads everything in again. */
export function forgetSearch(db: DB): void {
  indexes.delete(db)
}
