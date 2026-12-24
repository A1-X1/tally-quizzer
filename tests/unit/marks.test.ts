import { describe, expect, it } from 'vitest'
import type { DB } from '../../src/main/db/connection'
import { createModule } from '../../src/main/services/modules'
import { addMark, listMarks, markInput, removeMark, updateMark } from '../../src/main/services/marks'
import { cleanQuote, findQuote, fromPageRect, groupMarks, selectionParts, toPageRects, type Box, type Run } from '../../src/renderer/src/lib/selection'
import { MAX_MARK_NOTE, MAX_MARK_QUOTE, MAX_MARK_RECTS } from '../../src/shared/marks'
import type { DocMark, MarkColour, MarkRect } from '../../src/shared/types'
import { freshDb } from './helpers'

const page: Box = { left: 100, top: 50, width: 600, height: 800 }
const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height })
const near = (a: MarkRect, b: MarkRect): void => {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(a[k]).toBeCloseTo(b[k], 4)
}

/** Where a rectangle of the unrotated page is on screen when the page is drawn at a size and rotation. */
function onScreen(r: MarkRect, rotation: number, scale: number): { client: Box; page: Box } {
  const [w, h] = rotation % 180 ? [800 * scale, 600 * scale] : [600 * scale, 800 * scale]
  const d = fromPageRect(r, rotation)
  return { page: box(33, -120, w, h), client: box(33 + d.x * w, -120 + d.y * h, d.w * w, d.h * h) }
}

describe('where a highlight is on the page', () => {
  const r: MarkRect = { x: 0.1, y: 0.2, w: 0.5, h: 0.03 }

  it('turns clockwise with the page', () => {
    near(fromPageRect(r, 0), r)
    near(fromPageRect(r, 90), { x: 0.77, y: 0.1, w: 0.03, h: 0.5 })
    near(fromPageRect(r, 180), { x: 0.4, y: 0.77, w: 0.5, h: 0.03 })
    near(fromPageRect(r, 270), { x: 0.2, y: 0.4, w: 0.03, h: 0.5 })
    near(fromPageRect(r, 450), fromPageRect(r, 90))
    near(fromPageRect(r, -90), fromPageRect(r, 270))
  })

  it('rects survive a round trip at 0, 90, 180 and 270 degrees', () => {
    for (const rotation of [0, 90, 180, 270]) {
      for (const scale of [0.6, 1, 2]) {
        const at = onScreen(r, rotation, scale)
        const back = toPageRects([at.client], at.page, rotation)
        expect(back).toHaveLength(1)
        near(back[0], r)
      }
    }
  })

  it('rects on one line join', () => {
    const line = [box(160, 100, 40, 12), box(204, 100, 60, 12), box(264, 97, 6, 8)]
    const [one, ...rest] = toPageRects(line, page, 0)
    expect(rest).toEqual([])
    near(one, { x: 0.1, y: 47 / 800, w: 110 / 600, h: 15 / 800 })
  })

  it('rects on different lines and in different columns stay apart', () => {
    expect(toPageRects([box(160, 100, 200, 12), box(160, 115, 200, 12)], page, 0)).toHaveLength(2)
    expect(toPageRects([box(160, 100, 200, 12), box(420, 100, 200, 12)], page, 0)).toHaveLength(2)
  })

  it('joins along the line when the page is on its side', () => {
    const side = box(0, 0, 800, 600)
    expect(toPageRects([box(300, 50, 12, 40), box(300, 94, 12, 70)], side, 90)).toHaveLength(1)
    expect(toPageRects([box(300, 50, 12, 200), box(285, 50, 12, 200)], side, 90)).toHaveLength(2)
  })

  it('stays within the page, and drops what has no size', () => {
    const rects = toPageRects([box(80, 100, 100, 12), box(300, 300, 0, 12), box(900, 900, 10, 10)], page, 0)
    expect(rects).toHaveLength(1)
    near(rects[0], { x: 0, y: 50 / 800, w: 80 / 600, h: 12 / 800 })
    expect(toPageRects([box(1, 1, 5, 5)], box(0, 0, 0, 0), 0)).toEqual([])
  })

  it('never makes more than may be saved', () => {
    const many = Array.from({ length: 900 }, (_, i) => box(100 + (i % 10) * 60, 50 + Math.floor(i / 10) * 8.5, 8, 7))
    const rects = toPageRects(many, page, 0)
    expect(rects.length).toBeGreaterThan(0)
    expect(rects.length).toBeLessThanOrEqual(MAX_MARK_RECTS)
  })
})

describe('what was selected', () => {
  const pages = new Map([
    [1, { box: page, rotation: 0 }],
    [2, { box: box(100, 870, 600, 800), rotation: 0 }]
  ])
  const run = (n: number, text: string, ...rects: Box[]): Run => ({ page: n, text, rects })

  it('a selection over two pages makes one mark per page', () => {
    const parts = selectionParts(7, [run(1, 'ends here', box(160, 800, 90, 12)), run(1, '\n'), run(2, 'and goes on', box(160, 900, 110, 12))], pages)
    expect(parts.map((p) => [p.materialId, p.page, p.text, p.rects.length])).toEqual([
      [7, 1, 'ends here', 1],
      [7, 2, 'and goes on', 1]
    ])
    near(parts[1].rects[0], { x: 0.1, y: 30 / 800, w: 110 / 600, h: 12 / 800 })
  })

  it('leaves out pages where only spaces were selected', () => {
    expect(selectionParts(7, [run(1, ' \n', box(160, 800, 4, 12)), run(2, 'word', box(160, 900, 40, 12))], pages).map((p) => p.page)).toEqual([2])
    expect(selectionParts(7, [run(1, '\n')], pages)).toEqual([])
  })

  it('leaves the space at either end out of the highlight', () => {
    const [p] = selectionParts(7, [run(1, ' ', box(150, 100, 4, 12)), run(1, 'word', box(160, 100, 40, 12)), run(1, '\n'), run(1, ' ', box(160, 130, 4, 12))], pages)
    expect(p.text).toBe('word')
    expect(p.rects).toHaveLength(1)
    near(p.rects[0], { x: 0.1, y: 50 / 800, w: 40 / 600, h: 12 / 800 })
  })

  it('gives a clean quote', () => {
    expect(cleanQuote('  The end.\n\n')).toBe('The end.')
    expect(cleanQuote('de\uFB01ne the \uFB02ow\u00A0of\u200Bit')).toBe('define the flow ofit')
    expect(cleanQuote('photo-\nsynthesis in 3-\n5 steps')).toBe('photosynthesis in 3- 5 steps')
    expect(cleanQuote('co\u00ADoperate\u0000')).toBe('cooperate')
    // Superscripts and maths letters mean something: they are not flattened.
    expect(cleanQuote('x² ≤ ℝ')).toBe('x² ≤ ℝ')
  })

  it('needs no rectangles for text pages, unless the words are there more than once', () => {
    const text = 'A cell has walls.\nThe  cell divides. cell'
    const texts = new Map([[1, { text }]])
    const at = (start: number, end: number) => selectionParts(7, [{ page: 1, text: text.slice(start, end), rects: [], at: start }], texts)[0]
    expect(at(18, 36)).toEqual({ materialId: 7, page: 1, text: 'The cell divides.', rects: [] })
    expect(at(2, 6).rects).toEqual([])
    for (const start of [22, 36]) {
      const part = at(start, start + 5)
      const found = findQuote(text, part.text, part.rects[0]?.y)
      expect(text.slice(found!.start, found!.end)).toBe('cell')
      expect(found!.start).toBe(text.indexOf('cell', start))
    }
  })
})

describe('finding a quote again', () => {
  const find = (text: string, quote: string, at?: number): string | null => {
    const f = findQuote(text, quote, at)
    return f && text.slice(f.start, f.end)
  }
  it('looks past line breaks, hyphens, ligatures and case', () => {
    expect(find('So photo-\nsynthesis   needs\nlight.', 'photosynthesis needs light')).toBe('photo-\nsynthesis   needs\nlight')
    expect(find('We de\uFB01ne it', 'define it')).toBe('de\uFB01ne it')
    expect(find('a (b) [c]', '(b) [c]')).toBe('(b) [c]')
    expect(find('nothing here', 'something')).toBeNull()
    expect(find('nothing here', ' - ')).toBeNull()
  })
  it('prefers whole words, and otherwise the nearest', () => {
    expect(findQuote('concat the cat', 'cat')?.start).toBe(11)
    expect(findQuote('concat the cat', 'cat', 3 / 14)?.start).toBe(3)
  })
  it('settles for the beginning when the rest runs on to the next page', () => {
    expect(find('x one two three four five six', 'one two three four five six seven eight nine ten')).toBe('one two three four five')
  })
  it('keeps its place after letters that grow or shrink when compared', () => {
    expect(find('İİ ﬃ 𝑥 then this', 'then this')).toBe('then this')
  })
})

describe('several marks on the same words', () => {
  const rect = { x: 0.1, y: 0.5, w: 0.2, h: 0.02 }
  const mark = (id: number, change: Partial<DocMark>): DocMark => ({
    id, materialId: 1, page: 1, text: 'osmosis', rects: [rect], colour: 'yellow', note: '', question: null, answer: null, createdAt: `2026-01-0${id}`, updatedAt: '', ...change
  })
  it('show as one highlight with its questions together', () => {
    const [g, ...rest] = groupMarks([mark(3, { question: 'And then?', answer: 'B' }), mark(2, { question: 'Why?', answer: 'A', rects: [{ ...rect, x: 0.1002 }] }), mark(4, { colour: 'pink' })])
    expect(rest).toEqual([])
    expect([g.id, g.colour, g.members.length, g.asked.map((m) => m.question)]).toEqual([4, 'pink', 3, ['Why?', 'And then?']])
  })
  it('stay apart when the words are somewhere else', () => {
    expect(groupMarks([mark(1, {}), mark(2, { rects: [{ ...rect, y: 0.2 }] }), mark(3, { page: 2 }), mark(4, { text: 'osmosis is' })]).map((g) => g.id)).toEqual([2, 1, 4, 3])
  })
  it('are in reading order on a page of text, where only some have a place', () => {
    const text = 'One cell. Another cell, and the end.'
    const list = [mark(1, { text: 'the end', rects: [] }), mark(2, { text: 'cell', rects: [{ x: 0, y: 18 / text.length, w: 0, h: 0 }] })]
    expect(groupMarks(list, [text]).map((g) => g.id)).toEqual([2, 1])
  })
  it('leaves out questions still waiting for an answer, unless they have a note', () => {
    expect(groupMarks([mark(1, { question: 'Why?' }), mark(2, { question: 'How?', note: 'mine', page: 2 })]).map((g) => g.id)).toEqual([2])
  })
})

// ---------------------------------------------------------------------------

function material(db: DB, text: string, kind = 'pdf'): number {
  const m = createModule(db, { name: `M${Math.random()}`, code: null, colour: 'teal', description: null })
  return Number(
    db
      .prepare(
        `INSERT INTO materials (module_id, label, filename, kind, content_sha256, bytes, chars, text, added_at) VALUES (?, 'L1', 'l1', ?, 'sha', 1, 1, ?, '2026-01-01')`
      )
      .run(m.id, kind, text).lastInsertRowid
  )
}

const rect: MarkRect = { x: 0.1, y: 0.1, w: 0.5, h: 0.02 }

function setup() {
  const { db } = freshDb()
  const id = material(db, '[Page 1]\nOne\n\n[Page 2]\nTwo')
  const base = { materialId: id, page: 1, text: 'One', rects: [rect], colour: 'yellow' as MarkColour, note: '' }
  return { db, id, base }
}

describe('saving highlights and notes', () => {
  it('adds, lists in reading order, edits and removes', () => {
    const { db, id, base } = setup()
    const late = addMark(db, { ...base, page: 2, text: 'Two' })
    const low = addMark(db, { ...base, rects: [{ ...rect, y: 0.8 }] })
    const high = addMark(db, { ...base, note: '  Learn this\nline  ' })
    expect(high).toMatchObject({ materialId: id, page: 1, text: 'One', rects: [rect], colour: 'yellow', note: 'Learn this\nline', question: null, answer: null })
    expect(listMarks(db, id).map((m) => m.id)).toEqual([high.id, low.id, late.id])
    expect(updateMark(db, { id: low.id, colour: 'pink' })).toMatchObject({ colour: 'pink', note: '' })
    expect(updateMark(db, { id: high.id, note: '' })).toMatchObject({ colour: 'yellow', note: '' })
    removeMark(db, low.id)
    expect(listMarks(db, id).map((m) => m.id)).toEqual([high.id, late.id])
    expect(db.prepare(`SELECT COUNT(*) FROM sync_tombstones WHERE kind = 'doc_marks'`).pluck().get()).toBe(1)
  })

  it('editing changes updated_at', () => {
    const { db, base } = setup()
    const m = addMark(db, base)
    // Even at once, or when another computer's clock was ahead: the later edit must win when syncing.
    const a = updateMark(db, { id: m.id, note: 'a' })
    expect(a.updatedAt > m.updatedAt).toBe(true)
    db.prepare(`UPDATE doc_marks SET updated_at = '2999-01-01T00:00:00.000Z' WHERE id = ?`).run(m.id)
    expect(updateMark(db, { id: m.id, note: 'b' }).updatedAt).toBe('2999-01-01T00:00:00.001Z')
    expect(updateMark(db, { id: m.id, note: 'b' }).updatedAt).toBe('2999-01-01T00:00:00.001Z')
    expect(a.createdAt).toBe(m.createdAt)
  })

  it('a bad colour, page or rect is refused', () => {
    const { db, id, base } = setup()
    const bad = (change: object): void => expect(() => addMark(db, { ...base, ...change }), JSON.stringify(change)).toThrow()
    bad({ colour: 'red' })
    for (const page of [0, -1, 1.5, 3, NaN]) bad({ page })
    for (const change of [{ x: -0.1 }, { y: 1.2 }, { w: 0.95 }, { h: NaN }, { h: 0.95 }, { w: Infinity }]) bad({ rects: [{ ...rect, ...change }] })
    bad({ rects: Array.from({ length: MAX_MARK_RECTS + 1 }, () => rect) })
    bad({ materialId: 999 })
    const m = addMark(db, base)
    expect(() => updateMark(db, { id: m.id, colour: 'red' as MarkColour })).toThrow()
    expect(() => updateMark(db, { id: 999, note: 'x' })).toThrow(/no longer/)
    expect(listMarks(db, id)).toHaveLength(1)
  })

  it('knows the parts of a Word file, but not the pages of a PDF without page markers', () => {
    const { db } = freshDb()
    const base = { text: 'x', rects: [], colour: 'blue' as MarkColour, note: '' }
    const word = material(db, 'Only one part', 'docx')
    expect(addMark(db, { ...base, materialId: word, page: 1 }).page).toBe(1)
    expect(() => addMark(db, { ...base, materialId: word, page: 2 })).toThrow(/page/)
    expect(addMark(db, { ...base, materialId: material(db, 'No markers'), page: 40 }).page).toBe(40)
  })

  it('quote and note lengths are limited', () => {
    const { db, base } = setup()
    expect(addMark(db, { ...base, text: 'q'.repeat(MAX_MARK_QUOTE), note: 'n'.repeat(MAX_MARK_NOTE) }).text).toHaveLength(MAX_MARK_QUOTE)
    expect(() => addMark(db, { ...base, text: 'q'.repeat(MAX_MARK_QUOTE + 1) })).toThrow(/too long/)
    expect(() => addMark(db, { ...base, note: 'n'.repeat(MAX_MARK_NOTE + 1) })).toThrow(/too long/)
    expect(() => addMark(db, { ...base, text: ' \n\u0000 ' })).toThrow(/Select some text/)
    const m = addMark(db, base)
    expect(() => updateMark(db, { id: m.id, note: 'n'.repeat(MAX_MARK_NOTE + 1) })).toThrow(/too long/)
  })

  it('damaged rows from a synced copy still list', () => {
    const { db, id, base } = setup()
    const m = addMark(db, base)
    db.prepare(`UPDATE doc_marks SET rects_json = '{"x":', colour = 'puce' WHERE id = ?`).run(m.id)
    expect(listMarks(db, id)).toMatchObject([{ rects: [], colour: 'yellow' }])
    db.prepare(`UPDATE doc_marks SET rects_json = '[null, {"x":5,"y":0,"w":1,"h":1}, {"x":0,"y":0,"w":1,"h":1}]' WHERE id = ?`).run(m.id)
    expect(listMarks(db, id)[0].rects).toEqual([{ x: 0, y: 0, w: 1, h: 1 }])
  })

  it('requests with anything extra are refused', () => {
    const ok = { materialId: 1, page: 1, text: 'x', rects: [rect], colour: 'pink', note: '' }
    expect(markInput.safeParse(ok).success).toBe(true)
    for (const change of [{ answer: 'x' }, { colour: 'red' }, { page: 0 }, { rects: [{ ...rect, z: 1 }] }, { rects: [{ ...rect, x: 2 }] }]) {
      expect(markInput.safeParse({ ...ok, ...change }).success, JSON.stringify(change)).toBe(false)
    }
  })
})
