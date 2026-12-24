import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MARK_COLOURS, type DocMark, type ViewerDocument } from '../../../shared/types'
import { findQuote, type MarkGroup } from '../lib/selection'
import { placeIn, rememberPlace, saveViewerPrefs, viewerPrefs } from '../lib/viewerMemory'
import { MarkTools, NotesList, QuizPageButton, type MarksState, type Surface } from './DocMarks'
import type { Jump } from './PdfViewer'
import { Segmented } from './ui'
import { BarButton, FindBar, keepInView, NO_FIND, PageControl, shortcut, useViewerKeys, type FindState } from './ViewerBar'

interface Hit {
  page: number
  start: number
  end: number
}

/** Matches for what was typed, treating any run of spaces and line breaks as one space. */
export function findInPages(pages: { text: string }[], query: string, only: number | null = null): Hit[] {
  const words = query.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const re = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+'), 'gi')
  const out: Hit[] = []
  for (const [i, p] of pages.entries()) {
    if (only !== null && i !== only) continue
    for (const m of p.text.matchAll(re)) out.push({ page: i, start: m.index, end: m.index + m[0].length })
    if (out.length > 5000) break
  }
  return out
}

/** A document with no PDF to show: its text, a page (or part) at a time, with the same controls. */
export function TextPages({
  pages,
  docKey,
  jump,
  compact,
  materialId = null,
  marks = null,
  onPage
}: {
  pages: ViewerDocument['pages']
  docKey: string
  jump: Jump
  compact: boolean
  /** The material this is, with its highlights. */
  materialId?: number | null
  marks?: MarksState | null
  onPage?: (page: number) => void
}) {
  const root = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const findInput = useRef<HTMLInputElement>(null)
  const [page, setPage] = useState(1)
  const [side, setSide] = useState(() => viewerPrefs().side)
  const [size, setSize] = useState(() => viewerPrefs().textSize)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>([])
  const [at, setAt] = useState(0)
  const [tab, setTab] = useState<'pages' | 'notes'>('pages')
  const [flashing, setFlashing] = useState<number | null>(null)
  const count = pages.length
  const unit = useMemo(() => (/^slide/i.test(pages[0]?.label ?? '') ? 'slide' : /^part/i.test(pages[0]?.label ?? '') ? 'part' : 'page'), [pages])

  const sections = useCallback((): HTMLElement[] => [...(box.current?.querySelectorAll<HTMLElement>('.text-page') ?? [])], [])
  const scrollTo = useCallback(
    (n: number): void => {
      const el = sections()[Math.min(count, Math.max(1, n)) - 1]
      const b = box.current
      if (el && b) b.scrollTop += el.getBoundingClientRect().top - b.getBoundingClientRect().top - 12
    },
    [count, sections]
  )

  /** The text of a match, as a range to highlight. */
  const rangeOf = useCallback(
    (h: Hit): Range | null => {
      const node = sections()[h.page]?.querySelector('.text-body')?.firstChild
      if (!node) return null
      const r = new Range()
      r.setStart(node, h.start)
      r.setEnd(node, h.end)
      return r
    },
    [sections]
  )
  const showHit = useCallback(
    (h: Hit | undefined): void => {
      const r = h ? rangeOf(h) : null
      const b = box.current
      if (!r || !b) return
      const rect = r.getBoundingClientRect()
      const view = b.getBoundingClientRect()
      if (rect.top < view.top + 40 || rect.bottom > view.bottom - 40) b.scrollTop += rect.top - view.top - view.height / 3
    },
    [rangeOf]
  )

  // Highlights are painted over the text, so it stays one piece and selects cleanly.
  useEffect(() => {
    const ranges = hits.flatMap((h, i) => (i === at ? [] : (rangeOf(h) ?? [])))
    const here = hits[at] ? rangeOf(hits[at]) : null
    CSS.highlights.set('viewer-find', new Highlight(...ranges))
    CSS.highlights.set('viewer-find-here', here ? new Highlight(here) : new Highlight())
    return () => {
      CSS.highlights.delete('viewer-find')
      CSS.highlights.delete('viewer-find-here')
    }
  }, [hits, at, rangeOf])

  // Highlights are painted the same way. The words are looked up, since text has no fixed place.
  const saved = marks?.list
  const placed = useMemo(() => {
    const out = new Map<number, Hit>()
    for (const m of saved ?? []) {
      const found = pages[m.page - 1] ? findQuote(pages[m.page - 1].text, m.text, m.rects[0]?.y) : null
      if (found) out.set(m.id, { page: m.page - 1, ...found })
    }
    return out
  }, [saved, pages])
  useEffect(() => {
    if (!saved) return
    const paint = (name: string, on: (m: MarkGroup) => boolean, priority: number): void => {
      const h = new Highlight(...saved.filter(on).flatMap((m) => (placed.has(m.id) ? (rangeOf(placed.get(m.id) as Hit) ?? []) : [])))
      // Under what was searched for.
      h.priority = priority
      CSS.highlights.set(name, h)
    }
    for (const c of MARK_COLOURS) paint(`mark-${c}`, (m) => m.colour === c, -3)
    paint('mark-noted', (m) => !!m.note || m.asked.length > 0, -2)
    paint('mark-flash', (m) => m.id === flashing, -1)
    return () => {
      for (const n of [...MARK_COLOURS, 'noted', 'flash']) CSS.highlights.delete(`mark-${n}`)
    }
  }, [saved, placed, flashing, rangeOf])
  useEffect(() => {
    if (flashing === null) return
    const t = window.setTimeout(() => setFlashing(null), 2400)
    return () => window.clearTimeout(t)
  }, [flashing])
  const surface = useMemo<Surface>(() => {
    const boxes = (m: DocMark): DOMRect[] => {
      const h = placed.get(m.id)
      const r = h ? rangeOf(h) : null
      return r ? [...r.getClientRects()].filter((b) => b.width > 0) : []
    }
    return {
      pages: () =>
        sections().flatMap((s, i) => {
          const body = s.querySelector('.text-body')
          return body ? [{ page: i + 1, root: body, at: { text: pages[i].text } }] : []
        }),
      boxes,
      at: (x, y) => {
        const n = sections().findIndex((s) => s.contains(document.elementFromPoint(x, y))) + 1
        const here = (saved ?? []).filter((m) => m.page === n)
        return here.filter((m) => boxes(m).some((b) => x >= b.left && x <= b.right && y >= b.top && y <= b.bottom)).reverse()
      }
    }
  }, [placed, rangeOf, sections, pages, saved])
  const showMark = (m: DocMark): void => {
    const h = placed.get(m.id)
    if (h) showHit(h)
    else scrollTo(m.page)
    setFlashing(m.id)
  }

  // Go where asked, or back to where the reader was.
  const jumpN = jump.n
  const first = useRef(true)
  useEffect(() => {
    const target = jump.page ?? (first.current && !compact && !jump.find ? (placeIn(docKey)?.page ?? null) : null)
    first.current = false
    if (target !== null) scrollTo(target)
    const quote = jump.find ? findInPages(pages, jump.find, jump.page === null ? null : jump.page - 1).slice(0, 1) : []
    setHits(quote)
    setAt(0)
    showHit(quote[0])
    // A new `n` is what asks for a move.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jumpN, pages, docKey])

  // The current page is the one across the upper part of the view.
  useEffect(() => {
    const b = box.current
    if (!b) return
    let frame = 0
    let save = 0
    const on = (): void => {
      frame ||= requestAnimationFrame(() => {
        frame = 0
        const line = b.getBoundingClientRect().top + b.clientHeight / 4
        const all = sections()
        const atEnd = b.scrollTop > 0 && b.scrollTop + b.clientHeight >= b.scrollHeight - 2
        let n = atEnd ? all.length : 1
        if (!atEnd) for (const [i, el] of all.entries()) if (el.getBoundingClientRect().top <= line) n = i + 1
        setPage(n)
        if (compact) return
        window.clearTimeout(save)
        save = window.setTimeout(() => rememberPlace(docKey, { page: n, zoom: 'auto' }), 300)
      })
    }
    b.addEventListener('scroll', on, { passive: true })
    on()
    return () => {
      b.removeEventListener('scroll', on)
      cancelAnimationFrame(frame)
      window.clearTimeout(save)
    }
  }, [sections, compact, docKey, pages])

  const notify = useRef(onPage)
  useEffect(() => {
    notify.current = onPage
  })
  useEffect(() => {
    notify.current?.(page)
    const item = list.current?.querySelector<HTMLElement>('[aria-current="page"]')
    if (list.current && item) keepInView(list.current, item)
  }, [page])

  const search = (q: string): void => {
    const all = findInPages(pages, q)
    setHits(all)
    // Start from the page being read, not from the top.
    const from = Math.max(0, all.findIndex((h) => h.page >= page - 1))
    setAt(from)
    showHit(all[from])
  }
  const step = (back: boolean): void => {
    if (hits.length === 0) return
    const next = (at + (back ? hits.length - 1 : 1)) % hits.length
    setAt(next)
    showHit(hits[next])
  }
  const openFind = (): void => {
    setFinding(true)
    if (query) search(query)
    findInput.current?.focus()
    findInput.current?.select()
  }
  const closeFind = (): void => {
    setFinding(false)
    setHits([])
    box.current?.focus({ preventScroll: true })
  }
  const resize = (n: number): void => {
    const s = Math.round(Math.min(2.5, Math.max(0.7, n)) * 10) / 10
    const keep = page
    setSize(s)
    saveViewerPrefs({ textSize: s })
    requestAnimationFrame(() => scrollTo(keep))
  }

  useViewerKeys(root, compact, (e, typing) => {
    const b = box.current
    if (!b) return false
    const mod = e.ctrlKey || e.metaKey
    if (mod && !e.altKey) {
      if (e.key.toLowerCase() === 'f' && !e.shiftKey) openFind()
      else if (typing) return false
      else if (e.key === '=' || e.key === '+') resize(size + 0.1)
      else if (e.key === '-' || e.key === '_') resize(size - 0.1)
      else if (e.key === '0') resize(1)
      else if (e.key.toLowerCase() === 'a') document.getSelection()?.selectAllChildren(b)
      else return false
      return true
    }
    if (mod || e.altKey || typing) return false
    // With text selected, Shift and an arrow select more of it.
    if (e.shiftKey && e.key.startsWith('Arrow') && !document.getSelection()?.isCollapsed) return false
    if (e.key === 'ArrowDown') b.scrollBy({ top: 56 })
    else if (e.key === 'ArrowUp') b.scrollBy({ top: -56 })
    else if (e.key === 'ArrowRight') scrollTo(page + 1)
    else if (e.key === 'ArrowLeft') scrollTo(page - 1)
    else if (e.key === 'PageDown' || (e.key === ' ' && !e.shiftKey)) b.scrollBy({ top: b.clientHeight * 0.9 })
    else if (e.key === 'PageUp' || e.key === ' ') b.scrollBy({ top: -b.clientHeight * 0.9 })
    else if (e.key === 'Home') b.scrollTop = 0
    else if (e.key === 'End') b.scrollTop = b.scrollHeight
    else if (e.key === 'Escape' && finding) closeFind()
    else return false
    return true
  })

  const state: FindState = !query.trim() ? NO_FIND : { current: hits.length ? at + 1 : 0, total: hits.length, status: hits.length ? 'found' : 'none' }

  const units = `${unit[0].toUpperCase()}${unit.slice(1)}s`
  const showNotes = !!marks && (tab === 'notes' || count === 1)

  return (
    <div className={compact ? 'viewer viewer-compact' : 'viewer'} ref={root} data-testid="text-viewer">
      <div className="viewer-bar" role="toolbar" aria-label="Document controls">
        {!compact && (count > 1 || marks) ? (
          <BarButton
            icon="side"
            label={`${side ? 'Hide' : 'Show'} ${marks ? (count > 1 ? `${unit}s and notes` : 'notes') : `${unit}s`}`}
            pressed={side}
            onClick={() => {
              saveViewerPrefs({ side: !side })
              setSide(!side)
            }}
          />
        ) : null}
        {count > 1 ? <PageControl page={page} count={count} unit={unit} onPage={scrollTo} onPrev={() => scrollTo(page - 1)} onNext={() => scrollTo(page + 1)} /> : null}
        <span className="viewer-gap" />
        {marks && !compact ? <QuizPageButton marks={marks} page={page} /> : null}
        <div className="viewer-group">
          <BarButton icon="minus" label="Smaller text" hint={shortcut('−')} onClick={() => resize(size - 0.1)} disabled={size <= 0.7} />
          <span className="viewer-size num">{Math.round(size * 100)}%</span>
          <BarButton icon="plus" label="Larger text" hint={shortcut('+')} onClick={() => resize(size + 0.1)} disabled={size >= 2.5} />
        </div>
        <BarButton icon="find" label="Find" hint={shortcut('F')} pressed={finding} onClick={() => (finding ? closeFind() : openFind())} testId="viewer-find-toggle" />
      </div>
      {finding ? (
        <FindBar
          inputRef={findInput}
          query={query}
          onQuery={(q) => {
            setQuery(q)
            search(q)
          }}
          state={state}
          onStep={step}
          onClose={closeFind}
        />
      ) : null}
      <div className="viewer-body">
        {side && !compact && (count > 1 || marks) ? (
          <aside className={showNotes ? 'viewer-side is-notes' : 'viewer-side'} aria-label={marks ? 'Pages and notes' : units} data-testid="viewer-side">
            {marks && count > 1 ? (
              <div className="viewer-side-tabs">
                <Segmented
                  label="Side panel"
                  value={tab}
                  onChange={setTab}
                  options={[
                    { value: 'pages', label: units },
                    { value: 'notes', label: 'Notes' }
                  ]}
                />
              </div>
            ) : null}
            {marks && showNotes ? <NotesList marks={marks} page={page} onShow={showMark} /> : null}
            <ul className="viewer-list" ref={list} hidden={showNotes}>
              {pages.map((p, i) => (
                <li key={i}>
                  <button type="button" className={i + 1 === page ? 'list-page is-current' : 'list-page'} aria-current={i + 1 === page ? 'page' : undefined} onClick={() => scrollTo(i + 1)}>
                    <span className="list-label">{p.label}</span>
                    <span className="list-start">{p.text.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').slice(0, 90) || 'No text'}</span>
                  </button>
                </li>
              ))}
            </ul>
          </aside>
        ) : null}
        <div className="viewer-stage">
          <div className="viewer-scroll text-scroll" ref={box} tabIndex={0} role="region" aria-label="Document" data-testid="viewer-scroll">
            <div className="text-pages" style={{ fontSize: `${15 * size}px` }}>
              {pages.map((p, i) => (
                <section key={i} className="text-page" aria-label={p.label}>
                  {count > 1 ? <h2 className="text-label">{p.label}</h2> : null}
                  {p.text ? <div className="text-body">{p.text}</div> : <p className="text-none">No text on this {unit}. It may be a picture.</p>}
                </section>
              ))}
            </div>
          </div>
          {marks && materialId !== null ? <MarkTools marks={marks} materialId={materialId} box={box} surface={surface} /> : null}
        </div>
      </div>
    </div>
  )
}
