import type { SourceLocation } from '../../shared/types'
import type { DB } from '../db/connection'
import { describeAnswer } from '../../shared/answers'
import { UserError } from './rows'
import { splitPages } from './viewer'

/**
 * "Open the source": finds the page of the student's materials a question comes from. It uses
 * what the question says first ("Lecture 3, page 12"), then the words they share. A wrong page
 * is worse than none, so anything short of a clear match gives null.
 */

export interface SourceQuestion {
  prompt: string
  explanation: string | null
  topic: string | null
  /** The question's own `source` column. */
  source: string | null
  /** The text of the right answer. */
  answer: string
}

export interface SourceMaterial {
  id: number
  label: string
  filename: string
  text: string
  /** Names it had before, such as its label when a quiz was made from it. */
  aliases?: string[]
}

/** The materials the question's quiz was made from. `only`: it was made from exactly that one. */
export interface MadeFrom {
  ids: number[]
  only: boolean
}

// ---------------------------------------------------------------------------
// Words

const STOP = new Set(
  `a about above after again all also an and any are as at be because been before being below between both but by can could did do does
  doing done down during each either else even ever every few for from get give given gives had has have having he her here his how however
  i if in into is it its itself just let like made make makes many may me might more most much must my neither no nor not now of off often on
  once one only or other our out over own per same see she should so some such than that the their them then there these they thing this those
  through thus to too under until up upon us use used uses using very was we well were what when where whether which while who whom whose why
  will with within without would yes yet you your
  answer answers apply applies best call called choose complete consider correct describe describes determine example explain false find
  following hence incorrect kind known main mean means name note number option options page question questions right second select set
  shown slide state stated statement statements term terms three true two type value which work wrong`
    .split(/\s+/)
    .filter(Boolean)
)

const fold = (s: string): string => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase()

/** A light stem, so "proofs" meets "proof" and "sorted" meets "sorting". Both sides get the same one. */
function stem(w: string): string {
  if (w.length <= 3) return w
  let s = w
  if (s.endsWith('ies') && s.length > 4) s = `${s.slice(0, -3)}y`
  else if (/(?:ss|sh|ch|x|z)es$/.test(s)) s = s.slice(0, -2)
  else if (s.endsWith('s') && !/(?:ss|us|is)$/.test(s)) s = s.slice(0, -1)
  if (s.length > 5 && s.endsWith('ing')) s = s.slice(0, -3)
  else if (s.length > 5 && s.endsWith('ed')) s = s.slice(0, -2)
  if (s.length > 4 && s.endsWith('e')) s = s.slice(0, -1)
  return s
}

interface Word {
  term: string
  start: number
  end: number
}

/** The words worth comparing, with where they are in the text. */
function words(text: string): Word[] {
  const out: Word[] = []
  for (const m of text.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu)) {
    const w = fold(m[0]).replace(/['’]s$/, '').replace(/['’]/g, '')
    if (w.length < 2 || STOP.has(w) || /^\d+$/.test(w)) continue
    out.push({ term: stem(w), start: m.index, end: m.index + m[0].length })
  }
  return out
}

/** Leave out what a page's text can't match: maths, code blocks, images and links' addresses. */
function plain(s: string): string {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)/g, ' ')
    .replace(/(?<!\\)\$[^$\n]*\$/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\]\([^)]*\)/g, ' ')
    .replace(/\\[a-zA-Z]+/g, ' ')
}

// ---------------------------------------------------------------------------
// Pages

interface IndexedPage {
  page: number | null
  unit: 'page' | 'slide'
  text: string
  words: Word[]
  counts: Map<string, number>
}

/** Files without pages are compared a few paragraphs at a time. */
const CHUNK_CHARS = 1400

function chunks(text: string): string[] {
  const out: string[] = []
  let cur = ''
  for (const para of text.split(/\n{2,}/)) {
    if (cur && cur.length + para.length > CHUNK_CHARS) {
      out.push(cur)
      cur = ''
    }
    cur = cur ? `${cur}\n\n${para}` : para
  }
  if (cur.trim()) out.push(cur)
  return out
}

function indexPages(text: string): IndexedPage[] {
  const pages = splitPages(text)
  const paged = pages.some((p) => p.page !== null)
  const unit = pages[0]?.label.startsWith('Slide') ? ('slide' as const) : ('page' as const)
  const parts = paged ? pages.map((p) => ({ page: p.page, unit, text: p.text })) : chunks(text).map((t) => ({ page: null, unit, text: t }))
  return parts.map((p) => {
    const w = words(p.text)
    const counts = new Map<string, number>()
    for (const x of w) counts.set(x.term, (counts.get(x.term) ?? 0) + 1)
    return { ...p, words: w, counts }
  })
}

/** Reading a module's materials takes a moment, and a review asks about them question by question. */
const cache = new Map<number, { text: string; pages: IndexedPage[] }>()

function pagesOf(m: SourceMaterial): IndexedPage[] {
  const hit = cache.get(m.id)
  if (hit && hit.text === m.text) return hit.pages
  const pages = indexPages(m.text)
  cache.set(m.id, { text: m.text, pages })
  return pages
}

// ---------------------------------------------------------------------------
// What the question cites

export interface Citation {
  /** What is left once the page is taken out: the name of a material, if it has one. */
  name: string
  page: number | null
}

const PAGE = /\b(?:pages?|pgs?|pp?|slides?)\b[.:#\s]*(?:no\.?\s*|number\s*)?(\d{1,4})(?:\s*(?:[-–—,&]|to|and)\s*\d{1,4}\b)*|\bpp?\.?(\d{1,4})(?:\s*[-–—]\s*\d{1,4})?\b/gi

/** Read "Lecture 3, pp. 12-14". With two page-like parts ("Slides 3, page 4") the last is the page. */
export function parseCitation(raw: string): Citation {
  const text = raw.replace(/\s+/g, ' ').trim()
  const hit = [...text.matchAll(PAGE)].at(-1)
  if (!hit) return { name: text, page: null }
  const page = Number(hit[1] ?? hit[2])
  return { name: `${text.slice(0, hit.index)} ${text.slice(hit.index + hit[0].length)}`.trim(), page: page > 0 ? page : null }
}

/** What the question says about its source: the `source` column, then "(Source: ...)" after an explanation. */
export function citationsOf(q: Pick<SourceQuestion, 'source' | 'explanation'>): string[] {
  const out: string[] = []
  if (q.source?.trim()) out.push(q.source.trim())
  const tail = /\(\s*sources?\s*:\s*([^\n]+)\)[\s.]*$/i.exec(q.explanation ?? '')
  if (tail) out.push(tail[1].trim())
  // One source can name two places. The first that Tally can find is the one to open.
  return out
    .flatMap((s) => [s, ...s.split(/\s*;\s*|\s+and\s+/)])
    .filter((s, i, all) => s && all.indexOf(s) === i && !/^general knowledge\b/i.test(s))
}

/** Words so common in the names of materials that sharing one says nothing. */
const GENERIC = new Set(
  'lecture lectures lec slide slides note notes week chapter tutorial handout handouts pdf docx pptx ppt txt md file document the of on and in for to a an part section module unit topic deck material materials reading readings copy final version from see page pages'.split(' ')
)
const SHORT: Record<string, string> = { lec: 'lecture', lect: 'lecture', lectures: 'lecture', l: 'lecture', wk: 'week', weeks: 'week', ch: 'chapter', chap: 'chapter', tut: 'tutorial', slides: 'slide', notes: 'note' }

/**
 * A name as a set of words. A number is joined to the word before it, so "Week 3 Lecture 2"
 * is not mistaken for "Lecture 3".
 */
function nameWords(name: string): Set<string> {
  const parts =
    fold(name)
      .replace(/\.(?:pdf|docx?|pptx?|txt|md|markdown|csv|html?|rtf)\b/g, ' ')
      .match(/\p{L}+|\d+/gu) ?? []
  const out = new Set<string>()
  let prev = ''
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (/^\d+$/.test(p)) {
      out.add(`${prev}#${Number(p)}`)
      prev = ''
      continue
    }
    const next = parts[i + 1]
    // "no" in "Lecture no. 3".
    if (p === 'no' && next && /^\d+$/.test(next)) continue
    prev = p === 'l' && !(next && /^\d+$/.test(next)) ? p : (SHORT[p] ?? p)
    out.add(prev)
  }
  return out
}

const telling = (set: Set<string>): string[] => [...set].filter((w) => !GENERIC.has(w) && w.length > 1)
const within = (a: Set<string>, b: Set<string>): boolean => [...a].every((w) => b.has(w) || GENERIC.has(w))

/** The one material a citation names, or null when none or several fit. */
function namedMaterial(name: string, materials: SourceMaterial[], made: MadeFrom): SourceMaterial | null {
  const cited = nameWords(name)
  const citedTelling = telling(cited)
  if (citedTelling.length === 0) return null
  let best: SourceMaterial[] = []
  let bestScore = 0
  for (const m of materials) {
    let score = 0
    for (const n of [m.label, m.filename, ...(m.aliases ?? [])]) {
      const own = nameWords(n)
      const ownTelling = telling(own)
      if (ownTelling.length === 0) continue
      const shared = ownTelling.filter((w) => cited.has(w)).length
      if (shared === 0) continue
      const numbered = ownTelling.some((w) => w.includes('#') && cited.has(w))
      const same = own.size === cited.size && [...own].every((w) => cited.has(w))
      // Either name may say more than the other ("Lecture 3" and "Lecture 3: Induction"), but
      // a citation with much more in it ("Rosen, Discrete Maths") is something else.
      const fits = within(cited, own) || (within(own, cited) && (numbered || shared / citedTelling.length >= 0.7))
      if (same) score = Math.max(score, 1000)
      else if (fits) score = Math.max(score, shared)
    }
    if (score > bestScore) [best, bestScore] = [[m], score]
    else if (score && score === bestScore) best.push(m)
  }
  if (best.length > 1) best = best.filter((m) => made.ids.includes(m.id))
  return best.length === 1 ? best[0] : null
}

// ---------------------------------------------------------------------------
// Matching by words

interface Query {
  /** Every term, with how much it counts. */
  weights: Map<string, number>
  /** The terms of the question and its answer: the page has to cover these. */
  core: Set<string>
}

function queryOf(q: SourceQuestion): Query {
  const weights = new Map<string, number>()
  const core = new Set<string>()
  const add = (text: string | null, weight: number, isCore: boolean): void => {
    for (const w of words(plain(text ?? ''))) {
      weights.set(w.term, Math.max(weights.get(w.term) ?? 0, weight))
      if (isCore) core.add(w.term)
    }
  }
  add(q.prompt, 1, true)
  add(q.answer, 1.1, true)
  add(q.topic, 0.5, false)
  add((q.explanation ?? '').replace(/\(\s*sources?\s*:[^\n]*\)[\s.]*$/i, ''), 0.5, false)
  return { weights, core }
}

interface Candidate {
  material: SourceMaterial
  page: IndexedPage
  /** Position in its material, to tell neighbours. */
  at: number
}

/** How telling a term is: high when few pages have it. */
function rarity(terms: Iterable<string>, pages: IndexedPage[]): { idf: Map<string, number>; df: Map<string, number> } {
  const idf = new Map<string, number>()
  const df = new Map<string, number>()
  for (const t of terms) {
    const n = pages.reduce((c, p) => c + (p.counts.has(t) ? 1 : 0), 0)
    df.set(t, n)
    idf.set(t, Math.log(1 + (pages.length - n + 0.5) / (n + 0.5)))
  }
  return { idf, df }
}

const sameText = (a: IndexedPage, b: IndexedPage): boolean => a.text === b.text

/** The page that clearly fits the question best, or null. */
function clearMatch(q: Query, candidates: Candidate[], idf: Map<string, number>, df: Map<string, number>, total: number): Candidate | null {
  if (q.core.size < 2) return null
  const average = candidates.reduce((n, c) => n + c.page.words.length, 0) / Math.max(1, candidates.length) || 1
  const rare = Math.max(1, Math.ceil(total * (total < 12 ? 0.34 : 0.1)))
  let coreTotal = 0
  for (const t of q.core) coreTotal += idf.get(t) ?? 0

  const ranked = candidates
    .map((c) => {
      let score = 0
      let covered = 0
      let hits = 0
      let rareHits = 0
      for (const [t, w] of q.weights) {
        const n = c.page.counts.get(t)
        if (!n) continue
        const weight = idf.get(t) ?? 0
        score += (w * weight * n * 2.2) / (n + 1.2 * (0.5 + (0.5 * c.page.words.length) / average))
        if (!q.core.has(t)) continue
        covered += weight
        hits++
        if ((df.get(t) ?? 0) <= rare) rareHits++
      }
      return { c, score, cover: coreTotal ? covered / coreTotal : 0, hits, rareHits }
    })
    .sort((a, b) => b.score - a.score)

  const best = ranked[0]
  if (!best || best.hits < 3 || best.rareHits < 2 || best.cover < 0.5) return null
  // Slides often repeat the one before with a line added, so the next page over is no rival.
  const rival = ranked.find(
    (r) => r !== best && !(r.c.material.id === best.c.material.id && Math.abs(r.c.at - best.c.at) <= 1) && !sameText(r.c.page, best.c.page)
  )
  return rival && best.score < rival.score * 1.25 ? null : best.c
}

/** A short run of words from the page that says what the question is about, copied exactly. */
export function pickQuote(text: string, weights: Map<string, number>): string | null {
  const w = words(text)
  let best: string | null = null
  let bestScore = 0
  for (let i = 0; i < w.length; i++) {
    if (!weights.has(w[i].term)) continue
    const seen = new Set<string>()
    let score = 0
    for (let j = i; j < Math.min(w.length, i + 8); j++) {
      const phrase = text.slice(w[i].start, w[j].end)
      // Stay on one line: across lines the page's text may be joined differently.
      if (phrase.length > 80 || phrase.includes('\n')) break
      const value = weights.get(w[j].term)
      if (value === undefined || seen.has(w[j].term)) score -= 0.4
      else {
        seen.add(w[j].term)
        score += value
        const enough = seen.size > 1 || phrase.length >= 6
        if (enough && score > bestScore) [best, bestScore] = [phrase, score]
      }
    }
  }
  return best
}

// ---------------------------------------------------------------------------

export function resolveSource(q: SourceQuestion, materials: SourceMaterial[], made: MadeFrom = { ids: [], only: false }): SourceLocation | null {
  if (materials.length === 0) return null
  const query = queryOf(q)
  const all: Candidate[] = materials.flatMap((m) => pagesOf(m).map((page, at) => ({ material: m, page, at })))
  const { idf, df } = rarity(
    query.weights.keys(),
    all.map((c) => c.page)
  )
  const quoteWeights = new Map([...query.weights].map(([t, w]) => [t, w * (idf.get(t) ?? 0)]))
  const locate = (c: Candidate, how: SourceLocation['how']): SourceLocation => ({
    materialId: c.material.id,
    label: c.material.label,
    page: c.page.page,
    ...(c.page.page === null ? {} : { unit: c.page.unit }),
    how,
    quote: pickQuote(c.page.text, quoteWeights)
  })
  const match = (from: Candidate[]): Candidate | null => clearMatch(query, from, idf, df, all.length)

  const tidy = (s: string): string => fold(s).replace(/\s+/g, ' ').trim()
  for (const cite of citationsOf(q)) {
    // Exactly the name of the one material it was made from, which may be only "Notes", or end in "page 3".
    const own = made.only ? materials.find((m) => m.id === made.ids[0]) : undefined
    const exact = own && [own.label, ...(own.aliases ?? [])].some((n) => tidy(n) === tidy(cite)) ? own : null
    // The whole citation may be a material's name, even one like "Slides 3".
    const whole = namedMaterial(cite, materials, made)
    const { name, page } = exact ? { name: cite, page: null } : parseCitation(cite)
    const material = exact ?? namedMaterial(name, materials, made) ?? (page !== null && telling(nameWords(name)).length ? null : whole)
    if (material) {
      const own = all.filter((c) => c.material.id === material.id)
      const cited = page === null ? undefined : own.find((c) => c.page.page === page)
      if (cited) return locate(cited, 'cited')
      const found = match(own)
      if (found) return locate(found, found.page.page === null ? 'cited' : 'matched')
      return { materialId: material.id, label: material.label, page: null, how: 'cited', quote: null }
    }
    // A page with no name to it: only safe when the quiz was made from a single material.
    if (page !== null && made.only && made.ids.length === 1) {
      const cited = all.find((c) => c.material.id === made.ids[0] && c.page.page === page)
      const rest = telling(nameWords(name))
      // "Strong induction, page 4" names a section. Trust it if that page is about it.
      const onPage = cited ? nameWords(cited.page.text) : new Set<string>()
      if (cited && rest.every((w) => !w.includes('#') && onPage.has(w))) return locate(cited, 'cited')
    }
  }

  const madeFrom = all.filter((c) => made.ids.includes(c.material.id))
  const found = (madeFrom.length ? match(madeFrom) : null) ?? (madeFrom.length < all.length ? match(all) : null)
  return found ? locate(found, 'matched') : null
}

// ---------------------------------------------------------------------------
// From the database

interface QuestionRow {
  prompt: string
  explanation: string | null
  topic: string | null
  source: string | null
  answers_json: string | null
  answer_rules: string | null
  model_answer: string | null
  items_json: string | null
  version_id: number
  module_id: number
}

function strings(json: string | null): string[] {
  try {
    const v = JSON.parse(json ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Where an answered question comes from. Only for finished attempts: the source gives the answer away. */
export async function questionSource(db: DB, attemptId: number, questionId: number): Promise<SourceLocation | null> {
  const q = db
    .prepare(
      `SELECT q.prompt, q.explanation, q.topic, q.source, q.answers_json, q.answer_rules, q.model_answer, q.items_json,
              q.quiz_version_id AS version_id, z.module_id
       FROM responses r
       JOIN attempts a ON a.id = r.attempt_id AND a.status = 'submitted'
       JOIN questions q ON q.id = r.question_id
       JOIN quizzes z ON z.id = a.quiz_id
       WHERE r.attempt_id = ? AND r.question_id = ?`
    )
    .get(attemptId, questionId) as QuestionRow | undefined
  if (!q) throw new UserError('That question is not part of a finished attempt.', 'NOT_FOUND')

  const rows = db.prepare('SELECT id, label, filename, text FROM materials WHERE module_id = ? ORDER BY added_at, id').all(q.module_id) as SourceMaterial[]
  if (rows.length === 0) return null
  const used = db.prepare('SELECT material_id, label, filename FROM quiz_version_materials WHERE quiz_version_id = ?').all(q.version_id) as {
    material_id: number | null
    label: string
    filename: string
  }[]
  const ids = [...new Set(used.flatMap((u) => (u.material_id === null ? [] : [u.material_id])))].filter((id) => rows.some((r) => r.id === id))
  const materials = rows.map((r) => ({ ...r, aliases: used.filter((u) => u.material_id === r.id).map((u) => u.label) }))

  // Read the materials one at a time, so a big module doesn't hold up the rest of the app.
  for (const id of cache.keys()) if (!rows.some((r) => r.id === id)) cache.delete(id)
  for (const m of materials) {
    if (cache.get(m.id)?.text === m.text) continue
    pagesOf(m)
    await new Promise((r) => setImmediate(r))
  }

  const right = db.prepare('SELECT text FROM options WHERE question_id = ? AND is_correct = 1').pluck().all(questionId) as string[]
  const answer = [
    ...right,
    ...strings(q.answers_json).slice(0, 1).map((a) => describeAnswer(a, q.answer_rules)),
    ...strings(q.items_json),
    q.model_answer ?? ''
  ].join('\n')
  return resolveSource(
    { prompt: q.prompt, explanation: q.explanation, topic: q.topic, source: q.source, answer },
    materials,
    { ids, only: used.length === 1 && ids.length === 1 }
  )
}
