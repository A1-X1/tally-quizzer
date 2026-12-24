import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react'
import { platform } from '../api'

const paths = {
  side: 'M4 5h16v14H4zM9.5 5v14',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  minus: 'M5 12h14',
  plus: 'M12 5v14M5 12h14',
  fitWidth: 'M4 5v14M20 5v14M8 12h8m-8 0 2.5-2.5M8 12l2.5 2.5M16 12l-2.5-2.5M16 12l-2.5 2.5',
  fitPage: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 9h6v6H9z',
  find: 'M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13Zm4.7-1.8L20 20',
  rotate: 'M20 12a8 8 0 1 1-2.4-5.7M20 4v4.5h-4.5',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5Z',
  present: 'M3 5h18v11H3zM12 16v4m-4 0h8M10.5 8v5l4-2.5-4-2.5Z',
  close: 'M6 6l12 12M18 6 6 18',
  back: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'
} as const

export type ViewerIconName = keyof typeof paths

export function ViewerIcon({ name, size = 18 }: { name: ViewerIconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={paths[name]} />
    </svg>
  )
}

/** "Ctrl+F" or "⌘F", for tooltips. */
export const shortcut = (key: string): string => (platform() === 'darwin' ? `⌘${key}` : `Ctrl+${key}`)

export function BarButton({
  icon,
  label,
  hint,
  onClick,
  disabled,
  pressed,
  testId
}: {
  icon: ViewerIconName
  label: string
  /** The keyboard shortcut, shown in the tooltip. */
  hint?: string
  onClick: () => void
  disabled?: boolean
  pressed?: boolean
  testId?: string
}) {
  return (
    <button
      type="button"
      className={pressed ? 'icon-btn viewer-btn is-on' : 'icon-btn viewer-btn'}
      aria-label={label}
      aria-pressed={pressed}
      title={hint ? `${label} (${hint})` : label}
      onClick={onClick}
      disabled={disabled}
      data-testid={testId}
    >
      <ViewerIcon name={icon} />
    </button>
  )
}

/** Previous, a box to type a page into, and next. */
export function PageControl({
  page,
  count,
  unit = 'page',
  onPage,
  onPrev,
  onNext
}: {
  page: number
  count: number
  /** What one of them is called: 'page', 'slide' or 'part'. */
  unit?: string
  onPage: (n: number) => void
  onPrev: () => void
  onNext: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const submit = (): void => {
    const n = Math.round(Number(draft))
    if (draft !== null && draft.trim() && Number.isFinite(n)) onPage(Math.min(count, Math.max(1, n)))
    setDraft(null)
  }
  return (
    <div className="viewer-group">
      <BarButton icon="up" label={`Previous ${unit}`} hint="←" onClick={onPrev} disabled={page <= 1} testId="viewer-prev" />
      <BarButton icon="down" label={`Next ${unit}`} hint="→" onClick={onNext} disabled={page >= count} testId="viewer-next" />
      <form
        className="viewer-page"
        onSubmit={(e) => {
          e.preventDefault()
          // Leaving the box goes to the page, and gives the keys back to the document.
          input.current?.blur()
        }}
      >
        <input
          ref={input}
          className="viewer-page-input num"
          inputMode="numeric"
          aria-label={`${unit[0].toUpperCase()}${unit.slice(1)} number, of ${count}`}
          value={draft ?? String(page)}
          style={{ width: `${Math.max(2, String(count).length) + 2}ch` }}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
          onBlur={submit}
          onKeyDown={(e) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            e.stopPropagation()
            setDraft(null)
          }}
          data-testid="viewer-page"
        />
        <span className="viewer-count num" data-testid="viewer-count">
          / {count}
        </span>
      </form>
    </div>
  )
}

export interface FindState {
  /** 1-based; 0 when there is none. */
  current: number
  total: number
  status: 'idle' | 'searching' | 'found' | 'none'
}

export const NO_FIND: FindState = { current: 0, total: 0, status: 'idle' }

export function FindBar({
  query,
  onQuery,
  state,
  onStep,
  onClose,
  inputRef
}: {
  query: string
  onQuery: (q: string) => void
  state: FindState
  onStep: (back: boolean) => void
  onClose: () => void
  inputRef: RefObject<HTMLInputElement | null>
}) {
  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [inputRef])
  const onKey = (e: ReactKeyboardEvent): void => {
    if (e.key === 'Enter' && e.target === inputRef.current) {
      e.preventDefault()
      onStep(e.shiftKey)
    } else if (e.key === 'Escape') {
      // Close this, not the panel it is in.
      e.preventDefault()
      e.stopPropagation()
      onClose()
    }
  }
  const status = !query.trim()
    ? ''
    : state.status === 'none'
      ? 'No matches'
      : state.total > 0
        ? `${state.current || 1} of ${state.total}`
        : state.status === 'searching'
          ? 'Searching…'
          : ''
  return (
    <div className="viewer-find" role="search" onKeyDown={onKey} data-testid="viewer-find">
      <ViewerIcon name="find" size={16} />
      <input
        ref={inputRef}
        className="viewer-find-input"
        type="text"
        value={query}
        placeholder="Find in this document"
        aria-label="Find in this document"
        spellCheck={false}
        onChange={(e) => onQuery(e.target.value)}
      />
      <span className={state.status === 'none' ? 'viewer-find-count num is-none' : 'viewer-find-count num'} role="status" data-testid="viewer-find-count">
        {status}
      </span>
      <BarButton icon="up" label="Previous match" hint="Shift+Enter" onClick={() => onStep(true)} disabled={state.total === 0} />
      <BarButton icon="down" label="Next match" hint="Enter" onClick={() => onStep(false)} disabled={state.total === 0} />
      <BarButton icon="close" label="Close find" hint="Esc" onClick={onClose} />
    </div>
  )
}

/**
 * Keyboard shortcuts for a viewer. On its own page they work wherever the focus is; beside the
 * results they work only once the reader is in the panel, so the results keep their own keys.
 */
export function useViewerKeys(root: RefObject<HTMLElement | null>, compact: boolean, onKey: (e: KeyboardEvent, typing: boolean) => boolean): void {
  const latest = useRef(onKey)
  useEffect(() => {
    latest.current = onKey
  })
  useEffect(() => {
    const on = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || e.isComposing) return
      const target = e.target instanceof Element ? e.target : null
      if (compact && !root.current?.contains(target)) return
      if (document.querySelector('dialog[open]')) return
      const typing = !!target?.closest('input, textarea, select, [contenteditable="true"]')
      // Space and Enter belong to a focused button or link.
      if ((e.key === ' ' || e.key === 'Enter') && target?.closest('button, a, summary')) return
      if (latest.current(e, typing)) e.preventDefault()
    }
    // On the document, so a panel listening on the window hears Escape only if the viewer didn't use it.
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [root, compact])
}

/** Scroll a list so its current item shows, without moving anything outside the list. */
export function keepInView(list: HTMLElement, item: HTMLElement): void {
  const l = list.getBoundingClientRect()
  const r = item.getBoundingClientRect()
  if (r.top < l.top + 8) list.scrollTop += r.top - l.top - 8
  else if (r.bottom > l.bottom - 8) list.scrollTop += r.bottom - l.bottom + 8
}
