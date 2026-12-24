import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { PDFDocumentProxy, RenderTask } from '../lib/pdfjs'
import { Icon } from './Icon'
import { Segmented } from './ui'
import { keepInView } from './ViewerBar'

export interface OutlineItem {
  title: string
  dest: string | unknown[] | null
  items: OutlineItem[]
}

const THUMB_WIDTH = 132
/** Thumbnails kept once drawn; beyond this the ones out of view are dropped. */
const MAX_DRAWN = 60

/** The panel beside a PDF: a small picture of each page, its outline if it has one, and its highlights. */
export function PdfSide({
  pdf,
  page,
  rotation,
  outline,
  onPage,
  onOutline,
  notes = null
}: {
  pdf: PDFDocumentProxy
  page: number
  rotation: number
  outline: OutlineItem[] | null
  onPage: (n: number) => void
  onOutline: (dest: OutlineItem['dest']) => void
  /** The list of highlights, for documents that can have them. */
  notes?: ReactNode
}) {
  const [tab, setTab] = useState<'pages' | 'outline' | 'notes'>('pages')
  return (
    <aside className={notes && tab === 'notes' ? 'viewer-side is-notes' : 'viewer-side'} aria-label={notes ? 'Pages, outline and notes' : 'Pages and outline'} data-testid="viewer-side">
      {outline || notes ? (
        <div className="viewer-side-tabs">
          <Segmented
            label="Side panel"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'pages', label: 'Pages' },
              ...(outline ? [{ value: 'outline' as const, label: 'Outline' }] : []),
              ...(notes ? [{ value: 'notes' as const, label: 'Notes' }] : [])
            ]}
          />
        </div>
      ) : null}
      {outline && tab === 'outline' ? (
        <nav className="viewer-outline" aria-label="Outline">
          <OutlineList items={outline} depth={0} onOpen={onOutline} />
        </nav>
      ) : notes && tab === 'notes' ? (
        notes
      ) : (
        <Thumbnails pdf={pdf} page={page} rotation={rotation} onPage={onPage} />
      )}
    </aside>
  )
}

function OutlineList({ items, depth, onOpen }: { items: OutlineItem[]; depth: number; onOpen: (dest: OutlineItem['dest']) => void }) {
  return (
    <ul>
      {items.map((it, i) => (
        <OutlineRow key={i} item={it} depth={depth} onOpen={onOpen} />
      ))}
    </ul>
  )
}

function OutlineRow({ item, depth, onOpen }: { item: OutlineItem; depth: number; onOpen: (dest: OutlineItem['dest']) => void }) {
  const [open, setOpen] = useState(depth === 0)
  const title = item.title.trim() || 'Untitled'
  return (
    <li>
      <div className="outline-row" style={{ paddingLeft: depth * 14 }}>
        {item.items.length ? (
          <button type="button" className={open ? 'outline-toggle is-open' : 'outline-toggle'} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} what is under ${title}`} onClick={() => setOpen(!open)}>
            <Icon name="chevronDown" size={14} />
          </button>
        ) : (
          <span className="outline-toggle" aria-hidden="true" />
        )}
        <button type="button" className="outline-link" onClick={() => onOpen(item.dest)} disabled={!item.dest}>
          {title}
        </button>
      </div>
      {open && item.items.length ? <OutlineList items={item.items} depth={depth + 1} onOpen={onOpen} /> : null}
    </li>
  )
}

function Thumbnails({ pdf, page, rotation, onPage }: { pdf: PDFDocumentProxy; page: number; rotation: number; onPage: (n: number) => void }) {
  const list = useRef<HTMLDivElement>(null)

  // Draw the thumbnails in view one at a time, straight into the page: hundreds of them would be
  // slow to keep in React's state.
  useEffect(() => {
    const el = list.current
    if (!el) return
    let live = true
    let task: RenderTask | null = null
    let busy = false
    const wanted = new Set<number>()
    const drawn = new Set<number>()
    const boxes = [...el.querySelectorAll<HTMLElement>('.thumb-page')]

    const size = (box: HTMLElement, w: number, h: number): void => {
      box.style.aspectRatio = `${w} / ${h}`
    }
    void pdf
      .getPage(1)
      .then((p) => {
        if (!live) return
        const v = p.getViewport({ scale: 1, rotation: (p.rotate + rotation) % 360 })
        for (const b of boxes) if (!b.firstChild) size(b, v.width, v.height)
        const current = el.querySelector<HTMLElement>('[aria-current="page"]')
        if (current) keepInView(el, current)
      })
      .catch(() => undefined)

    const draw = async (n: number): Promise<void> => {
      const p = await pdf.getPage(n)
      if (!live || !wanted.has(n)) return
      const base = p.getViewport({ scale: 1, rotation: (p.rotate + rotation) % 360 })
      const width = Math.round(THUMB_WIDTH * Math.min(2, window.devicePixelRatio || 1))
      const viewport = p.getViewport({ scale: width / base.width, rotation: (p.rotate + rotation) % 360 })
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = Math.max(1, Math.round(viewport.height))
      task = p.render({ canvas, viewport })
      await task.promise
      if (!live) return
      size(boxes[n - 1], base.width, base.height)
      boxes[n - 1].replaceChildren(canvas)
      drawn.add(n)
      for (const old of drawn) {
        if (drawn.size <= MAX_DRAWN) break
        if (wanted.has(old)) continue
        boxes[old - 1].replaceChildren()
        drawn.delete(old)
      }
    }
    const run = async (): Promise<void> => {
      if (busy) return
      busy = true
      while (live) {
        const next = [...wanted].filter((n) => !drawn.has(n)).sort((a, b) => a - b)[0]
        if (next === undefined) break
        try {
          await draw(next)
        } catch {
          drawn.add(next) // Leave a page that can't be drawn blank rather than trying for ever.
        }
      }
      busy = false
    }
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page)
          if (e.isIntersecting) wanted.add(n)
          else wanted.delete(n)
        }
        void run()
      },
      { root: el, rootMargin: '300px 0px' }
    )
    for (const b of boxes) io.observe(b)
    return () => {
      live = false
      io.disconnect()
      task?.cancel()
      for (const b of boxes) b.replaceChildren()
    }
  }, [pdf, rotation])

  useEffect(() => {
    const el = list.current
    const item = el?.querySelector<HTMLElement>(`[data-thumb="${page}"]`)
    if (el && item) keepInView(el, item)
  }, [page])

  return (
    <div className="viewer-thumbs" ref={list}>
      {Array.from({ length: pdf.numPages }, (_, i) => i + 1).map((n) => (
        <button
          key={n}
          type="button"
          className={n === page ? 'thumb is-current' : 'thumb'}
          data-thumb={n}
          aria-label={`Page ${n}`}
          aria-current={n === page ? 'page' : undefined}
          // One stop for the Tab key: the current page. The arrow keys move through the rest.
          tabIndex={n === page ? 0 : -1}
          onClick={() => onPage(n)}
        >
          <span className="thumb-page" data-page={n} />
          <span className="thumb-n num">{n}</span>
        </button>
      ))}
    </div>
  )
}
