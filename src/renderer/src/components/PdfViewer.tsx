import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { EventBus, PDFFindController, PDFViewer as PdfJsViewer, PDFLinkService } from 'pdfjs-dist/web/pdf_viewer.mjs'
import type { DocMark } from '../../../shared/types'
import { api } from '../api'
import { loadPdfjs, pdfOptions, type PDFDocumentLoadingTask, type PDFDocumentProxy } from '../lib/pdfjs'
import { PdfMarks } from '../lib/pdfMarks'
import { placeIn, rememberPlace, saveViewerPrefs, viewerPrefs } from '../lib/viewerMemory'
import { MarkTools, NotesList, QuizPageButton, type MarksState, type Surface } from './DocMarks'
import { PdfSide, type OutlineItem } from './PdfSide'
import { Loading, useToast } from './ui'
import { BarButton, FindBar, NO_FIND, PageControl, shortcut, useViewerKeys, ViewerIcon, type FindState } from './ViewerBar'

/**
 * A PDF reader. It is built on PDF.js's own viewer component (pdfjs-dist/web/pdf_viewer.mjs)
 * rather than the bare drawing API: that component already draws only the pages near the view,
 * redraws just the visible part at high zoom so text stays sharp, keeps selection and search
 * highlights lined up with the page, and follows links inside the document. Tally adds the
 * controls, the side panel, presenting and remembering your place.
 */

/** Where to go: a page (1-based), some text to highlight, or both. A new `n` means "go now". */
export interface Jump {
  page: number | null
  find: string | null
  n: number
}

export type PdfProblem = 'damaged' | 'locked'

interface Engine {
  pdf: PDFDocumentProxy
  viewer: PdfJsViewer
  bus: EventBus
  links: PDFLinkService
  finder: PDFFindController
  marks: PdfMarks
}

const PRESENT = { off: 1, changing: 2, on: 3 }
const SCROLL = { vertical: 0, page: 3 }
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]
const MIN_ZOOM = 0.25
const MAX_ZOOM = 8

/** Where the selection starts and ends, to tell later whether it has changed. */
const ends = (): (Node | number | null)[] => {
  const s = document.getSelection()
  return s && !s.isCollapsed ? [s.anchorNode, s.anchorOffset, s.focusNode, s.focusOffset] : [null]
}

const squash = (s: string): string => s.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()

/** The part of the quote that is on the page: all of it, or its first words. */
async function quoteOnPage(pdf: PDFDocumentProxy, page: number, quote: string): Promise<string | null> {
  const content = await (await pdf.getPage(page)).getTextContent()
  const text = squash(content.items.map((i) => ('str' in i ? i.str + (i.hasEOL ? '\n' : '') : '')).join(''))
  const words = quote.trim().split(/\s+/)
  for (const n of [words.length, 5, 4, 3]) {
    if (n > words.length) continue
    const part = words.slice(0, n).join(' ')
    if (part && text.includes(squash(part))) return part
  }
  return null
}

export function PdfViewer({
  data,
  docKey,
  jump,
  compact,
  presentable = true,
  materialId = null,
  marks = null,
  onPage,
  onProblem
}: {
  data: Uint8Array
  /** Names the document when remembering its place. */
  docKey: string
  jump: Jump
  compact: boolean
  presentable?: boolean
  /** The material this is, with its highlights. Null for study packs, which have none. */
  materialId?: number | null
  marks?: MarksState | null
  onPage?: (page: number) => void
  onProblem: (problem: PdfProblem) => void
}) {
  const toast = useToast()
  const root = useRef<HTMLDivElement>(null)
  const container = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const findInput = useRef<HTMLInputElement>(null)
  const engine = useRef<Engine | null>(null)

  const [ready, setReady] = useState<PDFDocumentProxy | null>(null)
  const [password, setPassword] = useState<{ wrong: boolean; submit: (p: string) => void } | null>(null)
  const [page, setPage] = useState(1)
  const [zoom, setZoom] = useState<{ scale: number; preset: string | null }>({ scale: 1, preset: 'auto' })
  const [rotation, setRotation] = useState(0)
  const [outline, setOutline] = useState<OutlineItem[] | null>(null)
  const [side, setSide] = useState(() => viewerPrefs().side)
  const [dark, setDark] = useState(() => viewerPrefs().darkPages)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [found, setFound] = useState<FindState>(NO_FIND)
  const [presenting, setPresenting] = useState(false)
  const [address, setAddress] = useState<string | null>(null)
  /** The page a link was followed from, to go back to. */
  const [cameFrom, setCameFrom] = useState<number | null>(null)

  const latest = useRef({ onPage, onProblem, jump, compact, docKey })
  useEffect(() => {
    latest.current = { onPage, onProblem, jump, compact, docKey }
  })
  /** The ends of the selection made by "select all", while it stands. */
  const everything = useRef<(Node | number | null)[] | null>(null)
  /** The last jump acted on. */
  const went = useRef(jump.n)
  /** Set while a jump should be repeated once every page's size is known; reading on clears it. */
  const settling = useRef<Jump | null>(null)

  const clearHighlight = useCallback((): void => {
    engine.current?.bus.dispatch('findbarclose', { source: window })
  }, [])

  const goTo = useCallback(
    async (j: Jump, fallback: number | null): Promise<void> => {
      const e = engine.current
      if (!e) return
      const target = j.page ?? fallback
      if (target !== null) e.viewer.currentPageNumber = Math.min(e.viewer.pagesCount, Math.max(1, target))
      if (!j.find) {
        clearHighlight()
        return
      }
      // Look on the page itself first: searching alone would run on to a different page.
      const text = j.page === null ? j.find : await quoteOnPage(e.pdf, e.viewer.currentPageNumber, j.find).catch(() => null)
      if (engine.current !== e || latest.current.jump.n !== j.n) return
      if (!text) {
        clearHighlight()
        return
      }
      e.bus.dispatch('find', { source: window, type: 'quote', query: text, caseSensitive: false, entireWord: false, highlightAll: false, findPrevious: false, matchDiacritics: false })
    },
    [clearHighlight]
  )

  // ----- Open the document, and take everything down again -----
  useEffect(() => {
    const box = container.current
    const pagesBox = inner.current
    if (!box || !pagesBox) return
    const ac = new AbortController()
    let task: PDFDocumentLoadingTask | null = null
    let viewer: PdfJsViewer | null = null
    const { signal } = ac

    void (async () => {
      const { lib, viewer: parts } = await loadPdfjs()
      if (signal.aborted) return

      class TallyLinks extends parts.PDFLinkService {
        /** Links to websites show their address. They never open anything. */
        override addLinkAttributes(link: HTMLAnchorElement, url: string): void {
          const show = (ev: Event): void => {
            ev.preventDefault()
            setAddress(url)
          }
          link.removeAttribute('href')
          link.setAttribute('role', 'link')
          link.tabIndex = 0
          link.title = url
          link.onclick = show
          link.onkeydown = (ev) => {
            if (ev.key === 'Enter') show(ev)
          }
        }
        override async goToDestination(dest: string | unknown[]): Promise<void> {
          const from = this.page
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await super.goToDestination(dest as any)
          setAddress(null)
          if (this.page !== from) setCameFrom(from)
        }
      }

      const bus = new parts.EventBus()
      const links = new TallyLinks({ eventBus: bus, ignoreDestinationZoom: true })
      const finder = new parts.PDFFindController({ eventBus: bus, linkService: links })
      viewer = new parts.PDFViewer({
        container: box,
        viewer: pagesBox,
        eventBus: bus,
        linkService: links,
        findController: finder,
        annotationMode: lib.AnnotationMode.ENABLE,
        annotationEditorMode: lib.AnnotationEditorType.DISABLE,
        abortSignal: signal
      } as ConstructorParameters<typeof parts.PDFViewer>[0])
      links.setViewer(viewer)

      task = lib.getDocument(pdfOptions(data))
      task.onPassword = (submit: (p: string) => void, reason: number) => {
        if (!signal.aborted) setPassword({ wrong: reason === lib.PasswordResponses.INCORRECT_PASSWORD, submit })
      }
      const pdf = await task.promise
      if (signal.aborted) return
      setPassword(null)
      const v = viewer
      const drawn = new PdfMarks(v, pagesBox)
      engine.current = { pdf, viewer: v, bus, links, finder, marks: drawn }
      for (const event of ['pagerendered', 'textlayerrendered']) bus.on(event, (ev: { pageNumber: number }) => drawn.draw(ev.pageNumber))
      for (const event of ['scalechanging', 'rotationchanging']) bus.on(event, () => drawn.drawAll())

      const place = latest.current.compact ? null : placeIn(latest.current.docKey)
      let save = 0
      signal.addEventListener('abort', () => window.clearTimeout(save))

      bus.on('pagesinit', () => {
        v.currentScaleValue = place?.zoom ?? (latest.current.compact ? 'page-width' : 'auto')
        const j = latest.current.jump
        went.current = j.n
        settling.current = { ...j, page: j.page ?? place?.page ?? null }
        setReady(pdf)
        void goTo(j, place?.page ?? null)
      })
      bus.on('pagechanging', (ev: { pageNumber: number }) => {
        setPage(ev.pageNumber)
        latest.current.onPage?.(ev.pageNumber)
      })
      bus.on('scalechanging', (ev: { scale: number; presetValue?: string }) => setZoom({ scale: ev.scale, preset: ev.presetValue ?? null }))
      bus.on('updateviewarea', () => {
        if (latest.current.compact || v.presentationModeState !== PRESENT.off) return
        window.clearTimeout(save)
        save = window.setTimeout(() => rememberPlace(latest.current.docKey, { page: v.currentPageNumber, zoom: v.currentScaleValue || 'auto' }), 300)
      })
      bus.on('updatefindmatchescount', (ev: { matchesCount: { current: number; total: number } }) => {
        setFound((f) => ({ status: ev.matchesCount.total ? 'found' : f.status, ...ev.matchesCount }))
      })
      bus.on('updatefindcontrolstate', (ev: { state: number; matchesCount: { current: number; total: number } }) => {
        setFound({ ...ev.matchesCount, status: ev.state === 1 ? 'none' : ev.state === 3 ? 'searching' : 'found' })
      })

      v.presentationModeState = PRESENT.off
      // Pages asked for just before the document is closed never arrive: nobody is waiting for them,
      // and PDF.js would report each one as a failure.
      const getPage = pdf.getPage.bind(pdf)
      pdf.getPage = (n) =>
        new Promise((resolve, reject) => {
          getPage(n).then(
            (p) => signal.aborted || resolve(p),
            (e: unknown) => signal.aborted || reject(e)
          )
        })
      links.setDocument(pdf, null)
      v.setDocument(pdf)
      // Until every page is loaded the others are taken to be the size of the first, so with mixed
      // sizes the first jump can land a little off.
      v.pagesPromise
        ?.then(() => {
          if (!signal.aborted && settling.current && !v.hasEqualPageSizes) void goTo(settling.current, null)
          settling.current = null
        })
        .catch(() => undefined)
      void pdf
        .getOutline()
        .then((o) => {
          if (!signal.aborted && o?.length) setOutline(o as OutlineItem[])
        })
        .catch(() => undefined)
    })().catch((e: unknown) => {
      if (signal.aborted) return
      console.error('PDF could not be shown', e)
      latest.current.onProblem((e as { name?: string })?.name === 'PasswordException' ? 'locked' : 'damaged')
    })

    return () => {
      ac.abort()
      engine.current = null
      // Stops any drawing still going on, then frees the workers and the document's memory.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ;(viewer as any)?.setDocument(null)
      void task?.destroy().catch(() => undefined)
    }
  }, [data, goTo])

  // ----- Follow a new page or highlight without loading again -----
  const jumpN = jump.n
  useEffect(() => {
    // Opening the document has already dealt with the jump it was opened with.
    if (!ready || went.current === jumpN) return
    went.current = jumpN
    void goTo(latest.current.jump, null)
  }, [jumpN, ready, goTo])

  // ----- Highlights -----
  const list = marks?.list
  useEffect(() => {
    if (ready && list) engine.current?.marks.set(list)
  }, [ready, list])
  const surface = useMemo<Surface>(
    () => ({
      pages: () => engine.current?.marks.pages() ?? [],
      boxes: (m) => engine.current?.marks.boxes(m) ?? [],
      at: (x, y) => engine.current?.marks.at(x, y) ?? [],
      nearest: (x, y) => engine.current?.marks.nearest(x, y) ?? null
    }),
    []
  )
  const flash = useRef(0)
  useEffect(() => () => window.clearTimeout(flash.current), [])
  const showMark = (m: DocMark): void => {
    const e = engine.current
    const box = container.current
    if (!e || !box) return
    settling.current = null
    if (e.viewer.currentPageNumber !== m.page) e.viewer.currentPageNumber = Math.min(e.viewer.pagesCount, m.page)
    const scroll = (): void => {
      const boxes = e.marks.boxes(m)
      if (boxes.length === 0) return
      const view = box.getBoundingClientRect()
      box.scrollTop += boxes[0].top - view.top - view.height / 3
      const left = Math.min(...boxes.map((b) => b.left))
      if (left < view.left || left > view.right - 60) box.scrollLeft += left - view.left - 40
    }
    // One made on plain text is looked for once the page has been drawn.
    e.marks.onFound = (found) => {
      if (found.id === m.id) scroll()
    }
    scroll()
    e.marks.flash(m)
    window.clearTimeout(flash.current)
    flash.current = window.setTimeout(() => {
      e.marks.onFound = () => undefined
      if (engine.current === e) e.marks.flash(null)
    }, 2400)
  }

  // ----- Keep "fit width" and the like true as the space changes; stay sharp across displays -----
  useEffect(() => {
    const box = container.current
    if (!ready || !box) return
    let timer = 0
    const ro = new ResizeObserver(() => {
      window.clearTimeout(timer)
      timer = window.setTimeout(() => {
        const v = engine.current?.viewer
        if (!v) return
        if (v.currentScaleValue && Number.isNaN(Number(v.currentScaleValue))) v.currentScaleValue = v.currentScaleValue
        v.update()
      }, 60)
    })
    ro.observe(box)
    let media: MediaQueryList
    const onDensity = (): void => {
      engine.current?.viewer.refresh()
      watch()
    }
    const watch = (): void => {
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
      media.addEventListener('change', onDensity, { once: true })
    }
    watch()
    return () => {
      window.clearTimeout(timer)
      ro.disconnect()
      media.removeEventListener('change', onDensity)
    }
  }, [ready])

  // ----- Zoom -----
  const zoomTo = (value: string | number): void => {
    const v = engine.current?.viewer
    if (v) v.currentScaleValue = String(value)
  }
  const zoomBy = (steps: number): void => {
    const v = engine.current?.viewer
    if (!v || (steps > 0 ? v.currentScale >= MAX_ZOOM : v.currentScale <= MIN_ZOOM)) return
    v.updateScale({ steps, drawingDelay: 200 } as Parameters<PdfJsViewer['updateScale']>[0])
  }

  // Ctrl+wheel, and a trackpad pinch (which arrives as the same thing), zoom around the pointer.
  // Several can arrive in one frame, so they are added up.
  useEffect(() => {
    const box = container.current
    if (!box) return
    let factor = 1
    let frame = 0
    let at: [number, number] = [0, 0]
    let turned = 0
    const on = (e: WheelEvent): void => {
      const v = engine.current?.viewer
      if (!v) return
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        if (v.presentationModeState === PRESENT.on) return
        const delta = e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? e.deltaY : e.deltaY * 33
        // A pinch sends many small steps, a wheel a few large ones.
        factor *= Math.exp(-Math.max(-60, Math.min(60, delta)) / (Math.abs(delta) < 40 ? 100 : 350))
        const r = box.getBoundingClientRect()
        // PDF.js measures from the box's offset parent, not from the window.
        at = [e.clientX - r.left + box.offsetLeft, e.clientY - r.top + box.offsetTop]
        frame ||= requestAnimationFrame(() => {
          frame = 0
          const from = v.currentScale
          const to = Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, from * factor)) * 100) / 100
          if (to === Math.round(from * 100) / 100) {
            // Too small a step to show yet; keep adding, but not past the ends.
            if ((to <= MIN_ZOOM && factor < 1) || (to >= MAX_ZOOM && factor > 1)) factor = 1
            return
          }
          factor = 1
          v.updateScale({ scaleFactor: to / from, drawingDelay: 250, origin: at } as Parameters<PdfJsViewer['updateScale']>[0])
        })
      } else if (v.presentationModeState === PRESENT.on) {
        e.preventDefault()
        // One page per flick, however far the wheel turns.
        const now = performance.now()
        if (now - turned < 250 || Math.abs(e.deltaY) < 4) return
        turned = now
        if (e.deltaY > 0) v.nextPage()
        else v.previousPage()
      }
    }
    const settle = (): void => {
      settling.current = null
    }
    box.addEventListener('wheel', on, { passive: false })
    box.addEventListener('wheel', settle, { passive: true })
    box.addEventListener('pointerdown', settle)
    return () => {
      cancelAnimationFrame(frame)
      box.removeEventListener('wheel', on)
      box.removeEventListener('wheel', settle)
      box.removeEventListener('pointerdown', settle)
    }
  }, [])

  // ----- Find -----
  const search = (q: string, step: 'new' | 'next' | 'previous'): void => {
    if (step === 'new') setFound(q.trim() ? { ...NO_FIND, status: 'searching' } : NO_FIND)
    engine.current?.bus.dispatch('find', {
      source: window,
      type: step === 'new' ? '' : 'again',
      query: q.trim(),
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: step === 'previous',
      matchDiacritics: false
    })
  }
  const openFind = (): void => {
    const picked = String(document.getSelection() ?? '').trim()
    const q = picked && picked.length < 80 && !picked.includes('\n') ? picked : query
    setQuery(q)
    setFinding(true)
    if (q) search(q, 'new')
    findInput.current?.focus()
    findInput.current?.select()
  }
  const closeFind = (): void => {
    setFinding(false)
    setFound(NO_FIND)
    clearHighlight()
    container.current?.focus({ preventScroll: true })
  }

  // ----- Presenting: the whole window, one page at a time -----
  const before = useRef<{ zoom: string } | null>(null)
  useEffect(() => {
    const v = engine.current?.viewer
    if (!v) return
    if (presenting) {
      const at = v.currentPageNumber
      before.current = { zoom: v.currentScaleValue }
      v.presentationModeState = PRESENT.on
      v.scrollMode = SCROLL.page
      v.currentPageNumber = at
      v.currentScaleValue = 'page-fit'
      container.current?.focus({ preventScroll: true })
    } else if (before.current) {
      const at = v.currentPageNumber
      v.presentationModeState = PRESENT.changing
      v.scrollMode = SCROLL.vertical
      v.currentScaleValue = before.current.zoom || 'auto'
      v.currentPageNumber = at
      v.presentationModeState = PRESENT.off
      before.current = null
    }
  }, [presenting])
  const present = (on: boolean): void => {
    if (on) {
      setFinding(false)
      setAddress(null)
      clearHighlight()
    }
    setPresenting(on)
  }

  // ----- Keys -----
  const turn = (by: 1 | -1): void => {
    const v = engine.current?.viewer
    if (by > 0) v?.nextPage()
    else v?.previousPage()
  }
  const toPage = (n: number): void => {
    const v = engine.current?.viewer
    if (v) v.currentPageNumber = Math.min(v.pagesCount, Math.max(1, n))
  }
  useViewerKeys(root, compact, (e, typing) => {
    const box = container.current
    if (!ready || !box) return false
    const mod = e.ctrlKey || e.metaKey
    const key = e.key
    if (mod && !e.altKey) {
      if (key.toLowerCase() === 'f' && !e.shiftKey) {
        if (presenting) return true
        openFind()
        return true
      }
      if (typing || presenting) return false
      if (key === '=' || key === '+') zoomBy(1)
      else if (key === '-' || key === '_') zoomBy(-1)
      else if (key === '0') zoomTo(compact ? 'page-width' : 'auto')
      else if (key.toLowerCase() === 'a') {
        document.getSelection()?.selectAllChildren(box)
        everything.current = ends()
      }
      else return false
      return true
    }
    if (mod || e.altKey || typing) return false
    // With text selected, Shift and an arrow select more of it.
    if (e.shiftKey && key.startsWith('Arrow') && ends()[0] !== null) return false
    settling.current = null
    if (presenting) {
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'].includes(key) && !e.shiftKey) turn(1)
      else if (['ArrowLeft', 'ArrowUp', 'PageUp', 'Backspace', ' '].includes(key)) turn(-1)
      else if (key === 'Home') toPage(1)
      else if (key === 'End') toPage(ready.numPages)
      else if (key === 'Escape') present(false)
      else return false
      return true
    }
    // Sideways only when this page is wider than the view; otherwise the arrows turn the page.
    const wide = ((engine.current?.viewer.getPageView(page - 1) as { width?: number } | undefined)?.width ?? 0) > box.clientWidth + 1
    switch (key) {
      case 'ArrowDown':
        box.scrollBy({ top: 56 })
        return true
      case 'ArrowUp':
        box.scrollBy({ top: -56 })
        return true
      case 'ArrowRight':
        if (wide) box.scrollBy({ left: 56 })
        else turn(1)
        return true
      case 'ArrowLeft':
        if (wide) box.scrollBy({ left: -56 })
        else turn(-1)
        return true
      case 'PageDown':
      case 'PageUp':
      case ' ':
        box.scrollBy({ top: (key === 'PageUp' || (key === ' ' && e.shiftKey) ? -1 : 1) * box.clientHeight * 0.9 })
        return true
      case 'Home':
        toPage(1)
        return true
      case 'End':
        toPage(ready.numPages)
        return true
      case 'Escape':
        if (address) setAddress(null)
        else if (finding) closeFind()
        else return false
        return true
      default:
        return false
    }
  })

  // Selecting everything takes in pages that are not drawn, whose text the page doesn't hold.
  useEffect(() => {
    const on = (e: ClipboardEvent): void => {
      const v = engine.current?.viewer
      const now = ends()
      if (!v || !everything.current || now.some((x, i) => x !== everything.current?.[i])) return
      e.preventDefault()
      e.stopImmediatePropagation()
      void v
        .getAllText()
        .then(async (text) => {
          if (!text) return
          if (text.length > 100_000) return toast('This document is too long to copy in one go. Select the part you need.', 'bad')
          await api('help:copy', { text })
          toast('Copied the whole document’s text.', 'good')
        })
        .catch(() => toast('Tally could not read this document’s text.', 'bad'))
    }
    document.addEventListener('copy', on, true)
    return () => document.removeEventListener('copy', on, true)
  }, [toast])

  const percent = `${Math.round(zoom.scale * 100)}%`
  const choice = zoom.preset === 'page-width' || zoom.preset === 'page-fit' ? zoom.preset : 'now'
  const count = ready?.numPages ?? 0
  const cls = ['viewer', compact ? 'viewer-compact' : '', dark ? 'viewer-dark-pages' : '', presenting ? 'viewer-presenting' : ''].filter(Boolean).join(' ')

  return (
    <div className={cls} ref={root} data-testid="pdf-viewer" data-ready={ready ? 'true' : undefined}>
      {presenting ? (
        <div className="present-bar">
          <span className="num" aria-live="polite">
            {page} of {count}
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => present(false)}>
            Stop presenting <kbd>Esc</kbd>
          </button>
        </div>
      ) : (
        // In place from the start, though empty, so the pages don't move when it fills.
        <div className="viewer-bar" role="toolbar" aria-label="Document controls" data-waiting={ready ? undefined : 'true'}>
          {!compact ? (
            <BarButton
              icon="side"
              label={marks ? (side ? 'Hide pages and notes' : 'Show pages and notes') : side ? 'Hide pages' : 'Show pages'}
              pressed={side}
              onClick={() => {
                saveViewerPrefs({ side: !side })
                setSide(!side)
              }}
              testId="viewer-side-toggle"
            />
          ) : null}
          <PageControl page={page} count={count} onPage={toPage} onPrev={() => turn(-1)} onNext={() => turn(1)} />
          {cameFrom !== null && cameFrom !== page ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm viewer-came"
              onClick={() => {
                toPage(cameFrom)
                setCameFrom(null)
              }}
            >
              <ViewerIcon name="back" size={14} /> Back to {cameFrom}
            </button>
          ) : null}
          <span className="viewer-gap" />
          {marks && !compact ? <QuizPageButton marks={marks} page={page} /> : null}
          <div className="viewer-group">
            <BarButton icon="minus" label="Zoom out" hint={shortcut('−')} onClick={() => zoomBy(-1)} disabled={zoom.scale <= MIN_ZOOM} testId="viewer-zoom-out" />
            <select
              className="viewer-zoom num"
              aria-label="Zoom"
              value={choice}
              onChange={(e) => {
                if (e.target.value !== 'now') zoomTo(e.target.value)
                container.current?.focus({ preventScroll: true })
              }}
              data-testid="viewer-zoom"
            >
              <option value="now" hidden>
                {percent}
              </option>
              <option value="page-width">Fit width</option>
              <option value="page-fit">Fit page</option>
              {ZOOM_STEPS.map((z) => (
                <option key={z} value={z}>
                  {z * 100}%
                </option>
              ))}
            </select>
            <BarButton icon="plus" label="Zoom in" hint={shortcut('+')} onClick={() => zoomBy(1)} disabled={zoom.scale >= MAX_ZOOM} testId="viewer-zoom-in" />
          </div>
          {!compact ? (
            <div className="viewer-group">
              <BarButton icon="fitWidth" label="Fit width" pressed={zoom.preset === 'page-width'} onClick={() => zoomTo('page-width')} />
              <BarButton icon="fitPage" label="Fit page" pressed={zoom.preset === 'page-fit'} onClick={() => zoomTo('page-fit')} />
            </div>
          ) : null}
          <div className="viewer-group">
            <BarButton icon="find" label="Find" hint={shortcut('F')} pressed={finding} onClick={() => (finding ? closeFind() : openFind())} testId="viewer-find-toggle" />
            {!compact ? (
              <>
                <BarButton
                  icon="rotate"
                  label="Rotate"
                  onClick={() => {
                    const v = engine.current?.viewer
                    if (!v) return
                    v.pagesRotation = (rotation + 90) % 360
                    setRotation((rotation + 90) % 360)
                  }}
                />
                <BarButton
                  icon="moon"
                  label="Dark pages"
                  pressed={dark}
                  onClick={() => {
                    saveViewerPrefs({ darkPages: !dark })
                    setDark(!dark)
                  }}
                  testId="viewer-dark"
                />
                {presentable ? <BarButton icon="present" label="Present" onClick={() => present(true)} testId="viewer-present" /> : null}
              </>
            ) : null}
          </div>
        </div>
      )}
      {finding && !presenting ? (
        <FindBar
          inputRef={findInput}
          query={query}
          onQuery={(q) => {
            setQuery(q)
            search(q, 'new')
          }}
          state={found}
          onStep={(back) => query.trim() && search(query, back ? 'previous' : 'next')}
          onClose={closeFind}
        />
      ) : null}
      {address && !presenting ? (
        <div className="viewer-address" role="status" data-testid="viewer-address">
          <span>
            This link goes to <strong>{address}</strong>. Tally doesn’t open websites.
          </span>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() =>
              void api('help:copy', { text: address.slice(0, 4000) })
                .then(() => toast('Address copied.', 'good'))
                .then(() => setAddress(null))
            }
          >
            Copy address
          </button>
          <BarButton icon="close" label="Dismiss" onClick={() => setAddress(null)} />
        </div>
      ) : null}
      <div className="viewer-body">
        {ready && side && !compact && !presenting ? (
          <PdfSide
            pdf={ready}
            page={page}
            rotation={rotation}
            outline={outline}
            onPage={toPage}
            onOutline={(dest) => {
              if (dest) void engine.current?.links.goToDestination(dest as never)
            }}
            notes={marks ? <NotesList marks={marks} page={page} onShow={showMark} /> : null}
          />
        ) : side && !compact && !presenting ? (
          <div className="viewer-side" />
        ) : null}
        <div className="viewer-stage">
          {/* PDF.js needs a positioned box holding a single element, and fills that in itself. */}
          <div
            className="viewer-scroll"
            ref={container}
            tabIndex={0}
            role="region"
            aria-label="Document"
            onClick={(e) => {
              if (!presenting || (e.target as Element).closest('a, [role="link"]')) return
              turn(1)
            }}
            data-testid="viewer-scroll"
          >
            <div className="pdfViewer" ref={inner} />
          </div>
          {ready && marks && materialId !== null ? <MarkTools marks={marks} materialId={materialId} box={container} surface={surface} off={presenting} /> : null}
          {!ready && !password ? <Loading label="Opening the document" /> : null}
          {password ? <PasswordForm wrong={password.wrong} onSubmit={password.submit} onSkip={() => onProblem('locked')} /> : null}
        </div>
      </div>
    </div>
  )
}

function PasswordForm({ wrong, onSubmit, onSkip }: { wrong: boolean; onSubmit: (p: string) => void; onSkip: () => void }) {
  const [value, setValue] = useState('')
  return (
    <form
      className="viewer-password"
      onSubmit={(e) => {
        e.preventDefault()
        if (value) onSubmit(value)
        setValue('')
      }}
      data-testid="viewer-password"
    >
      <h2>This PDF is locked</h2>
      <p>{wrong ? 'That password didn’t work. Check it and try again.' : 'Type the password it was protected with. Tally doesn’t save it.'}</p>
      <input className="input" type="password" autoFocus aria-label="Password" aria-invalid={wrong} value={value} onChange={(e) => setValue(e.target.value)} />
      <div className="row-actions">
        <button type="submit" className="btn btn-primary btn-sm" disabled={!value}>
          Open
        </button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onSkip}>
          Read the text instead
        </button>
      </div>
    </form>
  )
}
