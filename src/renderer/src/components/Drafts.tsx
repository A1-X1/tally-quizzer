import { useCallback, useEffect, useState } from 'react'
import type { ImportPreview, QuizDraftRow } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { fmtRelativeInline, plural } from '../lib/format'
import { Icon } from './Icon'
import { QuestionPreview } from './QuestionView'
import '../styles/make-quiz.css'
import { QuizAssetsProvider } from './RichText'
import { Dialog, ErrorNote, useToast } from './ui'
import '../styles/drafts.css'

/** Sent when a draft has just been saved, so that a module page on show can list it. */
export const DRAFT_SAVED = 'tally:draft-saved'

// Which drafts have been on show, so the section opens by itself only for a new one.
const seenKey = (moduleId: number): string => `tally.drafts-seen.${moduleId}`
const keyOf = (d: QuizDraftRow): string => `${d.id} ${d.createdAt}`
function hasNew(moduleId: number, drafts: QuizDraftRow[]): boolean {
  let seen: unknown = []
  try {
    seen = JSON.parse(localStorage.getItem(seenKey(moduleId)) ?? '[]')
  } catch {
    /* treat them all as new */
  }
  return drafts.some((d) => !Array.isArray(seen) || !seen.includes(keyOf(d)))
}

/** A module's drafts: quizzes that wait here until they are added. Folded away unless one is new. */
export function DraftsSection({ moduleId, onAdded }: { moduleId: number; onAdded: () => void }) {
  const [drafts, setDrafts] = useState<QuizDraftRow[]>([])
  const [open, setOpen] = useState(false)
  const [reviewing, setReviewing] = useState<number | null>(null)
  const [discarding, setDiscarding] = useState<number | null>(null)
  const toast = useToast()
  const load = useCallback(() => {
    api('drafts:list', { moduleId })
      .then((list) => {
        setDrafts(list)
        if (hasNew(moduleId, list)) setOpen(true)
      })
      .catch(() => setDrafts([]))
  }, [moduleId])
  useEffect(() => {
    load()
    window.addEventListener('focus', load)
    window.addEventListener(DRAFT_SAVED, load)
    return () => {
      window.removeEventListener('focus', load)
      window.removeEventListener(DRAFT_SAVED, load)
    }
  }, [load])
  useEffect(() => {
    if (open && drafts.length) localStorage.setItem(seenKey(moduleId), JSON.stringify(drafts.map(keyOf)))
  }, [open, drafts, moduleId])

  const discard = async (d: QuizDraftRow): Promise<void> => {
    try {
      await api('drafts:discard', { id: d.id })
      toast('Draft discarded.', 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
    setDiscarding(null)
    load()
  }

  if (drafts.length === 0) return null
  return (
    <section className="section drafts" aria-labelledby="dr-h" data-testid="drafts">
      <h2 id="dr-h" className="drafts-head">
        <button type="button" className={open ? 'drafts-toggle is-open' : 'drafts-toggle'} aria-expanded={open} aria-controls="dr-list" onClick={() => setOpen(!open)} data-testid="drafts-toggle">
          <Icon name="chevronDown" size={18} />
          Drafts <span className="drafts-count num">{drafts.length}</span>
        </button>
      </h2>
      <div id="dr-list" hidden={!open}>
        <p className="small muted drafts-note">Not in your quizzes yet. They stay here until you add or discard them.</p>
        <ul className="drafts-list">
          {drafts.map((d) => (
            <li key={d.id} className="draft-row" data-testid="draft-row">
              <div className="draft-text">
                <p className="draft-title">{d.title}</p>
                <p className="small muted">
                  {plural(d.questionCount, 'question')}
                  {d.writtenCount ? `, ${d.writtenCount} written` : ''}
                  {d.imageCount ? `, ${plural(d.imageCount, 'picture')}` : ''}
                  {d.materials.length ? `, from ${d.materials.join(', ')}` : ''}. {d.mine ? 'Saved by you' : `Written by ${d.source}`} {fmtRelativeInline(d.createdAt)}.
                </p>
              </div>
              {discarding === d.id ? (
                <div className="draft-actions" role="group" aria-label={`Discard ${d.title}?`}>
                  <span className="small">Discard this draft?</span>
                  <button type="button" className="btn btn-danger-solid btn-sm" autoFocus onClick={() => void discard(d)}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-ghost btn-sm" onClick={() => setDiscarding(null)}>
                    Keep
                  </button>
                </div>
              ) : (
                <div className="draft-actions">
                  <button type="button" className="btn btn-ghost btn-sm" aria-label={`Discard ${d.title}`} onClick={() => setDiscarding(d.id)}>
                    Discard
                  </button>
                  <button type="button" className="btn btn-secondary btn-sm" aria-label={`Review and add ${d.title}`} onClick={() => setReviewing(d.id)} data-testid="draft-review">
                    Review and add
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
      <DraftReviewDialog
        id={reviewing}
        onClose={() => setReviewing(null)}
        onDone={(added) => {
          setReviewing(null)
          load()
          if (added) onAdded()
        }}
      />
    </section>
  )
}

function DraftReviewDialog({ id, onClose, onDone }: { id: number | null; onClose: () => void; onDone: (added: boolean) => void }) {
  const [data, setData] = useState<{ draft: QuizDraftRow; preview: ImportPreview } | null>(null)
  const [title, setTitle] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shown, setShown] = useState(false)
  const toast = useToast()
  useEffect(() => {
    setData(null)
    setError(null)
    setShown(false)
    if (id === null) return
    api('drafts:preview', { id })
      .then((d) => {
        setData(d)
        setTitle(d.draft.title)
      })
      .catch((e: unknown) => setError(errorMessage(e)))
  }, [id])

  const act = async (fn: () => Promise<unknown>, message: string, added: boolean): Promise<void> => {
    setBusy(true)
    try {
      await fn()
      toast(message, 'good')
      onDone(added)
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const d = data?.draft
  const p = data?.preview
  // With marks for each option, those stay hidden until the question is answered, or asked for here.
  const secret = p?.sample.some((q) => q.options.some((o) => typeof o.marks === 'number')) ?? false
  return (
    <Dialog
      open={id !== null}
      onClose={onClose}
      wide
      title="Review this draft"
      footer={
        <>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy || !d || !title.trim()}
            data-testid="draft-keep"
            onClick={() => d && void act(() => api('drafts:rename', { id: d.id, title: title.trim() }), 'Kept in Drafts.', false)}
          >
            Keep as draft
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !d || !p?.ok || !title.trim()}
            data-testid="draft-add"
            onClick={() => d && void act(() => api('drafts:approve', { id: d.id, title: title.trim() }), 'Quiz added.', true)}
          >
            Add to module
          </button>
        </>
      }
    >
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {d && p ? (
        <div className="draft-review">
          <label className="field">
            <span className="field-label">Title</span>
            <input className="input" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <p className="small muted">
            {plural(p.questionCount, 'question')}:{' '}
            {[
              `${p.singleCount} choose one`,
              `${p.multiCount} select all`,
              p.shortCount ? `${p.shortCount} short answer` : '',
              p.matchCount ? `${p.matchCount} match` : '',
              `${p.writtenCount} written`
            ]
              .filter(Boolean)
              .join(', ')}
            .{d.imageCount ? ` ${plural(d.imageCount, 'picture')}${d.mine ? '' : ` drawn by ${d.source}`}.` : ''}
            {p.topics.length ? ` Topics: ${p.topics.join(', ')}.` : ''}
            {d.note ? ` Claude’s note: ${d.note}` : ''}
          </p>
          {!p.ok ? <ErrorNote>This draft no longer passes Tally’s checks, so it can’t be added. Discard it and make it again.</ErrorNote> : null}
          <div className="draft-sample-head">
            <h3 className="settings-sub">A few of the questions</h3>
            {secret ? (
              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShown(!shown)}>
                {shown ? 'Hide answers' : 'Show answers'}
              </button>
            ) : null}
          </div>
          {secret && !shown ? <p className="field-hint">The answers and marks are hidden so you can take the quiz first.</p> : null}
          <div className="draft-sample">
            <QuizAssetsProvider assets={p.assets}>
              {p.sample.map((q) => (
                <QuestionPreview key={q.row} q={q} hideAnswers={secret && !shown} />
              ))}
            </QuizAssetsProvider>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
