import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, errorMessage } from '../api'
import type { ExamCountdown } from '../../../shared/types'
import { daysText, fmtExamDate, toGoText } from '../lib/exams'
import { href } from '../lib/router'
import { ErrorNote, Swatch, useLoad, useToast } from './ui'

// Exam dates: how long is left and how much is left to learn. Only information: Tally never plans
// or holds anything back because of a date.

/** Load again when the window comes back to the front: a new day may have started, or Claude added a quiz. */
export function useReloadOnFocus(reload: () => void): void {
  const latest = useRef(reload)
  latest.current = reload
  useEffect(() => {
    const again = (): void => latest.current()
    window.addEventListener('focus', again)
    return () => window.removeEventListener('focus', again)
  }, [])
}

/** Today as the date input writes it, YYYY-MM-DD in local time. */
function localToday(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** The exam countdown on a module page: set the date, days left, what is still to go. */
export function ExamPanel({ moduleId, archived }: { moduleId: number; archived: boolean }) {
  const { data: exam, error, reload } = useLoad(() => api('exams:get', { moduleId }).then((e) => ({ e })), [moduleId])
  const [editing, setEditing] = useState(false)
  const opener = useRef<HTMLButtonElement>(null)
  // Closing the form puts the focus back on the button that opened it.
  const returnFocus = useRef(false)
  const toast = useToast()
  useReloadOnFocus(reload)
  useEffect(() => {
    if (!editing && returnFocus.current) {
      returnFocus.current = false
      opener.current?.focus()
    }
  }, [editing, exam])

  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!exam) return null
  const e = exam.e
  if (archived && !e) return null

  const close = (changed: boolean): void => {
    returnFocus.current = true
    setEditing(false)
    if (changed) reload()
  }
  const remove = async (): Promise<void> => {
    try {
      await api('exams:set', { moduleId, date: null })
      toast('Exam date removed.', 'good')
      close(true)
    } catch (err) {
      toast(errorMessage(err), 'bad')
    }
  }

  return (
    <section className="section exam" aria-labelledby="ex-h" data-testid="exam-panel">
      <h2 id="ex-h" className="h-small">
        Exam
      </h2>
      {editing ? (
        <ExamForm moduleId={moduleId} date={e?.date ?? ''} onClose={close} />
      ) : (
        <>
          <div className="exam-text">
            {!e ? (
              <p className="muted">Set the date to see how long is left and how much you still have to learn.</p>
            ) : e.daysLeft < 0 ? (
              <p>This exam was on {fmtExamDate(e.date)}.</p>
            ) : (
              <>
                <p>
                  <strong className="exam-days" data-testid="exam-days">
                    {daysText(e.daysLeft)}
                  </strong>{' '}
                  <span className="muted">{fmtExamDate(e.date)}</span>
                </p>
                <p className="muted" data-testid="exam-to-go">
                  {toGoText(e)}
                </p>
              </>
            )}
          </div>
          {!archived ? (
            <div className="exam-actions">
              {e ? (
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void remove()} aria-label="Remove the exam date">
                  Remove
                </button>
              ) : null}
              <button type="button" ref={opener} className="btn btn-secondary btn-sm" onClick={() => setEditing(true)} data-testid="edit-exam">
                {e ? 'Change date' : 'Set exam date'}
              </button>
            </div>
          ) : null}
        </>
      )}
    </section>
  )
}

function ExamForm({ moduleId, date, onClose }: { moduleId: number; date: string; onClose: (changed: boolean) => void }) {
  const [value, setValue] = useState(date)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => input.current?.focus(), [])

  const save = async (ev: FormEvent): Promise<void> => {
    ev.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await api('exams:set', { moduleId, date: value })
      onClose(true)
    } catch (err) {
      setError(errorMessage(err))
      setBusy(false)
      input.current?.focus()
    }
  }

  return (
    <form
      className="exam-form"
      noValidate // Tally says what is wrong itself.
      onSubmit={(ev) => void save(ev)}
      onKeyDown={(ev) => {
        if (ev.key === 'Escape') onClose(false)
      }}
    >
      <label htmlFor="exam-date">Exam date</label>
      <input
        id="exam-date"
        ref={input}
        className="input input-sm"
        type="date"
        min={localToday()}
        max="9999-12-31" // Without it the year takes six digits.
        value={value}
        onChange={(ev) => {
          setValue(ev.target.value)
          setError(null)
        }}
        aria-invalid={!!error}
        aria-describedby={error ? 'exam-error' : undefined}
      />
      <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>
        Save
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => onClose(false)}>
        Cancel
      </button>
      {error ? (
        <p className="exam-error bad" id="exam-error" role="alert">
          {error}
        </p>
      ) : null}
    </form>
  )
}

/** The dashboard's list of coming exams. */
export function ExamList() {
  const { data, reload } = useLoad(() => api('exams:list'), [])
  useReloadOnFocus(reload)
  if (!data?.length) return null
  return (
    <section className="section coming-exams" aria-labelledby="exl-h" data-testid="exam-list">
      <div className="section-head">
        <h2 id="exl-h">Coming exams</h2>
      </div>
      <ul className="exam-list">
        {data.map((e: ExamCountdown) => (
          <li key={e.moduleId}>
            <span className="exam-module">
              <Swatch colour={e.moduleColour} />
              <a href={href({ name: 'module', id: e.moduleId })}>{e.moduleName}</a>
            </span>
            <span className="exam-when">
              <strong>{daysText(e.daysLeft)}</strong> <span className="muted">{fmtExamDate(e.date)}</span>
            </span>
            <span className="muted exam-togo">{toGoText(e)}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}
