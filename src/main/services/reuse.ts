import type { GenerateFormat, QuizAssets } from '../../shared/types'
import { joinList } from '../../shared/lists'
import { NEGATIVE_TOTAL } from '../../shared/negativeMarking'
import { isMistake } from '../../shared/study'
import { normaliseHeader } from '../csv/validate'
import { parseCsv, toCsv } from '../csv/parse'
import type { DB } from '../db/connection'
import { candidates, historyByKey, type Candidate } from './study'

// Using a module's own questions again in a new quiz. Tally copies the rows from the quizzes they
// are in, so the words, pictures and answers can't change, and keeps their ids, so a question's
// history carries on.

const ok = (types: GenerateFormat, c: Candidate): boolean => {
  const choice = c.type === 'single' || c.type === 'multi'
  return types === 'mixed' || (types === 'choice' ? choice : c.type === 'written')
}

/** The questions in a module that could be used again. */
export const reusable = (db: DB, moduleId: number, types: GenerateFormat): Candidate[] => candidates(db, moduleId).filter((c) => ok(types, c))

export const reusableCount = (db: DB, moduleId: number, types: GenerateFormat): number => reusable(db, moduleId, types).length

const clip = (s: string, max: number): string => (s.length <= max ? s : `${s.slice(0, max).trimEnd()}…`)
const sizeOf = (v: unknown): number => JSON.stringify([[v]], null, 1).length

const PAGE_CHARS = 22_000
const MAX_PAGES = 6

interface Row {
  prompt: string
  type: string
  source: string | null
  image: string | null
  group_stem: string | null
  group_key: string | null
  quiz_version_id: number
  position: number
  model_answer: string | null
  answers_json: string | null
  title: string
}

const rowSql = `SELECT qu.prompt, qu.type, qu.source, qu.image, qu.group_stem, qu.group_key, qu.quiz_version_id, qu.position, qu.model_answer, qu.answers_json, q.title
  FROM questions qu JOIN quiz_versions v ON v.id = qu.quiz_version_id JOIN quizzes q ON q.id = v.quiz_id WHERE qu.id = ?`

/** Only the first question of a group carries its stem. */
function stemOf(db: DB, r: Row): string | null {
  if (!r.group_key || r.group_stem) return r.group_stem
  return (
    (db
      .prepare('SELECT group_stem FROM questions WHERE quiz_version_id = ? AND group_key = ? AND group_stem IS NOT NULL ORDER BY position LIMIT 1')
      .pluck()
      .get(r.quiz_version_id, r.group_key) as string | undefined) ?? null
  )
}

export interface ReusableList {
  total: number
  page: number
  pages: number
  leftOut: number
  topics: { topic: string; questions: number }[]
  questions: Record<string, unknown>[]
}

/**
 * The questions to choose from, for Claude: ones got wrong last time first, then ones never
 * answered. Without permission to read the student's progress, in the order they were added.
 */
export function listReusable(db: DB, moduleId: number, o: { types: GenerateFormat; topics: string[]; page: number; progress: boolean }): ReusableList {
  const all = reusable(db, moduleId, o.types)
  const counts = new Map<string, number>()
  for (const c of all) if (c.topic) counts.set(c.topic, (counts.get(c.topic) ?? 0) + 1)
  const want = new Set(o.topics.map((t) => t.trim().toLowerCase()))
  const history = o.progress ? historyByKey(db, moduleId) : new Map()
  const rank = (c: Candidate): number => {
    const h = history.get(c.key) ?? []
    return h.length === 0 ? 1 : isMistake(h) ? 0 : 2
  }
  const chosen = all.filter((c) => !want.size || want.has((c.topic ?? '').toLowerCase()))
  if (o.progress) chosen.sort((a, b) => rank(a) - rank(b))
  const get = db.prepare(rowSql)
  const optionsOf = db.prepare('SELECT label, text, is_correct FROM options WHERE question_id = ? ORDER BY length(label), label')
  const pages: Record<string, unknown>[][] = [[]]
  let used = 0
  let shown = 0
  for (const c of chosen) {
    const r = get.get(c.id) as Row
    const stem = stemOf(db, r)
    const opts = optionsOf.all(c.id) as { label: string; text: string; is_correct: number }[]
    const h = history.get(c.key) ?? []
    const item: Record<string, unknown> = {
      question_id: c.id,
      question: clip(r.prompt, 700),
      ...(stem ? { shared_stem: clip(stem, 500) } : {}),
      type: r.type,
      ...(opts.length ? { options: opts.map((x) => `${x.label}: ${clip(x.text, 200)}`) } : {}),
      ...(r.type === 'single' || r.type === 'multi' ? { right_answer: opts.filter((x) => x.is_correct === 1).map((x) => `${x.label}: ${clip(x.text, 200)}`) } : {}),
      ...(r.image ? { has_picture: true } : {}),
      ...(c.topic ? { topic: c.topic } : {}),
      ...(r.source ? { source: clip(r.source, 160) } : {}),
      quiz: clip(r.title, 120),
      ...(o.progress ? { answered: h.length ? `right ${h.filter((x: { isCorrect: boolean }) => x.isCorrect).length} of ${h.length} times` : 'never' } : {})
    }
    const size = sizeOf(item)
    if (used && used + size > PAGE_CHARS) {
      if (pages.length >= MAX_PAGES) break
      pages.push([])
      used = 0
    }
    pages[pages.length - 1].push(item)
    used += size
    shown++
  }
  const page = Math.min(o.page, pages.length)
  return {
    total: chosen.length,
    page,
    pages: pages.length,
    leftOut: chosen.length - shown,
    topics: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([topic, questions]) => ({ topic: clip(topic, 80), questions })),
    questions: pages[page - 1]
  }
}

export interface ReuseEntry {
  question_id: number
  option_marks?: number[]
  option_feedback?: string[]
}

interface CopiedRow {
  id: number
  cells: Map<string, string>
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** The chosen questions as CSV rows, with their pictures under names nothing else uses. */
function copyRows(db: DB, moduleId: number, entries: readonly ReuseEntry[], negative: boolean): { rows: CopiedRow[]; assets: QuizAssets; problems: string[] } {
  const known = new Map(candidates(db, moduleId).map((c) => [c.id, c]))
  const get = db.prepare(rowSql)
  const csvOf = db.prepare('SELECT csv_text FROM quiz_versions WHERE id = ?').pluck()
  const picturesOf = db.prepare('SELECT path, mime, data FROM quiz_assets WHERE quiz_version_id = ?')
  const rows: CopiedRow[] = []
  const assets: QuizAssets = {}
  const problems: string[] = []
  const seen = new Set<number>()
  for (const e of entries) {
    const name = `Reused question ${e.question_id}`
    const c = known.get(e.question_id)
    if (!c) {
      problems.push(`${name} is not in this module. Use a question_id from reusable_questions.`)
      continue
    }
    if (seen.has(c.id)) {
      problems.push(`${name} is chosen twice. Choose a different one.`)
      continue
    }
    seen.add(c.id)
    const r = get.get(c.id) as Row
    const { records } = parseCsv(csvOf.get(r.quiz_version_id) as string)
    const header = (records[0]?.fields ?? []).map(normaliseHeader)
    const fields = records[r.position]?.fields
    const cells = new Map(header.map((h, i) => [h, (fields?.[i] ?? '').trim()]))
    if (!fields || cells.get('question') !== r.prompt) {
      problems.push(`${name} can't be copied. Choose a different one.`)
      continue
    }
    cells.set('id', c.key)
    // A question from a group comes alone, with what the group shared.
    const stem = stemOf(db, r)
    if (r.group_key) {
      cells.set('group', stem ? `reused-${c.id}` : '')
      cells.set('group_stem', stem ?? '')
    }
    const rescore = negative && (r.type === 'single' || r.type === 'multi')
    if (rescore && e.option_marks) {
      cells.set('type', 'multi')
      cells.set('marks', String(NEGATIVE_TOTAL))
      cells.set('option_marks', e.option_marks.join(';'))
      cells.set('scoring', '')
    }
    if (rescore && e.option_feedback) cells.set('option_feedback', joinList(e.option_feedback))
    for (const p of picturesOf.all(r.quiz_version_id) as { path: string; mime: string; data: Buffer }[]) {
      const at = new RegExp(`(?<![\\w-])${escapeRe(p.path)}(?![\\w-])`, 'g')
      const fresh = `images/reused-${c.id}-${p.path.split('/').pop()}`
      let used = false
      for (const [col, text] of cells) {
        const next = text.replace(at, () => fresh)
        if (next === text) continue
        used = true
        cells.set(col, next)
      }
      if (used) assets[fresh] = `data:${p.mime};base64,${p.data.toString('base64')}`
    }
    rows.push({ id: c.id, cells })
  }
  return { rows, assets, problems }
}

export interface MixedQuiz {
  csv: string
  assets: QuizAssets
  problems: string[]
  /** How many of the questions, from the first, are new. */
  fresh: number
}

/** New questions (already checked, or none) followed by the module's own, as one quiz. */
export function withReused(db: DB, moduleId: number, csv: string | null, assets: QuizAssets, entries: readonly ReuseEntry[], negative = false): MixedQuiz {
  const records = csv ? parseCsv(csv).records : []
  const own = (records[0]?.fields ?? []).map(normaliseHeader)
  const { rows, assets: copied, problems } = copyRows(db, moduleId, entries, negative)
  const header = [...own]
  for (const r of rows) for (const [col, text] of r.cells) if (text !== '' && !header.includes(col)) header.push(col)
  for (const col of ['question', 'type', 'correct']) if (!header.includes(col)) header.push(col)
  // Options run from A without a gap, whatever order they arrived in.
  const lines = [
    header,
    ...records.slice(1).map((r) => header.map((_, i) => r.fields[i] ?? '')),
    ...rows.map((r) => header.map((col) => r.cells.get(col) ?? ''))
  ]
  return { csv: toCsv(lines), assets: { ...assets, ...copied }, problems, fresh: Math.max(0, records.length - 1) }
}
