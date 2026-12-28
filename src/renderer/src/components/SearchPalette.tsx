import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { excerpt, highlightParts, queryWords } from '../../../shared/searchText'
import type { SearchHit, SearchKind } from '../../../shared/types'
import { api, errorMessage, platform } from '../api'
import { Icon, type IconName } from './Icon'
import { keepInView, shortcut, ViewerIcon } from './ViewerBar'

const OPEN_EVENT = 'tally:search'
/** Open quick search from a button. */
export const openSearch = (): void => void window.dispatchEvent(new Event(OPEN_EVENT))
export const SEARCH_KEYS = (): string => shortcut('K')

/** Long enough to skip a letter or two of fast typing, short enough not to notice. */
const DEBOUNCE_MS = 60

const KINDS: Record<SearchKind, { label: string; icon: IconName }> = {
  page: { label: 'Page', icon: 'grid' },
  module: { label: 'Module', icon: 'folder' },
  quiz: { label: 'Quiz', icon: 'check' },
  question: { label: 'Question', icon: 'info' },
  material: { label: 'Material', icon: 'file' },
  pack: { label: 'Study pack', icon: 'archive' },
  note: { label: 'Note', icon: 'edit' }
}
/** Headings for what is offered before anything is typed. */
const PLACES: Partial<Record<SearchKind, string>> = { quiz: 'Carry on', module: 'Your modules', page: 'Go to' }

interface Results {
  query: string
  hits: SearchHit[]
}

/** Text with what was typed marked. Built from pieces of plain text, never from HTML. */
function Marked({ text, query }: { text: string; query: string }) {
  return (
    <>
      {highlightParts(text, query).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : p.text))}
    </>
  )
}

/** Quick search (Ctrl+K). `enabled` is false during a quiz. */
export function SearchPalette({ enabled }: { enabled: boolean }) {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // A quiz has started: search must not come back when it ends either.
    if (!enabled) {
      setOpen(false)
      return
    }
    const show = (): void => {
      // Another dialog is waiting for an answer, or a document fills the screen.
      if (document.querySelector('dialog[open], .viewer-presenting')) return
      setOpen(true)
    }
    const mac = platform() === 'darwin'
    const onKey = (e: KeyboardEvent): void => {
      // Ctrl+K on a Mac deletes to the end of the line, so only Cmd counts there.
      // A keyboard in another alphabet types another letter there, so go by the key itself.
      const k = e.key.toLowerCase() === 'k' || (e.code === 'KeyK' && e.key > '\u007f')
      if (!k || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      if (document.querySelector('.search[open]')) setOpen(false)
      else show()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener(OPEN_EVENT, show)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener(OPEN_EVENT, show)
    }
  }, [enabled])
  return enabled && open ? <Palette onClose={() => setOpen(false)} /> : null
}

function Palette({ onClose }: { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const [text, setText] = useState('')
  const [results, setResults] = useState<Results | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [at, setAt] = useState(0)
  /** Only the reply to the latest request counts. */
  const asked = useRef(0)
  /** Enter was pressed before the results for what is typed had come. */
  const waiting = useRef(false)

  // The dialog keeps the focus inside, and remembers where to give it back. A layout effect, so
  // it is closed while it is still on the page.
  useLayoutEffect(() => {
    const d = dialog.current
    if (!d) return
    const from = document.activeElement
    if (!d.open) d.showModal()
    input.current?.focus()
    return () => {
      d.close()
      if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true })
    }
  }, [])

  const choose = useCallback(
    (hit: SearchHit | undefined): void => {
      if (!hit) return
      onClose()
      // After the dialog has given the focus back, so the new page can take it.
      requestAnimationFrame(() => {
        if (location.hash !== hit.href) location.hash = hit.href
        // Already there, perhaps scrolled away from it: the viewer goes to the place again.
        else window.dispatchEvent(new HashChangeEvent('hashchange'))
      })
    },
    [onClose]
  )

  useEffect(() => {
    const n = ++asked.current
    const ask = (): void => {
      api('search:query', { text })
        .then((hits) => {
          if (n !== asked.current) return
          setResults({ query: text, hits })
          setError(null)
          setAt(0)
          if (list.current) list.current.scrollTop = 0
          if (waiting.current) {
            waiting.current = false
            choose(hits[0])
          }
        })
        .catch((e: unknown) => {
          if (n !== asked.current) return
          waiting.current = false
          setError(errorMessage(e))
        })
    }
    if (!text.trim()) {
      ask()
      return
    }
    const timer = window.setTimeout(ask, DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [text, choose])
  useEffect(
    () => () => {
      asked.current = -1
    },
    []
  )

  const hits = results?.hits ?? []
  const typed = queryWords(text).length > 0
  const shownTyped = queryWords(results?.query ?? '').length > 0
  const optionId = (i: number): string => `${id}-o${i}`
  useEffect(() => {
    const el = document.getElementById(optionId(at))
    // The first one sits under its heading, so show that too.
    if (at === 0 && list.current) list.current.scrollTop = 0
    else if (el && list.current) keepInView(list.current, el)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [at])

  const onKeyDown = (e: ReactKeyboardEvent): void => {
    // The page behind must not act on keys meant for search.
    e.stopPropagation()
    if (e.nativeEvent.isComposing) return
    const inInput = e.target === input.current
    if (e.key === 'Escape') {
      e.preventDefault()
      onClose()
    } else if (e.key === 'Tab') {
      // Two things take the focus here: the box and the close button.
      e.preventDefault()
      if (inInput) dialog.current?.querySelector<HTMLElement>('.search-close')?.focus()
      else input.current?.focus()
    } else if (!inInput) return
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      if (hits.length) setAt((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
    } else if (e.key === 'PageDown' || e.key === 'PageUp') {
      e.preventDefault()
      if (hits.length) setAt((i) => Math.min(hits.length - 1, Math.max(0, i + (e.key === 'PageDown' ? 8 : -8))))
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (e.repeat) return
      // Never open something found for an earlier version of what is typed.
      if (results?.query === text) choose(hits[at])
      else waiting.current = true
    }
  }

  const option = (h: SearchHit, i: number) => (
    <div
      key={i}
      id={optionId(i)}
      role="option"
      aria-selected={i === at}
      className={i === at ? 'search-hit is-on' : 'search-hit'}
      data-testid="search-hit"
      data-kind={h.kind}
      // Moving, not just being under a list that scrolled by.
      onMouseMove={() => i !== at && setAt(i)}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => choose(h)}
    >
      <span className="search-icon">
        <Icon name={h.href.startsWith('#/attempt/') ? 'play' : KINDS[h.kind].icon} size={17} />
      </span>
      <span className="search-text">
        <span className="search-title">
          <Marked text={h.title} query={results?.query ?? ''} />
        </span>
        {h.snippet ? (
          <span className="search-snippet">
            <Marked text={h.snippet} query={results?.query ?? ''} />
          </span>
        ) : null}
        {h.detail ? (
          <span className="search-detail">
            <Marked text={h.detail} query={results?.query ?? ''} />
          </span>
        ) : null}
      </span>
      {shownTyped ? <span className="search-kind">{h.href.startsWith('#/view/topic/') ? 'Topic pack' : KINDS[h.kind].label}</span> : null}
    </div>
  )

  // Before anything is typed the list is in groups; results are in order of how well they match.
  const groups: { name: string; from: number; hits: SearchHit[] }[] = []
  if (!shownTyped) {
    hits.forEach((h, i) => {
      const name = PLACES[h.kind] ?? ''
      const last = groups[groups.length - 1]
      if (last?.name === name) last.hits.push(h)
      else groups.push({ name, from: i, hits: [h] })
    })
  }

  const none = shownTyped && hits.length === 0 && results?.query === text
  return (
    <dialog
      ref={dialog}
      className="search"
      aria-label="Search Tally"
      data-testid="search"
      onKeyDown={onKeyDown}
      onCancel={(e) => {
        e.preventDefault()
        onClose()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) onClose()
      }}
    >
      <div className="search-box">
        <div className="search-head">
          <ViewerIcon name="find" size={20} />
          <input
            ref={input}
            className="search-input"
            type="text"
            role="combobox"
            aria-label="Search"
            aria-autocomplete="list"
            aria-expanded={hits.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={hits.length > 0 ? optionId(at) : undefined}
            placeholder="Search quizzes, questions, materials and notes"
            maxLength={200}
            spellCheck={false}
            autoComplete="off"
            value={text}
            onChange={(e) => {
              waiting.current = false
              setText(e.target.value)
            }}
            data-testid="search-input"
          />
          <button type="button" className="search-close" onClick={onClose} aria-label="Close search">
            <kbd>Esc</kbd>
          </button>
        </div>
        <div ref={list} className="search-list" id={`${id}-list`} role="listbox" aria-label={shownTyped ? 'Results' : 'Places to go'} tabIndex={-1}>
          {shownTyped
            ? hits.map(option)
            : groups.map((g) => (
                <div key={g.name} role="group" aria-labelledby={`${id}-g${g.from}`}>
                  <div className="search-group" id={`${id}-g${g.from}`} role="presentation">
                    {g.name}
                  </div>
                  {g.hits.map((h, i) => option(h, g.from + i))}
                </div>
              ))}
        </div>
        {error ? (
          <p className="search-note" role="alert">
            Search didn’t work: {error} Type again to retry.
          </p>
        ) : none ? (
          <p className="search-note" data-testid="search-none">
            Nothing matches “{excerpt(text.trim(), '', 60)}”. Check the spelling, or try fewer words.
          </p>
        ) : null}
        <div className="search-foot" aria-hidden="true">
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> to move
          </span>
          <span>
            <kbd>Enter</kbd> to open
          </span>
        </div>
        <div className="sr-only" role="status">
          {typed && shownTyped && !error ? (hits.length === 0 ? 'No results' : `${hits.length} ${hits.length === 1 ? 'result' : 'results'}`) : ''}
        </div>
      </div>
    </dialog>
  )
}
