import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { MAX_MARK_NOTE } from '../../../shared/marks'
import { MARK_COLOURS, type DocMark, type DocSelection, type MarkColour, type PassageQuizRequest, type ViewerDocument } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { runsIn, selectionParts, type PageAt } from '../lib/selection'
import { Icon } from './Icon'
import { AskPanel, PassageQuizDialog } from './Passages'
import { RichText } from './RichText'
import { useToast } from './ui'

/**
 * Highlights and notes on a material: the menu beside selected text, the box for changing a mark,
 * and the list of them. The PDF and text viewers draw the marks themselves and say, as a Surface,
 * where things are.
 */

const NAMES: Record<MarkColour, string> = { yellow: 'Yellow', green: 'Green', blue: 'Blue', pink: 'Pink' }

/** What Note uses: the colour chosen last. */
let lastColour: MarkColour = 'yellow'

export interface MarksState {
  list: DocMark[]
  /** Why the list couldn't be loaded. */
  error: string | null
  reload: () => void
  /** "Page 3", "Slide 2" or, for a file without pages, "Text". */
  place: (page: number) => string
  /** One mark for each page; gives the first, or null if it failed. */
  add: (parts: DocSelection[], colour: MarkColour) => Promise<DocMark | null>
  change: (id: number, change: { colour?: MarkColour; note?: string }) => Promise<boolean>
  remove: (mark: DocMark) => Promise<boolean>
  /** The last mark deleted, while it can still be put back. */
  deleted: DocMark | null
  undo: () => void
  ask: (parts: DocSelection[]) => void
  quiz: (from: PassageQuizRequest['from'], passages: PassageQuizRequest['passages']) => void
}

const byPlace = (a: DocMark, b: DocMark): number => {
  const top = (m: DocMark): number => (m.rects.length ? Math.min(...m.rects.map((r) => r.y)) : 0)
  return a.page - b.page || top(a) - top(b) || a.id - b.id
}

/** The same words in the same place, so choosing another colour changes it rather than adding one. */
function same(m: DocMark, p: DocSelection): boolean {
  if (m.page !== p.page || m.text !== p.text || m.rects.length !== p.rects.length) return false
  return m.rects.every((r, i) => Math.abs(r.x - p.rects[i].x) < 0.004 && Math.abs(r.y - p.rects[i].y) < 0.004)
}

const UNDO_MS = 10_000

/** A material's marks, and the panel and dialog they open. Null for study packs. */
export function useDocMarks(materialId: number | null, doc: ViewerDocument | null, asPdf: boolean): { marks: MarksState | null; ask: ReactNode; quiz: ReactNode } {
  const toast = useToast()
  const [list, setList] = useState<DocMark[]>([])
  const [error, setError] = useState<string | null>(null)
  const [deleted, setDeleted] = useState<DocMark | null>(null)
  const [asking, setAsking] = useState<{ n: number; selection: DocSelection; label: string } | null>(null)
  const [quizzing, setQuizzing] = useState<{ request: Omit<PassageQuizRequest, 'count'>; label: string } | null>(null)

  // Only the latest answer counts: a slow list must not undo what was done meanwhile.
  const asked = useRef(0)
  const reload = useCallback(() => {
    if (materialId === null) return
    const n = ++asked.current
    api('marks:list', { materialId })
      .then((l) => {
        if (n !== asked.current) return
        setList(l)
        setError(null)
      })
      .catch((e: unknown) => {
        if (n === asked.current) setError(errorMessage(e))
      })
  }, [materialId])
  const changed = (next: (l: DocMark[]) => DocMark[]): void => {
    asked.current++
    setList((l) => next(l).sort(byPlace))
  }

  useEffect(() => {
    setList([])
    setError(null)
    setDeleted(null)
    setAsking(null)
    setQuizzing(null)
    reload()
    // Claude Desktop and syncing can change them while Tally is in the background.
    window.addEventListener('focus', reload)
    return () => {
      asked.current++
      window.removeEventListener('focus', reload)
    }
  }, [reload])

  useEffect(() => {
    if (!deleted) return
    const t = window.setTimeout(() => setDeleted(null), UNDO_MS)
    return () => window.clearTimeout(t)
  }, [deleted])

  if (materialId === null || !doc) return { marks: null, ask: null, quiz: null }

  const place = (page: number): string => (asPdf ? `Page ${page}` : (doc.pages[page - 1]?.label ?? `Page ${page}`))
  const label = (pages: number[]): string => {
    const names = [...new Set(pages)].map(place)
    if (names.length === 0 || names[0] === 'Text') return doc.title
    const [first] = names
    return `${doc.title}, ${names.length === 1 ? first[0].toLowerCase() + first.slice(1) : `${names.length} ${first.split(' ')[0].toLowerCase()}s`}`
  }

  const marks: MarksState = {
    list,
    error,
    reload,
    place,
    add: async (parts, colour) => {
      lastColour = colour
      let first: DocMark | null = null
      try {
        for (const p of parts) {
          const old = list.find((m) => same(m, p))
          const m = old ? await api('marks:update', { id: old.id, colour }) : await api('marks:add', { ...p, colour, note: '' })
          first ??= m
          changed((l) => [...l.filter((x) => x.id !== m.id), m])
        }
      } catch (e) {
        toast(errorMessage(e), 'bad')
      }
      return first
    },
    change: async (id, change) => {
      if (change.colour) lastColour = change.colour
      try {
        const m = await api('marks:update', { id, ...change })
        changed((l) => l.map((x) => (x.id === id ? m : x)))
        return true
      } catch (e) {
        toast(errorMessage(e), 'bad')
        reload()
        return false
      }
    },
    remove: async (mark) => {
      try {
        await api('marks:remove', { id: mark.id })
        changed((l) => l.filter((x) => x.id !== mark.id))
        // A question to Claude can't be put back, so deleting one asks first instead.
        setDeleted(mark.question === null ? mark : null)
        return true
      } catch (e) {
        toast(errorMessage(e), 'bad')
        return false
      }
    },
    deleted,
    undo: () => {
      if (!deleted) return
      const { materialId: of, page, text, rects, colour, note } = deleted
      setDeleted(null)
      api('marks:add', { materialId: of, page, text, rects, colour, note })
        .then((m) => changed((l) => [...l, m]))
        .catch((e: unknown) => toast(errorMessage(e), 'bad'))
    },
    ask: (parts) => {
      const [first] = parts
      if (!first) return
      const selection = {
        ...first,
        // A question can be about text that runs over a page break; it is kept where that begins.
        text: parts.map((p) => p.text).join(' '),
        rects: first.rects.filter((r) => r.w > 0 && r.h > 0)
      }
      setAsking((a) => ({ n: (a?.n ?? 0) + 1, selection, label: label(parts.map((p) => p.page)) }))
    },
    quiz: (from, passages) => setQuizzing({ request: { materialId, from, passages }, label: label(passages.map((p) => p.page)) })
  }

  return {
    marks,
    ask: asking ? (
      <aside className="viewer-ask" aria-label="Ask Claude" data-testid="viewer-ask">
        <AskPanel key={asking.n} selection={asking.selection} label={asking.label} onSaved={reload} onClose={() => setAsking(null)} />
      </aside>
    ) : null,
    quiz: quizzing ? <PassageQuizDialog request={quizzing.request} label={quizzing.label} moduleId={doc.moduleId} onClose={() => setQuizzing(null)} /> : null
  }
}

// ---------------------------------------------------------------------------
// On the page

/** How a viewer tells the tools where things are. */
export interface Surface {
  pages: () => { page: number; root: Element; at: PageAt }[]
  boxes: (mark: DocMark) => DOMRect[]
  at: (x: number, y: number) => DocMark[]
}

/** More pages than this at once is copying, not highlighting; some of them may not be drawn. */
const MAX_PAGES = 5

function readSelection(materialId: number, box: HTMLElement, surface: Surface): { parts: DocSelection[]; range: Range } | null {
  const s = document.getSelection()
  if (!s || s.isCollapsed || s.rangeCount === 0) return null
  if (!box.contains(s.anchorNode) && !box.contains(s.focusNode)) return null
  const range = s.getRangeAt(0)
  const pages = surface.pages().filter((p) => range.intersectsNode(p.root))
  if (pages.length === 0 || pages.length > MAX_PAGES) return null
  const parts = selectionParts(materialId, pages.flatMap((p) => runsIn(range, p.root, p.page)), new Map(pages.map((p) => [p.page, p.at])))
  return parts.length ? { parts, range } : null
}

/** Where selected words are in the window. Not the range's own boxes: those take in whole pages. */
function rangeBoxes(range: Range, surface: Surface): DOMRect[] {
  return surface
    .pages()
    .filter((p) => range.intersectsNode(p.root))
    .flatMap((p) => runsIn(range, p.root, p.page).flatMap((r) => (r.text.trim() ? (r.rects as DOMRect[]) : [])))
}

const GAP = 8

/** Keep an element beside some boxes, clear of them, inside the stage. `hide` it when they are out of view. */
function follow(el: HTMLElement, stage: HTMLElement, boxes: DOMRect[], first: 'above' | 'below', hide: boolean): void {
  const s = stage.getBoundingClientRect()
  const inView = boxes.filter((b) => b.bottom > s.top && b.top < s.bottom)
  if (boxes.length === 0 || (hide && inView.length === 0)) {
    el.style.transform = 'translate(-9999px, 0)'
    return
  }
  const near = inView.length ? inView : boxes
  const top = Math.min(...near.map((b) => b.top))
  const bottom = Math.max(...near.map((b) => b.bottom))
  const h = el.offsetHeight
  const w = el.offsetWidth
  const above = top - h - GAP >= s.top + 4
  const below = bottom + h + GAP <= s.bottom - 4
  const up = first === 'above' ? above || !below : above && !below
  // Beside the end of the text it is next to.
  const line = near.filter((b) => (up ? b.top < top + b.height : b.bottom > bottom - b.height))
  const middle = (Math.min(...line.map((b) => b.left)) + Math.max(...line.map((b) => b.right))) / 2
  const x = Math.max(s.left + 6, Math.min(s.right - w - 6, middle - w / 2))
  const y = Math.max(s.top + 4, Math.min(s.bottom - h - 4, above || below ? (up ? top - h - GAP : bottom + GAP) : s.bottom))
  el.style.transform = `translate(${Math.round(x - s.left)}px, ${Math.round(y - s.top)}px)`
}

/** The menu beside selected text, and the box a highlight opens when clicked. Goes in the viewer's stage. */
export function MarkTools({ marks, materialId, box, surface, off = false }: { marks: MarksState; materialId: number; box: RefObject<HTMLElement | null>; surface: Surface; off?: boolean }) {
  const [picked, setPicked] = useState<{ parts: DocSelection[]; range: Range } | null>(null)
  const [editing, setEditing] = useState<{ id: number; focus: boolean } | null>(null)
  const menu = useRef<HTMLDivElement>(null)
  const card = useRef<HTMLDivElement>(null)
  const now = useRef({ surface, picked, editing, marks })
  useLayoutEffect(() => {
    now.current = { surface, picked, editing, marks }
  })
  const mark = editing ? marks.list.find((m) => m.id === editing.id) : undefined

  // ----- Notice selections, and clicks on highlights -----
  useEffect(() => {
    const el = box.current
    if (!el || off) return
    let down = false
    let timer = 0
    let frame = 0
    /** A selection whose menu was closed with Escape. */
    let dismissed: Range | null = null
    const is = (a: Range | null, b: Range): boolean =>
      !!a && a.startContainer === b.startContainer && a.startOffset === b.startOffset && a.endContainer === b.endContainer && a.endOffset === b.endOffset

    const read = (): void => {
      const found = readSelection(materialId, el, now.current.surface)
      if (found && is(dismissed, found.range)) return
      dismissed = null
      setPicked(found && { parts: found.parts, range: found.range.cloneRange() })
    }
    const later = (ms: number): void => {
      window.clearTimeout(timer)
      timer = window.setTimeout(read, ms)
    }
    const inTools = (t: EventTarget | null): boolean => t instanceof Node && !!(menu.current?.contains(t) || card.current?.contains(t))
    const onDown = (e: PointerEvent): void => {
      if (inTools(e.target)) return
      down = true
      setPicked(null)
      setEditing(null)
    }
    const onUp = (e: PointerEvent): void => {
      if (!down) return
      down = false
      if (e.button === 0) later(10)
    }
    const onSelect = (): void => {
      if (!down) later(150)
    }
    const onClick = (e: MouseEvent): void => {
      if (e.button !== 0 || (document.getSelection()?.isCollapsed ?? true) === false) return
      if (e.target instanceof Element && e.target.closest('a, button, [role="link"], .annotationLayer section')) return
      const [hit] = now.current.surface.at(e.clientX, e.clientY)
      if (hit) setEditing({ id: hit.id, focus: false })
    }
    const onMove = (e: PointerEvent): void => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        el.classList.toggle('over-mark', !e.buttons && now.current.marks.list.length > 0 && now.current.surface.at(e.clientX, e.clientY).length > 0)
      })
    }
    const onKey = (e: KeyboardEvent): void => {
      const { picked: open, editing: card_ } = now.current
      if ((!open && !card_) || e.isComposing || document.querySelector('dialog[open]')) return
      const used = (): void => {
        e.preventDefault()
        e.stopPropagation()
      }
      const inside = inTools(e.target)
      if (e.key === 'Escape') {
        // Leave it to the find box, or whatever else the reader is in.
        if (!inside && e.target instanceof Element && e.target.closest('input, textarea, select')) return
        used()
        dismissed = open?.range ?? null
        setPicked(null)
        setEditing(null)
        if (inside) el.focus({ preventScroll: true })
      } else if (e.key === 'Tab' && !e.shiftKey && !inside && (e.target === document.body || el.contains(e.target as Node))) {
        const to = (open ? menu.current : card.current)?.querySelector<HTMLElement>('button, textarea')
        if (!to) return
        used()
        to.focus({ preventScroll: true })
      } else if (inside && menu.current?.contains(e.target as Node) && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        used()
        const all = [...menu.current.querySelectorAll('button')]
        const i = all.indexOf(e.target as HTMLButtonElement)
        const to = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : all.length - 1)) % all.length
        all[to].focus({ preventScroll: true })
      }
    }
    document.addEventListener('pointerdown', onDown, true)
    document.addEventListener('pointerup', onUp, true)
    document.addEventListener('pointercancel', onUp, true)
    document.addEventListener('selectionchange', onSelect)
    document.addEventListener('keydown', onKey, true)
    el.addEventListener('click', onClick)
    el.addEventListener('pointermove', onMove)
    return () => {
      window.clearTimeout(timer)
      cancelAnimationFrame(frame)
      el.classList.remove('over-mark')
      document.removeEventListener('pointerdown', onDown, true)
      document.removeEventListener('pointerup', onUp, true)
      document.removeEventListener('pointercancel', onUp, true)
      document.removeEventListener('selectionchange', onSelect)
      document.removeEventListener('keydown', onKey, true)
      el.removeEventListener('click', onClick)
      el.removeEventListener('pointermove', onMove)
      setPicked(null)
      setEditing(null)
    }
  }, [box, off, materialId])

  // ----- Stay beside the text while it scrolls, zooms or turns -----
  const open = !!picked || !!mark
  useLayoutEffect(() => {
    if (!open) return
    let frame = 0
    const tick = (): void => {
      const stage = box.current?.parentElement
      const { surface: s, picked: p, editing: ed, marks: ms } = now.current
      if (stage && menu.current && p) follow(menu.current, stage, rangeBoxes(p.range, s), 'above', true)
      const m = ed && ms.list.find((x) => x.id === ed.id)
      if (stage && card.current && m) follow(card.current, stage, s.boxes(m), 'below', false)
      frame = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(frame)
  }, [open, box])

  const done = (): void => {
    document.getSelection()?.removeAllRanges()
    setPicked(null)
    box.current?.focus({ preventScroll: true })
  }
  const highlight = async (colour: MarkColour, note: boolean): Promise<void> => {
    if (!picked) return
    const { parts } = picked
    done()
    const m = await marks.add(parts, colour)
    if (m && note) setEditing({ id: m.id, focus: true })
  }

  return (
    <>
      {picked && !off ? (
        // Pressing a button must leave the text selected, so it can still be copied.
        <div className="mark-menu" role="toolbar" aria-label="Selected text" ref={menu} onMouseDown={(e) => e.preventDefault()} data-testid="mark-menu">
          <span className="mark-menu-colours">
            {MARK_COLOURS.map((c) => (
              <button key={c} type="button" className="mark-colour" aria-label={`Highlight in ${c}`} title={`Highlight in ${c}`} onClick={() => void highlight(c, false)} data-testid={`mark-${c}`}>
                <span className={`mark-dot mark-${c}`} />
              </button>
            ))}
          </span>
          <button type="button" className="mark-action" onClick={() => void highlight(lastColour, true)} data-testid="mark-note">
            Note
          </button>
          <button
            type="button"
            className="mark-action"
            onClick={() => {
              marks.ask(picked.parts)
              done()
            }}
            data-testid="mark-ask"
          >
            Ask Claude
          </button>
          <button
            type="button"
            className="mark-action"
            onClick={() => {
              marks.quiz('selection', picked.parts.map(({ page, text }) => ({ page, text })))
              done()
            }}
            data-testid="mark-quiz"
          >
            Quiz me
          </button>
        </div>
      ) : null}
      <span className="sr-only" role="status">
        {picked && !off ? 'Text selected. Press Tab to highlight it, add a note or ask Claude.' : ''}
      </span>
      {mark && !off ? (
        <div className="mark-card" role="dialog" aria-label="Highlight" ref={card} data-testid="mark-card">
          <MarkEditor
            key={mark.id}
            mark={mark}
            marks={marks}
            focus={editing?.focus ?? false}
            answer
            onClose={() => {
              setEditing(null)
              box.current?.focus({ preventScroll: true })
            }}
          />
        </div>
      ) : null}
      {marks.deleted && !off ? (
        <div className="mark-undo" role="status" data-testid="mark-undo">
          <span>{marks.deleted.note ? 'Highlight and note deleted.' : 'Highlight deleted.'}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={marks.undo}>
            Undo
          </button>
        </div>
      ) : null}
    </>
  )
}

// ---------------------------------------------------------------------------
// Changing one

/** Colour, note and delete. The note is saved when the box closes, however it closes. */
function MarkEditor({ mark, marks, focus, answer = false, onClose }: { mark: DocMark; marks: MarksState; focus: boolean; answer?: boolean; onClose: () => void }) {
  const [note, setNote] = useState(mark.note)
  const [sure, setSure] = useState(false)
  const input = useRef<HTMLTextAreaElement>(null)
  const saved = useRef(mark.note)
  const last = useRef({ note, marks })
  useEffect(() => {
    last.current = { note, marks }
  })
  useEffect(() => {
    if (focus) input.current?.focus({ preventScroll: true })
  }, [focus])

  const save = async (): Promise<boolean> => {
    const text = last.current.note
    if (text === saved.current) return true
    const before = saved.current
    saved.current = text
    if (await last.current.marks.change(mark.id, { note: text })) return true
    saved.current = before
    return false
  }
  useEffect(
    () => () => {
      void save()
    },
    // Only when it goes away.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const close = async (): Promise<void> => {
    if (await save()) onClose()
  }
  const remove = async (): Promise<void> => {
    const text = last.current.note
    saved.current = text // Nothing left to save it on.
    if (await marks.remove({ ...mark, note: text })) onClose()
  }

  return (
    <div className="mark-editor" data-testid="mark-editor">
      <div className="mark-editor-colours" role="group" aria-label="Colour">
        {MARK_COLOURS.map((c) => (
          <button key={c} type="button" className={mark.colour === c ? 'mark-colour is-on' : 'mark-colour'} aria-pressed={mark.colour === c} aria-label={NAMES[c]} title={NAMES[c]} onClick={() => void marks.change(mark.id, { colour: c })}>
            <span className={`mark-dot mark-${c}`}>{mark.colour === c ? <Icon name="check" size={13} weight={2.6} /> : null}</span>
          </button>
        ))}
        <span className="viewer-gap" />
        <button type="button" className="icon-btn mark-delete" aria-label="Delete highlight" title="Delete highlight" onClick={() => (mark.question === null ? void remove() : setSure(true))} data-testid="mark-delete">
          <Icon name="trash" size={16} />
        </button>
      </div>
      {sure ? (
        <div className="mark-sure" role="alert">
          <p>Delete this and your question to Claude? You can’t undo this.</p>
          <div className="row-actions">
            <button type="button" className="btn btn-danger-solid btn-sm" autoFocus onClick={() => void remove()}>
              Delete
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSure(false)}>
              Keep
            </button>
          </div>
        </div>
      ) : (
        <>
          <textarea
            ref={input}
            className="mark-note"
            aria-label="Note"
            placeholder="Add a note"
            rows={3}
            maxLength={MAX_MARK_NOTE}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
              e.preventDefault()
              void close()
            }}
          />
          {answer && mark.question !== null ? <Asked mark={mark} /> : null}
          <div className="mark-editor-foot">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void close()} data-testid="mark-done">
              Done
            </button>
          </div>
        </>
      )}
    </div>
  )
}

/** What was asked about it, and what Claude said. */
function Asked({ mark }: { mark: DocMark }) {
  if (mark.question === null) return null
  return (
    <div className="mark-asked" data-testid="mark-asked">
      <p className="mark-question">{mark.question || 'Explain this'}</p>
      {mark.answer === null ? (
        <p className="mark-waiting">No answer yet.</p>
      ) : (
        <details open={mark.answer.length < 280}>
          <summary>Claude’s answer</summary>
          <RichText text={mark.answer} className="mark-answer" />
        </details>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The list

/** Every highlight in the document, grouped by page. Goes in the viewer's side panel. */
export function NotesList({ marks, page, onShow }: { marks: MarksState; page: number; onShow: (mark: DocMark) => void }) {
  const [editing, setEditing] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  if (marks.error) {
    return (
      <div className="notes-none" role="alert">
        <p>{marks.error}</p>
        <button type="button" className="btn btn-secondary btn-sm" onClick={marks.reload}>
          Try again
        </button>
      </div>
    )
  }
  if (marks.list.length === 0) {
    return (
      <div className="notes-none" data-testid="notes-none">
        <p className="notes-none-title">No highlights yet</p>
        <p>Select some text to highlight it, add a note or ask Claude about it. They are kept in Tally; the file itself isn’t changed.</p>
      </div>
    )
  }
  const pages = [...new Set(marks.list.map((m) => m.page))]
  return (
    <div className="notes" ref={box} data-testid="notes-list">
      <div className="notes-scroll" tabIndex={-1}>
        {pages.map((p) => (
          <section key={p} aria-label={marks.place(p)}>
            <h3 className={p === page ? 'is-current' : undefined}>{marks.place(p)}</h3>
            <ul>
              {marks.list
                .filter((m) => m.page === p)
                .map((m) => (
                  <li key={m.id} className={`note mark-${m.colour}`} data-testid="note">
                    <button type="button" className="note-quote" onClick={() => onShow(m)} title="Show it on the page">
                      <span className="sr-only">{NAMES[m.colour]} highlight: </span>
                      <span className="note-words">{m.text}</span>
                    </button>
                    {editing === m.id ? (
                      <MarkEditor
                        mark={m}
                        marks={marks}
                        focus
                        onClose={() => {
                          setEditing(null)
                          requestAnimationFrame(() => {
                            const back = box.current?.querySelector<HTMLElement>(`[data-edit="${m.id}"]`) ?? box.current?.querySelector<HTMLElement>('.notes-scroll')
                            back?.focus({ preventScroll: true })
                          })
                        }}
                      />
                    ) : (
                      <div className="note-row">
                        <p className="note-text">{m.note}</p>
                        <button type="button" className="icon-btn note-edit" data-edit={m.id} aria-label={m.note ? 'Edit note or colour' : 'Add a note, or change colour'} title={m.note ? 'Edit' : 'Add a note'} onClick={() => setEditing(m.id)}>
                          <Icon name="edit" size={15} />
                        </button>
                      </div>
                    )}
                    <Asked mark={m} />
                  </li>
                ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="notes-foot">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => marks.quiz('highlights', marks.list.map(({ page: n, text }) => ({ page: n, text })))} data-testid="quiz-highlights">
          Make a quiz from highlights
        </button>
      </div>
    </div>
  )
}

/** In the toolbar: questions on the page being read. */
export function QuizPageButton({ marks, page }: { marks: MarksState; page: number }) {
  const place = marks.place(page)
  const label = place === 'Text' ? 'Quiz this text' : `Quiz this ${place.split(' ')[0].toLowerCase()}`
  return (
    <button type="button" className="btn btn-ghost btn-sm quiz-page" aria-label={label} title={label} onClick={() => marks.quiz('page', [{ page, text: '' }])} data-testid="quiz-page">
      <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
        <path d="M6 3h12v18H6zM9.8 9.2a2.2 2.2 0 1 1 3.4 1.8c-.8.5-1.2 1-1.2 1.9M12 16.2v.1" />
      </svg>
      <span>{label}</span>
    </button>
  )
}
