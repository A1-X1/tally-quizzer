import { MAX_MARK_RECTS } from '../../../shared/marks'
import type { DocMark, DocSelection, MarkRect } from '../../../shared/types'

/**
 * Turning selected text into a highlight, and finding it again. Rectangles are kept as fractions
 * of the unrotated page, so they land on the same words at any zoom and rotation. Pages of plain
 * text have no fixed size; there the words themselves are looked up.
 */

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** A stretch of selected text on one page. */
export interface Run {
  page: number
  text: string
  /** Where it is in the window. */
  rects: Box[]
  /** On a text page: where it starts in the page's text. */
  at?: number
}

/** A drawn page: where it is in the window and how far it is turned. A text page: its text. */
export type PageAt = { box: Box; rotation: number } | { text: string }

const round = (n: number): number => Math.round(n * 1e5) / 1e5
const clamp = (n: number): number => Math.min(1, Math.max(0, n))

/** Where a rectangle of the unrotated page is once the page is turned clockwise. */
export function fromPageRect({ x, y, w, h }: MarkRect, rotation: number): MarkRect {
  switch (((rotation % 360) + 360) % 360) {
    case 90:
      return { x: 1 - y - h, y: x, w: h, h: w }
    case 180:
      return { x: 1 - x - w, y: 1 - y - h, w, h }
    case 270:
      return { x: y, y: 1 - x - w, w: h, h: w }
    default:
      return { x, y, w, h }
  }
}

/** One line of text arrives in pieces, a word or a font at a time: join those that touch. */
function joinLines(boxes: Box[], gap: number): Box[] {
  // On a page turned on its side, lines run down the screen.
  const down = boxes.reduce((n, b) => n + b.height - b.width, 0) > 0
  const along = (b: Box): [number, number] => (down ? [b.top, b.top + b.height] : [b.left, b.left + b.width])
  const across = (b: Box): [number, number] => (down ? [b.left, b.left + b.width] : [b.top, b.top + b.height])
  const touch = (a: Box, b: Box): boolean => {
    const [a0, a1] = across(a)
    const [b0, b1] = across(b)
    const thin = Math.min(a1 - a0, b1 - b0)
    if (Math.min(a1, b1) - Math.max(a0, b0) < thin / 2) return false
    const [c0, c1] = along(a)
    const [d0, d1] = along(b)
    return Math.max(c0, d0) - Math.min(c1, d1) <= Math.max(a1 - a0, b1 - b0) * gap
  }
  const out: Box[] = []
  for (const next of boxes) {
    let b = next
    // Joining two pieces can bring a third within reach.
    for (let i = out.length - 1; i >= 0; i--) {
      if (!touch(out[i], b)) continue
      b = around([out[i], b])
      out.splice(i, 1)
    }
    out.push(b)
  }
  return out
}

function around(boxes: Box[]): Box {
  const left = Math.min(...boxes.map((b) => b.left))
  const top = Math.min(...boxes.map((b) => b.top))
  return {
    left,
    top,
    width: Math.max(...boxes.map((b) => b.left + b.width)) - left,
    height: Math.max(...boxes.map((b) => b.top + b.height)) - top
  }
}

/** Rectangles in the window as fractions of the unrotated page, one for each line of text. */
export function toPageRects(clientRects: Box[], pageBox: Box, rotation: number): MarkRect[] {
  if (!(pageBox.width > 0 && pageBox.height > 0)) return []
  const right = pageBox.left + pageBox.width
  const bottom = pageBox.top + pageBox.height
  const inside = clientRects.flatMap((r) => {
    const left = Math.max(pageBox.left, r.left)
    const top = Math.max(pageBox.top, r.top)
    const width = Math.min(right, r.left + r.width) - left
    const height = Math.min(bottom, r.top + r.height) - top
    return width > 0.2 && height > 0.2 ? [{ left, top, width, height }] : []
  })
  let lines = joinLines(inside, 1.2)
  // A page of scattered labels can leave too many: allow wider gaps, then take neighbours together.
  for (let gap = 3; lines.length > MAX_MARK_RECTS && gap < 100; gap *= 2) lines = joinLines(lines, gap)
  if (lines.length > MAX_MARK_RECTS) {
    const n = Math.ceil(lines.length / MAX_MARK_RECTS)
    lines = Array.from({ length: Math.ceil(lines.length / n) }, (_, i) => around(lines.slice(i * n, i * n + n)))
  }
  return lines.map((b) => {
    const r = fromPageRect(
      { x: (b.left - pageBox.left) / pageBox.width, y: (b.top - pageBox.top) / pageBox.height, w: b.width / pageBox.width, h: b.height / pageBox.height },
      360 - rotation
    )
    const x = round(clamp(r.x))
    const y = round(clamp(r.y))
    return { x, y, w: Math.min(round(r.w), round(1 - x)), h: Math.min(round(r.h), round(1 - y)) }
  })
}

/** Selected text as it should be quoted: no line breaks, split words or characters nobody can see. */
export function cleanQuote(raw: string): string {
  return (
    raw
      // Ligatures (ﬁ) and the like are single characters in some PDFs. Others, such as ², keep their meaning.
      .replace(/[\uFB00-\uFDFF\uFE70-\uFEFC]/g, (c) => c.normalize('NFKC'))
      .replace(/(\p{L})[-\u00AD\u2010][ \t]*\r?\n\s*(?=\p{Ll})/gu, '$1')
      .replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim()
  )
}

/** What was selected, as one selection for each page it touches. */
export function selectionParts(materialId: number, runs: Run[], pages: Map<number, PageAt>): DocSelection[] {
  const out: DocSelection[] = []
  for (const [n, at] of pages) {
    const mine = runs.filter((r) => r.page === n)
    const text = cleanQuote(mine.map((r) => r.text).join(''))
    if (!text) continue
    if ('box' in at) {
      const rects = toPageRects(mine.filter((r) => r.text.trim()).flatMap((r) => r.rects), at.box, at.rotation)
      out.push({ materialId, page: n, text, rects })
      continue
    }
    const first = mine.find((r) => r.text.trim())
    const start = (first?.at ?? 0) + (first ? first.text.length - first.text.trimStart().length : 0)
    // The words are enough to find it again, unless the page has them more than once. Then an
    // empty rectangle remembers how far down the text it was.
    const rects = findQuote(at.text, text)?.start === start ? [] : [{ x: 0, y: start / at.text.length, w: 0, h: 0 }]
    out.push({ materialId, page: n, text, rects })
  }
  return out.sort((a, b) => a.page - b.page)
}

/** Text with spaces, hyphens and case left out, and where each character of it came from. */
function squash(text: string): { text: string; from: number[]; to: number[] } {
  let out = ''
  const from: number[] = []
  const to: number[] = []
  let i = 0
  for (const ch of text) {
    const c = ch.normalize('NFKC').toLowerCase().replace(/[\s\-\u00AD\u2010\u2011\u200B-\u200D\u2060\uFEFF]/g, '')
    for (let k = 0; k < c.length; k++) {
      from.push(i)
      to.push(i + ch.length)
    }
    out += c
    i += ch.length
  }
  return { text: out, from, to }
}

const LETTER = /[\p{L}\p{N}]/u

/**
 * Find a quote in a page's text, whatever the line breaks and hyphens. `near` is how far through
 * the text it should be, from 0 to 1; without it whole words come first. If the end of the quote
 * isn't there (it ran on to the next page, say), its first words will do.
 */
export function findQuote(text: string, quote: string, near?: number): { start: number; end: number } | null {
  const hay = squash(text)
  const words = quote.trim().split(/\s+/)
  const tries = [words.length, ...[0.75, 0.5, 0.25].map((f) => Math.floor(words.length * f)).filter((n) => n >= 5)]
  for (const n of tries) {
    const needle = squash(words.slice(0, n).join(' ')).text
    if (!needle) return null
    const found: { start: number; end: number }[] = []
    for (let i = hay.text.indexOf(needle); i >= 0; i = hay.text.indexOf(needle, i + 1)) {
      found.push({ start: hay.from[i], end: hay.to[i + needle.length - 1] })
    }
    if (found.length === 0) continue
    if (near !== undefined) {
      const off = (f: { start: number }): number => Math.abs(f.start - near * text.length)
      return found.reduce((a, b) => (off(b) < off(a) ? b : a))
    }
    const whole = (f: { start: number; end: number }): boolean =>
      !(LETTER.test(text[f.start - 1] ?? '') && LETTER.test(text[f.start])) && !(LETTER.test(text[f.end - 1]) && LETTER.test(text[f.end] ?? ''))
    return found.find(whole) ?? found[0]
  }
  return null
}

// ---------------------------------------------------------------------------
// Several marks on the same words

/** What is shown as one highlight. Each question to Claude is a mark of its own on the same words. */
export interface MarkGroup extends DocMark {
  /** Every mark on these words, this one included. */
  members: DocMark[]
  /** Those that are questions to Claude, oldest first. */
  asked: DocMark[]
}

export function samePlace(a: DocSelection, b: DocSelection): boolean {
  if (a.page !== b.page || a.text !== b.text || !a.rects.length !== !b.rects.length) return false
  const [p] = a.rects
  const [q] = b.rects
  return !p || !q || (Math.abs(p.x - q.x) < 0.005 && Math.abs(p.y - q.y) < 0.005)
}

/** A question Claude hasn't answered yet, or never will: nothing to show. */
const waiting = (m: DocMark): boolean => m.question !== null && m.answer === null && !m.note

/**
 * A material's marks as highlights, in reading order. The one with the note, if any, stands
 * for the rest. `texts` are the pages' texts, for documents without a fixed layout.
 */
export function groupMarks(list: DocMark[], texts: string[] | null = null): MarkGroup[] {
  const groups: DocMark[][] = []
  for (const m of list) {
    if (waiting(m)) continue
    const g = groups.find((x) => samePlace(x[0], m))
    if (g) g.push(m)
    else groups.push([m])
  }
  const top = (m: DocMark): number => {
    const text = texts?.[m.page - 1]
    if (text) return (findQuote(text, m.text, m.rects[0]?.y)?.start ?? 0) / text.length
    return m.rects.length ? Math.min(...m.rects.map((r) => r.y)) : 0
  }
  const tops = new Map(groups.map((g) => [g[0].id, top(g[0])]))
  const at = (g: MarkGroup): number => tops.get(g.members[0].id) ?? 0
  return groups
    .map((members) => {
      const lead = members.find((m) => m.note) ?? members.find((m) => m.question === null) ?? members[0]
      return { ...lead, members, asked: members.filter((m) => m.question !== null).sort((a, b) => a.createdAt.localeCompare(b.createdAt)) }
    })
    .sort((a, b) => a.page - b.page || at(a) - at(b) || a.id - b.id)
}

// ---------------------------------------------------------------------------
// Reading the page

/** The text nodes, and line breaks, of an element that a range takes in, as runs. */
export function runsIn(range: Range, root: Element, page: number): Run[] {
  const out: Run[] = []
  if (!range.intersectsNode(root)) return out
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node instanceof HTMLBRElement) {
      if (range.intersectsNode(node)) out.push({ page, text: '\n', rects: [] })
      continue
    }
    if (!(node instanceof Text) || !range.intersectsNode(node)) continue
    const start = node === range.startContainer ? range.startOffset : 0
    const end = node === range.endContainer ? range.endOffset : node.length
    if (end <= start) continue
    const piece = document.createRange()
    piece.setStart(node, start)
    piece.setEnd(node, end)
    out.push({ page, text: node.data.slice(start, end), rects: [...piece.getClientRects()], at: start })
  }
  return out
}

/** The ranges of an element's text that hold a quote, one for each text node. */
export function quoteRanges(root: Element, quote: string, near?: number): Range[] {
  const nodes: { node: Text; at: number }[] = []
  let text = ''
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    if (node instanceof HTMLBRElement) text += '\n'
    else if (node instanceof Text) {
      nodes.push({ node, at: text.length })
      text += node.data
    }
  }
  const found = findQuote(text, quote, near)
  if (!found) return []
  return nodes.flatMap(({ node, at }) => {
    const start = Math.max(0, found.start - at)
    const end = Math.min(node.length, found.end - at)
    if (end <= start) return []
    const r = document.createRange()
    r.setStart(node, start)
    r.setEnd(node, end)
    return [r]
  })
}
