import { useEffect, useRef, useState, type FormEvent } from 'react'
import type { DocMark, DocSelection } from '../../../shared/types'
import { EXPLAIN_QUESTION, PASSAGE_MAX, QUESTION_MAX } from '../../../shared/passagePrompt'
import { api, errorMessage } from '../api'
import { ClaudeButton, ClaudeTask } from './Claude'
import { Icon } from './Icon'
import { RichText } from './RichText'
import { Dialog, useToast } from './ui'

interface Props {
  selection: DocSelection
  /** Where the text is, for the reader: "Lecture 4, page 12". */
  label: string
  /** Gets the mark holding the answer. */
  onSaved: (m: DocMark) => void
  /** An answer was deleted here, and its mark with it. */
  onRemoved?: (id: number) => void
  onClose: () => void
}

/** Ask Claude about selected text, beside the page. */
export function AskPanel(p: Props) {
  const { materialId, page, text } = p.selection
  // Other text starts afresh. A question still with Claude carries on, and its answer is saved.
  return <Panel key={`${materialId}:${page}:${text}`} {...p} />
}

function Panel({ selection, label, onSaved, onRemoved, onClose }: Props) {
  const { materialId, page, rects } = selection
  const passage = selection.text.trim()
  const tooLong = passage.length > PASSAGE_MAX
  const [answers, setAnswers] = useState<DocMark[]>([])
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [starts, setStarts] = useState(0)
  const [task, setTask] = useState(0)
  const [deleting, setDeleting] = useState<DocMark | null>(null)
  const question = useRef('')
  /** The question's mark while Claude Desktop has it, and the answered mark once it is in. */
  const waiting = useRef<number | null>(null)
  const saved = useRef<DocMark | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const newest = useRef<HTMLElement>(null)
  const toast = useToast()

  const marks = (): Promise<DocMark[]> => api('marks:list', { materialId })

  // What was asked about this passage before: Claude is given it too, so a follow-up makes sense.
  useEffect(() => {
    let live = true
    marks()
      .then((all) => {
        if (!live) return
        const before = all.filter((m) => m.page === page && m.text === passage && m.question && m.answer)
        setAnswers((now) => [...before.filter((m) => !now.some((x) => x.id === m.id)), ...now].sort((a, b) => a.createdAt.localeCompare(b.createdAt)))
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
    // The panel is made again for other text.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => input.current?.focus({ preventScroll: true }), [])

  const latestId = answers.at(-1)?.id
  useEffect(() => {
    if (latestId !== undefined) newest.current?.scrollIntoView({ block: 'start' })
  }, [latestId])

  const start = (q: string): void => {
    if (busy || tooLong || !q.trim()) return
    question.current = q.trim()
    saved.current = null
    setStarts((n) => n + 1)
  }
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    start(typed)
  }
  const request = () => ({ materialId, page, text: passage, rects, question: question.current })

  const done = (): void => {
    const m = saved.current
    waiting.current = null
    setBusy(false)
    if (!m) return
    setAnswers((now) => [...now.filter((x) => x.id !== m.id), m])
    // Keep anything typed while Claude was answering.
    setTyped((t) => (t.trim() === question.current ? '' : t))
    input.current?.focus({ preventScroll: true })
    onSaved(m)
  }

  /** Nobody is waiting for the answer any more, so don't leave an empty question behind. */
  const stopped = async (): Promise<void> => {
    const id = waiting.current
    waiting.current = null
    setBusy(false)
    if (id === null) return
    try {
      const m = (await marks()).find((x) => x.id === id)
      if (m?.answer) {
        saved.current = m
        done()
      } else if (m && !m.note) await api('marks:remove', { id })
    } catch {
      /* Tally removes it by itself after a day */
    }
  }

  const remove = async (m: DocMark): Promise<void> => {
    setDeleting(null)
    try {
      await api('marks:remove', { id: m.id })
      setAnswers((now) => now.filter((x) => x.id !== m.id))
      onRemoved?.(m.id)
      input.current?.focus({ preventScroll: true })
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
  }

  return (
    <aside
      className="ask"
      aria-label="Ask Claude"
      data-testid="ask-panel"
      onKeyDown={(e) => {
        if (e.target instanceof Element && e.target.closest('dialog')) return
        // The page's own shortcuts (arrows, space) are not for text typed or scrolled here.
        if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
        if (e.key === 'Escape') onClose()
      }}
    >
      <header className="ask-head">
        <h2>Ask Claude</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)" data-testid="ask-close">
          <Icon name="close" />
        </button>
      </header>
      <div className="ask-body">
        <p className="ask-where small">{label}</p>
        <blockquote className="ask-passage" tabIndex={0} aria-label="Selected text">
          {passage}
        </blockquote>
        <div aria-live="polite">
          {answers.map((m) => (
            <article key={m.id} className="ask-answer" ref={m.id === latestId ? newest : undefined} data-testid="ask-answer">
              <h3>{m.question}</h3>
              <RichText text={m.answer ?? ''} />
              <div className="ask-actions">
                <CopyButton text={m.answer ?? ''} />
                <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => setDeleting(m)} data-testid="ask-delete">
                  <Icon name="trash" size={15} /> Delete
                </button>
              </div>
            </article>
          ))}
        </div>
        {answers.length ? <p className="faint small">Answered by Claude and kept with your notes. Check anything that looks wrong against the page.</p> : null}
      </div>
      <div className="ask-form">
        {tooLong ? (
          <p className="ask-long small" role="alert">
            That is a lot of text to ask about at once. Select a shorter passage, up to {PASSAGE_MAX.toLocaleString()} characters.
          </p>
        ) : null}
        <ClaudeTask
          key={task}
          label="Ask Claude"
          busyLabel="Claude is answering…"
          progressLabel="Answering"
          dialogTitle="Ask in Claude Desktop"
          dialogText="The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude reads the passage and its page, and the answer appears here when it saves it."
          prompt={async () => {
            const r = await api('passages:askPrompt', request())
            waiting.current = r.mark.id
            setBusy(true)
            return r.prompt
          }}
          run={async () => {
            setBusy(true)
            try {
              saved.current = await api('passages:ask', request())
            } finally {
              setBusy(false)
            }
          }}
          check={async () => {
            const m = (await marks()).find((x) => x.id === waiting.current)
            if (!m) {
              // Deleted from the notes while waiting: there is nothing left to wait for.
              waiting.current = null
              setBusy(false)
              setTask((n) => n + 1)
              return false
            }
            if (!m.answer) return false
            saved.current = m
            return true
          }}
          onDone={done}
          onStop={() => void stopped()}
          startOn={starts}
          testId="ask-task"
        />
        {busy ? (
          <p className="faint small">You can close this and keep reading. The answer will be with your notes.</p>
        ) : answers.length === 0 ? (
          <ClaudeButton onClick={() => start(EXPLAIN_QUESTION)} disabled={tooLong} testId="ask-explain">
            Explain this
          </ClaudeButton>
        ) : null}
        <label className="ask-label small" htmlFor="ask-question">
          {busy || answers.length ? 'Ask a follow-up' : 'Or ask your own question'}
        </label>
        <form className="ask-row" onSubmit={submit}>
          <textarea
            id="ask-question"
            ref={input}
            className="input textarea"
            rows={2}
            maxLength={QUESTION_MAX}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              start(typed)
            }}
            data-testid="ask-question"
          />
          <button type="submit" className="btn btn-secondary" disabled={busy || tooLong || !typed.trim()} data-testid="ask-send">
            Ask
          </button>
        </form>
      </div>
      <Dialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        title="Delete this answer?"
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => setDeleting(null)}>
              Keep it
            </button>
            <button type="button" className="btn btn-danger-solid" onClick={() => deleting && void remove(deleting)} data-testid="ask-delete-confirm">
              Delete
            </button>
          </>
        }
      >
        <p>The question, its answer and any note you added to it are deleted. The material itself doesn’t change.</p>
      </Dialog>
    </aside>
  )
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const toast = useToast()
  useEffect(() => {
    if (!copied) return
    const t = setTimeout(() => setCopied(false), 2000)
    return () => clearTimeout(t)
  }, [copied])
  return (
    <button
      type="button"
      className="btn btn-ghost btn-sm"
      onClick={() => {
        api('help:copy', { text })
          .then(() => setCopied(true))
          .catch((e: unknown) => toast(errorMessage(e), 'bad'))
      }}
      data-testid="ask-copy"
    >
      <Icon name={copied ? 'check' : 'copy'} size={15} /> {copied ? 'Copied' : 'Copy'}
    </button>
  )
}
