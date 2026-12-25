import { useEffect, useRef, useState } from 'react'
import { CRAM_MINUTES, ROUND_SIZE } from '../../../shared/cram'
import type { CramRequest } from '../../../shared/types'
import { api, errorCode, errorMessage } from '../api'
import { go } from '../lib/router'
import { HintsToggle } from './Hints'
import { Icon } from './Icon'
import { Dialog, ErrorNote, useLoad } from './ui'

/** The module page's Cram button and its choices. */
export function CramButton({ moduleId, topics, disabled }: { moduleId: number; topics: string[]; disabled: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn btn-secondary" disabled={disabled} onClick={() => setOpen(true)} data-testid="cram">
        <Icon name="clock" size={16} /> Cram
      </button>
      {open ? <CramDialog moduleId={moduleId} declared={topics} onClose={() => setOpen(false)} /> : null}
    </>
  )
}

/** Pick a time and the first question is there; topics are for those who want them. */
function CramDialog({ moduleId, declared, onClose }: { moduleId: number; declared: string[]; onClose: () => void }) {
  const { data } = useLoad(() => api('modules:study', { id: moduleId }), [moduleId])
  const topics = data ? data.topics.filter((t) => t.questions > 0).map((t) => t.topic) : declared
  const [chosen, setChosen] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** An unfinished set in the way: which one, and the time that was picked. */
  const [clash, setClash] = useState<{ attemptId: number | null; minutes: number | null } | null>(null)
  const usual = useRef<HTMLButtonElement>(null)
  // The dialog opens on its close button; the usual choice is more use, and Enter takes it.
  useEffect(() => usual.current?.focus(), [])

  const start = async (minutes: CramRequest['minutes'], replaceInProgress = false): Promise<void> => {
    setBusy(true)
    setError(null)
    setClash(null)
    try {
      const { attemptId } = await api('cram:start', { moduleId, minutes, topics: chosen, replaceInProgress })
      go({ name: 'attempt', id: attemptId })
    } catch (e) {
      if (errorCode(e) === 'IN_PROGRESS') {
        const open = await api('attempts:inProgress').catch(() => [])
        setClash({ attemptId: open.find((a) => a.moduleId === moduleId && a.quizKind === 'bank')?.id ?? null, minutes })
      } else setError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title="How long have you got?">
      <p>Rounds of {ROUND_SIZE} questions, weakest first, with the answer after each one. What you miss comes back until you get it right.</p>
      {topics.length > 1 ? (
        <details className="cram-topics">
          <summary>{chosen.length ? `Only ${chosen.join(', ')}` : 'All topics'}</summary>
          <fieldset className="chips" data-testid="cram-topics">
            <legend className="sr-only">Topics (any of)</legend>
            {topics.map((t) => {
              const on = chosen.includes(t)
              return (
                <label key={t} className={on ? 'chip on' : 'chip'}>
                  <input type="checkbox" checked={on} onChange={() => setChosen(on ? chosen.filter((c) => c !== t) : [...chosen, t])} />
                  {t}
                </label>
              )
            })}
          </fieldset>
        </details>
      ) : null}
      <div className="cram-hints">
        <HintsToggle />
      </div>
      <div className="cram-times" role="group" aria-label="Start with">
        {CRAM_MINUTES.map((m) => (
          <button
            key={m ?? 0}
            type="button"
            ref={m === 30 ? usual : undefined}
            className="cram-time"
            disabled={busy}
            aria-label={m === null ? 'No time limit' : `${m} minutes`}
            onClick={() => void start(m)}
            data-testid={`cram-${m ?? 'none'}`}
          >
            {m === null ? (
              <span className="cram-time-none">No limit</span>
            ) : (
              <>
                <span className="cram-time-n num">{m}</span>
                <span className="small">min</span>
              </>
            )}
          </button>
        ))}
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {clash ? (
        <div className="cram-clash" role="alert" data-testid="cram-clash">
          <p>You have an unfinished practice set or cram round in this module. Starting a new one discards it, with its answers.</p>
          <div className="cram-clash-actions">
            {clash.attemptId ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={() => go({ name: 'attempt', id: clash.attemptId! })} data-testid="cram-resume">
                Go back to it
              </button>
            ) : null}
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => void start(clash.minutes, true)} data-testid="cram-replace">
              Discard it and start
            </button>
          </div>
        </div>
      ) : null}
    </Dialog>
  )
}
