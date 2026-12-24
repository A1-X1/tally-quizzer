import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ReviewQuestion, SourceLocation } from '../../../shared/types'
import { api } from '../api'
import { saveViewerPrefs, viewerPrefs } from '../lib/viewerMemory'
import { DocumentViewer } from '../pages/Viewer'
import { Icon } from './Icon'

// The panel beside the results is one panel, whichever question opened it.
interface Open {
  key: string
  source: SourceLocation
  from: HTMLElement
}
let open: Open | null = null
const listeners = new Set<() => void>()
function setOpen(next: Open | null): void {
  open = next
  for (const l of listeners) l()
}
const useOpen = (): Open | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => open
  )

/** What Tally has already worked out, so changing the filter doesn't ask again. Emptied with the panel. */
const known = new Map<string, Promise<SourceLocation | null>>()

const place = (s: SourceLocation): string => (s.page === null ? s.label : `${s.label}, ${s.unit ?? 'page'} ${s.page}`)

/** "Open the source": shows where a question comes from beside the results. */
export function SourceLink({ attemptId, question }: { attemptId: number; question: ReviewQuestion }) {
  const key = `${attemptId}-${question.id}`
  const spot = useRef<HTMLDivElement>(null)
  const [source, setSource] = useState<SourceLocation | null>(null)
  const current = useOpen()

  // A review can have a hundred questions. Look each one up as it comes near the view.
  useEffect(() => {
    const el = spot.current
    if (!el) return
    let live = true
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return
        io.disconnect()
        let answer = known.get(key)
        if (!answer) {
          answer = api('viewer:source', { attemptId, questionId: question.id }).catch(() => null)
          known.set(key, answer)
        }
        void answer.then((s) => {
          if (live) setSource(s)
        })
      },
      { root: document.getElementById('main'), rootMargin: '500px 0px' }
    )
    io.observe(el)
    return () => {
      live = false
      io.disconnect()
    }
  }, [attemptId, question.id, key])

  const isOpen = current?.key === key
  return (
    <div className={source ? 'source-link' : 'source-spot'} ref={spot} data-testid={source ? 'source-link' : undefined}>
      {source ? (
        <>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-expanded={isOpen}
            onClick={(e) => setOpen(isOpen ? null : { key, source, from: e.currentTarget })}
            data-testid="open-source"
          >
            <Icon name="file" size={14} /> {isOpen ? 'Close the source' : 'Open the source'}
          </button>
          <span className="small muted">
            {source.how === 'matched' ? 'Closest page: ' : ''}
            {place(source)}
          </span>
        </>
      ) : null}
    </div>
  )
}

const MIN_PANEL = 340
/** What the results need to stay readable beside it. */
const MIN_RESULTS = 420

/** The document beside the results, at the page the question comes from. */
export function SourcePanel() {
  const current = useOpen()
  const [width, setWidth] = useState(() => viewerPrefs().panelWidth)
  const [room, setRoom] = useState(() => window.innerWidth)
  const panel = useRef<HTMLElement>(null)
  const isOpen = current !== null

  useEffect(() => {
    const on = (): void => setRoom(window.innerWidth)
    window.addEventListener('resize', on)
    return () => {
      window.removeEventListener('resize', on)
      // Leaving the results closes the panel.
      setOpen(null)
      known.clear()
    }
  }, [])

  const max = Math.max(MIN_PANEL, room - MIN_RESULTS - (room > 1240 ? 240 : 0))
  const shown = Math.round(Math.min(max, Math.max(MIN_PANEL, width)))

  // Opening makes the results narrower and so longer. Keep the question where it was on screen.
  const from = current?.from ?? null
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null)
  if (from && anchor.current?.el !== from) anchor.current = { el: from, top: from.getBoundingClientRect().top }
  useLayoutEffect(() => {
    const html = document.documentElement
    if (!isOpen) return
    html.dataset.sourcePanel = 'open'
    const main = document.getElementById('main')
    return () => {
      const el = anchor.current?.el
      const top = el?.getBoundingClientRect().top
      delete html.dataset.sourcePanel
      html.style.removeProperty('--source-w')
      if (main && el?.isConnected && top !== undefined) main.scrollTop += el.getBoundingClientRect().top - top
      anchor.current = null
    }
  }, [isOpen])
  useLayoutEffect(() => {
    if (!isOpen) return
    document.documentElement.style.setProperty('--source-w', `${shown}px`)
    const main = document.getElementById('main')
    const a = anchor.current
    if (main && a?.el.isConnected) main.scrollTop += a.el.getBoundingClientRect().top - a.top
  }, [isOpen, shown, from])

  const close = (): void => {
    const el = open?.from
    setOpen(null)
    // After the button has its old label back.
    requestAnimationFrame(() => el?.isConnected && el.focus({ preventScroll: true }))
  }
  useEffect(() => {
    if (!isOpen) return
    panel.current?.focus({ preventScroll: true })
    const on = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('dialog[open]')) return
      e.preventDefault()
      close()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [isOpen, from])

  if (!current) return null
  const resize = (w: number): void => {
    // Dragging moves what is on screen, so from here keep the question where it is now.
    if (anchor.current) anchor.current.top = anchor.current.el.getBoundingClientRect().top
    setWidth(Math.min(max, Math.max(MIN_PANEL, w)))
  }
  const { source } = current
  return (
    <aside className="source-panel" ref={panel} tabIndex={-1} aria-label={`Source: ${place(source)}`} style={{ width: shown }} data-testid="source-panel">
      <div
        className="source-resize"
        role="separator"
        aria-orientation="vertical"
        aria-label="Width of the source"
        aria-valuemin={MIN_PANEL}
        aria-valuemax={max}
        aria-valuenow={shown}
        tabIndex={0}
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
        }}
        onPointerMove={(e) => {
          if (e.currentTarget.hasPointerCapture(e.pointerId)) resize(window.innerWidth - e.clientX)
        }}
        onPointerUp={(e) => {
          e.currentTarget.releasePointerCapture(e.pointerId)
          saveViewerPrefs({ panelWidth: shown })
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
          e.preventDefault()
          e.stopPropagation()
          const w = Math.min(max, Math.max(MIN_PANEL, shown + (e.key === 'ArrowLeft' ? 24 : -24)))
          resize(w)
          saveViewerPrefs({ panelWidth: w })
        }}
      />
      <DocumentViewer target={{ kind: 'material', id: source.materialId }} page={source.page} find={source.quote} compact onClose={close} />
    </aside>
  )
}
