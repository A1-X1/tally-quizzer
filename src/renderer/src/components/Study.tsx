import { useState } from 'react'
import { api, errorCode, errorMessage } from '../api'
import type { ModuleRow, SetKind, StartSetRequest, StudyOverview } from '../../../shared/types'
import { Dialog, ErrorNote, Field, Score, Segmented, Toggle, useLoad, useToast } from './ui'
import { useReloadOnFocus } from './Exams'
import { Icon } from './Icon'
import { plural } from '../lib/format'
import { go } from '../lib/router'

// Studying a module: how well its questions are known, its topics, mistakes to redo,
// traps that keep catching you, and practice sets drawn from all its quizzes.

/** Start a set; offers to start over when one is already open. */
export function useStartSet(): { start: (req: Omit<StartSetRequest, 'replaceInProgress'>, replace?: boolean) => Promise<void>; busy: boolean; error: string | null; clash: (() => void) | null } {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [clash, setClash] = useState<(() => void) | null>(null)
  const start = async (req: Omit<StartSetRequest, 'replaceInProgress'>, replace = false): Promise<void> => {
    setBusy(true)
    setError(null)
    setClash(null)
    try {
      const s = await api('attempts:startSet', { ...req, replaceInProgress: replace })
      go({ name: 'attempt', id: s.id })
    } catch (e) {
      if (errorCode(e) === 'IN_PROGRESS') {
        setError('You have an unfinished practice set in this module. Finish it from the dashboard, or start this one instead.')
        setClash(() => () => void start(req, true))
      } else setError(errorMessage(e))
      setBusy(false)
    }
  }
  return { start, busy, error, clash }
}

/** The most questions a set can have. */
const MAX_SET = 200
/** How many questions Weakest first can ask, besides all of them. */
const WEAKEST_COUNTS = [10, 20, 40]
export const DEFAULT_WEAKEST = 20

export const base = (moduleId: number, kind: SetKind): Omit<StartSetRequest, 'replaceInProgress'> => ({
  moduleId,
  quizId: null,
  kind,
  count: MAX_SET,
  topics: [],
  sources: [],
  traps: [],
  weightWeak: false,
  practice: true,
  showPace: false
})

export const BANDS = [
  { key: 'weak', label: 'Weak', hint: 'Wrong last time, or not right yet' },
  { key: 'learning', label: 'Learning', hint: 'Right once or twice, but not secure yet' },
  { key: 'secure', label: 'Secure', hint: 'Right three times without a wrong answer since' },
  { key: 'unseen', label: 'Not seen', hint: 'Not answered yet' }
] as const

/** How well the module's questions are known: a bar in four parts, with each count named below. */
function StrengthBar({ strength }: { strength: StudyOverview['strength'] }) {
  return (
    <div className="strength" data-testid="strength">
      <div className="strength-bar" aria-hidden="true">
        {BANDS.map((b) => (strength[b.key] ? <span key={b.key} className={`strength-${b.key}`} style={{ flexGrow: strength[b.key] }} /> : null))}
      </div>
      <ul className="strength-key" aria-label="How well you know this module's questions">
        {BANDS.map((b) => (
          <li key={b.key} title={b.hint} data-testid={`strength-${b.key}`}>
            <span className={`strength-dot strength-${b.key}`} aria-hidden="true" />
            <span>{b.label}</span> <strong className="num">{strength[b.key]}</strong>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function StudySection({ module: m, onChanged }: { module: ModuleRow; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => api('modules:study', { id: m.id }), [m.id])
  useReloadOnFocus(reload)
  const { data: hints } = useLoad(() => api('settings:getHints'), [])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [setOpen, setSetOpen] = useState(false)
  const [picked, setWeakestCount] = useState(DEFAULT_WEAKEST)
  const run = useStartSet()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return null
  const archived = !!m.archivedAt
  // A module with fewer questions than the number picked is asked whole.
  const weakestCount = picked < data.questions ? picked : MAX_SET

  return (
    <section className="section study" aria-labelledby="st-h" data-testid="study">
      <div className="section-head">
        <h2 id="st-h">Study</h2>
        <div className="section-tools">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSettingsOpen(true)} data-testid="module-settings">
            <Icon name="settings" size={16} /> Module settings
          </button>
        </div>
      </div>

      {data.questions === 0 ? (
        <p className="muted small">Add a quiz to this module to build practice sets from it.</p>
      ) : (
        <>
          <StrengthBar strength={data.strength} />
          <div className="study-actions">
            <div className="study-card">
              <span className="study-num num" data-testid="to-secure-count">{data.questions - data.strength.secure}</span>
              <span className="study-what">not secure yet</span>
              <div className="study-weakest">
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={archived || run.busy}
                  onClick={() => void run.start({ ...base(m.id, 'review'), count: weakestCount })}
                  data-testid="start-review"
                >
                  Weakest first
                </button>
                {data.questions > WEAKEST_COUNTS[0] ? (
                  <select
                    className="input input-sm"
                    aria-label="How many questions"
                    value={weakestCount}
                    onChange={(e) => setWeakestCount(Number(e.target.value))}
                    data-testid="weakest-count"
                  >
                    {WEAKEST_COUNTS.filter((n) => n < data.questions).map((n) => (
                      <option key={n} value={n}>
                        Ask {n}
                      </option>
                    ))}
                    <option value={MAX_SET}>{data.questions > MAX_SET ? `Ask ${MAX_SET}` : `Ask all ${data.questions}`}</option>
                  </select>
                ) : null}
              </div>
            </div>
            <div className="study-card">
              <span className="study-num num" data-testid="mistake-count">{data.mistakes}</span>
              <span className="study-what">{data.mistakes === 1 ? 'mistake' : 'mistakes'} to redo</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={archived || run.busy || data.mistakes === 0}
                onClick={() => void run.start(base(m.id, 'mistakes'))}
                data-testid="start-mistakes"
              >
                Redo my mistakes
              </button>
            </div>
            <div className="study-card">
              <span className="study-num num">{data.questions}</span>
              <span className="study-what">
                {data.questions === 1 ? 'question' : 'questions'} in the bank, {data.seen} answered
              </span>
              <button type="button" className="btn btn-primary btn-sm" disabled={archived || run.busy} onClick={() => setSetOpen(true)} data-testid="generate-set">
                Generate a set
              </button>
            </div>
          </div>
          {run.error ? (
            <div className="study-error">
              <ErrorNote>{run.error}</ErrorNote>
              {run.clash ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={run.clash}>
                  Start this one instead
                </button>
              ) : null}
            </div>
          ) : null}
          <p className="viz-note">
            Weakest first starts with the questions you get wrong, then ones you haven't seen, then ones you know. Every question is there whenever you want it. A right answer moves a
            question up a step, and three steps make it secure; a wrong one, or “I don’t know”, takes it back to weak.
            {hints ? ' A right answer with a hint leaves it where it was.' : ''}
          </p>

          <div className="split">
            <div>
              <h3 className="h-small">Topics</h3>
              {data.topics.length ? (
                <ol className="rank" data-testid="study-topics">
                  {data.topics.map((t) => (
                    <li key={t.topic}>
                      <span>
                        {t.topic} <span className="faint small">{plural(t.questions, 'question')}</span>
                      </span>
                      <Score value={t.percentage} />
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted small">No topics yet. Add a topic column to your CSV, or a topic list in Module settings.</p>
              )}
            </div>
            <div>
              <h3 className="h-small">Traps that catch you</h3>
              {data.traps.length ? (
                <ol className="rank" data-testid="study-traps">
                  {data.traps.slice(0, 8).map((t) => (
                    <li key={t.trap}>
                      <span>{t.trap}</span>
                      <span className="num bad nowrap">{plural(t.total, 'time')}</span>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="muted small">
                  {data.trapTags.length ? 'None yet: no wrong answers on questions with traps.' : 'Tag questions with a traps column to see which mistakes you keep making.'}
                </p>
              )}
            </div>
          </div>
        </>
      )}

      {settingsOpen ? (
        <ModuleSettingsDialog
          module={m}
          found={data.topics.map((t) => t.topic)}
          onClose={() => setSettingsOpen(false)}
          onSaved={() => {
            setSettingsOpen(false)
            onChanged()
            reload()
          }}
        />
      ) : null}
      {setOpen ? <GenerateSetDialog module={m} study={data} onClose={() => setSetOpen(false)} /> : null}
    </section>
  )
}

function ModuleSettingsDialog({ module: m, found, onClose, onSaved }: { module: ModuleRow; found: string[]; onClose: () => void; onSaved: () => void }) {
  const [topics, setTopics] = useState((m.settings.topics.length ? m.settings.topics : []).join('\n'))
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()
  const save = async (): Promise<void> => {
    try {
      await api('modules:settings', {
        id: m.id,
        settings: {
          topics: topics
            .split(/\n|;/)
            .map((t) => t.trim())
            .filter(Boolean)
        }
      })
      toast('Module settings saved.', 'good')
      onSaved()
    } catch (e) {
      setError(errorMessage(e))
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`${m.name} settings`}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" onClick={save} data-testid="save-module-settings">
            Save
          </button>
        </>
      }
    >
      <Field
        label="Topics"
        htmlFor="ms-topics"
        hint="One a line. Statistics and practice sets use these; an import warns about a topic that isn't listed. Leave empty to take topics from the quizzes."
      >
        <textarea id="ms-topics" className="input" rows={6} value={topics} onChange={(e) => setTopics(e.target.value)} placeholder={found.slice(0, 6).join('\n')} />
      </Field>
      {found.length && !topics.trim() ? (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTopics(found.join('\n'))}>
          Use the topics in this module's quizzes
        </button>
      ) : null}
      {error ? <ErrorNote>{error}</ErrorNote> : null}
    </Dialog>
  )
}

function Chips({ label, all, chosen, onChange, testid }: { label: string; all: string[]; chosen: string[]; onChange: (v: string[]) => void; testid: string }) {
  if (all.length === 0) return null
  return (
    <fieldset className="chips" data-testid={testid}>
      <legend className="field-label">{label}</legend>
      {all.map((x) => {
        const on = chosen.includes(x)
        return (
          <label key={x} className={on ? 'chip on' : 'chip'}>
            <input type="checkbox" checked={on} onChange={() => onChange(on ? chosen.filter((c) => c !== x) : [...chosen, x])} />
            {x}
          </label>
        )
      })}
    </fieldset>
  )
}

function GenerateSetDialog({ module: m, study, onClose }: { module: ModuleRow; study: StudyOverview; onClose: () => void }) {
  const [count, setCount] = useState(Math.min(study.questions, 10))
  const [topics, setTopics] = useState<string[]>([])
  const [sources, setSources] = useState<string[]>([])
  const [traps, setTraps] = useState<string[]>([])
  const [weightWeak, setWeightWeak] = useState(false)
  const [mode, setMode] = useState<'exam' | 'practice'>('exam')
  const run = useStartSet()
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Generate a practice set"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          {run.clash ? (
            <button type="button" className="btn btn-secondary" onClick={run.clash}>
              Start this one instead
            </button>
          ) : null}
          <button
            type="button"
            className="btn btn-primary"
            disabled={run.busy || count < 1}
            onClick={() => void run.start({ ...base(m.id, 'bank'), count, topics, sources, traps, weightWeak, practice: mode === 'practice', showPace: false })}
            data-testid="start-set"
          >
            Start
          </button>
        </>
      }
    >
      <p className="muted small">
        Questions from every quiz in {m.name}, each once. Questions that share a stem come together, so a set can run a question or two over.
      </p>
      <Field label="Questions" htmlFor="set-count">
        <input
          id="set-count"
          className="input input-narrow num"
          type="number"
          min={1}
          max={MAX_SET}
          value={count}
          onChange={(e) => setCount(Math.max(1, Math.min(MAX_SET, Math.round(Number(e.target.value) || 1))))}
        />
      </Field>
      <Chips label="Topics (any of)" all={study.topics.filter((t) => t.questions > 0).map((t) => t.topic)} chosen={topics} onChange={setTopics} testid="set-topics" />
      <Chips label="Sources (any of)" all={study.sources} chosen={sources} onChange={setSources} testid="set-sources" />
      <Chips label="Traps (any of)" all={study.trapTags} chosen={traps} onChange={setTraps} testid="set-traps" />
      <Toggle checked={weightWeak} onChange={setWeightWeak} label="More from my weak topics" description="Topics you score lowest in are picked up to three times as often." />
      <div className="setup-row">
        <Segmented
          label="Mode"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'exam', label: 'Exam' },
            { value: 'practice', label: 'Practice' }
          ]}
        />
        <span className="muted small">
          {mode === 'practice'
            ? 'No clock; see each answer straight away.'
            : 'Untimed; see your score and answers at the end.'}
        </span>
      </div>
      {run.error ? <ErrorNote>{run.error}</ErrorNote> : null}
    </Dialog>
  )
}
