import type { PDFViewer as PdfJsViewer } from 'pdfjs-dist/web/pdf_viewer.mjs'
import type { DocMark, MarkRect } from '../../../shared/types'
import { fromPageRect, quoteRanges, toPageRects, type MarkGroup, type PageAt } from './selection'

interface PageView {
  div: HTMLElement
  viewport: { rotation: number }
}

const sized = (rects: MarkRect[]): MarkRect[] => rects.filter((r) => r.w > 0 && r.h > 0)

/**
 * Highlights drawn on the pages PDF.js has drawn. It throws a page's contents away when the page
 * leaves the view, is zoomed or is turned, so each page's marks are drawn again after it. They sit
 * between the picture of the page and its text layer: the text stays on top, to be selected.
 */
export class PdfMarks {
  private byPage = new Map<number, MarkGroup[]>()
  /** Where marks without rectangles (made on a page of plain text) turned out to be. */
  private found = new Map<number, MarkRect[]>()
  private flashing: number | null = null
  /** Called when a mark that had to be looked up is on the page. */
  onFound: (mark: DocMark) => void = () => undefined

  constructor(
    private viewer: PdfJsViewer,
    private root: HTMLElement
  ) {}

  private view(page: number): PageView | undefined {
    return this.viewer.getPageView(page - 1) as PageView | undefined
  }

  set(list: MarkGroup[]): void {
    this.byPage = new Map()
    for (const m of list) this.byPage.set(m.page, [...(this.byPage.get(m.page) ?? []), m])
    this.drawAll()
  }

  drawAll(): void {
    for (const wrapper of this.root.querySelectorAll('.page > .canvasWrapper')) this.draw(Number((wrapper.parentElement as HTMLElement).dataset.pageNumber))
  }

  draw(page: number): void {
    const view = this.view(page)
    if (!view) return
    view.div.querySelector(':scope > .mark-layer')?.remove()
    const under = view.div.querySelector(':scope > .canvasWrapper')
    const marks = this.byPage.get(page)
    if (!under || !marks) return
    const { rotation } = view.viewport
    const layer = document.createElement('div')
    layer.className = 'mark-layer'
    layer.dataset.turned = String(rotation)
    const fresh: DocMark[] = []
    for (const m of marks) {
      const known = this.found.has(m.id)
      const rects = this.rectsOf(m)
      if (rects.length === 0) continue
      if (!known && this.found.has(m.id)) fresh.push(m)
      const el = document.createElement('div')
      el.className = `mark mark-${m.colour}${m.note || m.asked.length ? ' is-noted' : ''}${m.id === this.flashing ? ' is-flashing' : ''}`
      el.dataset.mark = String(m.id)
      for (const r of rects) {
        const d = fromPageRect(r, rotation)
        const box = document.createElement('i')
        // Fractions of the page, so they follow it while a zoom is still being drawn.
        Object.assign(box.style, { left: `${d.x * 100}%`, top: `${d.y * 100}%`, width: `${d.w * 100}%`, height: `${d.h * 100}%` })
        el.append(box)
      }
      layer.append(el)
    }
    under.after(layer)
    for (const m of fresh) this.onFound(m)
  }

  /** Where a mark is on the unrotated page; empty while that isn't known. */
  rectsOf(m: DocMark): MarkRect[] {
    const own = sized(m.rects)
    if (own.length) return own
    const known = this.found.get(m.id)
    if (known) return known
    const view = this.view(m.page)
    const text = view?.div.querySelector<HTMLElement>(':scope > .textLayer')
    if (!view || !text || text.hidden || !text.firstChild) return []
    const ranges = quoteRanges(text, m.text, m.rects[0]?.y)
    const rects = toPageRects(
      ranges.flatMap((r) => (r.toString().trim() ? [...r.getClientRects()] : [])),
      view.div.getBoundingClientRect(),
      view.viewport.rotation
    )
    if (rects.length) this.found.set(m.id, rects)
    return rects
  }

  /** Where a mark is in the window now. */
  boxes(m: DocMark): DOMRect[] {
    const view = this.view(m.page)
    if (!view) return []
    const p = view.div.getBoundingClientRect()
    return this.rectsOf(m).map((r) => {
      const d = fromPageRect(r, view.viewport.rotation)
      return new DOMRect(p.left + d.x * p.width, p.top + d.y * p.height, d.w * p.width, d.h * p.height)
    })
  }

  /** The marks under a point, the one drawn last first. */
  at(x: number, y: number): DocMark[] {
    const page = document.elementFromPoint(x, y)?.closest<HTMLElement>('.page')
    const marks = page && this.root.contains(page) ? (this.byPage.get(Number(page.dataset.pageNumber)) ?? []) : []
    return marks.filter((m) => this.boxes(m).some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)).reverse()
  }

  /** Pages with text to select, and where they are. */
  pages(): { page: number; root: Element; at: PageAt }[] {
    return [...this.root.querySelectorAll('.page > .textLayer')].flatMap((root) => {
      const div = root.parentElement as HTMLElement
      const page = Number(div.dataset.pageNumber)
      const view = this.view(page)
      return view ? [{ page, root, at: { box: div.getBoundingClientRect(), rotation: view.viewport.rotation } }] : []
    })
  }

  /**
   * The place in the text nearest a point that is on a page but not on any words. A drag that
   * starts or ends in the margin otherwise begins or stops in the wrong place, or selects nothing.
   */
  nearest(x: number, y: number): { node: Text; offset: number } | null {
    const under = document.elementFromPoint(x, y)
    const layer = under?.closest('.page')?.querySelector(':scope > .textLayer')
    if (!layer || !this.root.contains(layer) || (under !== layer && !under?.matches('.endOfContent'))) return null
    let best: { d: number; r: DOMRect } | null = null
    for (const span of layer.querySelectorAll('span')) {
      if (span.firstElementChild || !span.textContent?.trim()) continue
      const r = span.getBoundingClientRect()
      const d = Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom))
      if (!best || d < best.d) best = { d, r }
    }
    if (!best) return null
    const within = (v: number, lo: number, hi: number): number => Math.min(hi - 0.5, Math.max(lo + 0.5, v))
    const at = document.caretPositionFromPoint(within(x, best.r.left, best.r.right), within(y, best.r.top, best.r.bottom))
    return at?.offsetNode instanceof Text && layer.contains(at.offsetNode) ? { node: at.offsetNode, offset: at.offset } : null
  }

  flash(m: DocMark | null): void {
    this.flashing = m?.id ?? null
    if (m) this.draw(m.page)
    else this.drawAll()
  }
}
