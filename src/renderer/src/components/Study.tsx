import { useState } from 'react'
import { api, errorCode, errorMessage } from '../api'
import { PRESETS, PRESET_IDS, type PresetId } from '../../../shared/presets'
import type { ModuleRow, SetKind, StartSetRequest, StudyOverview } from '../../../shared/types'
import { Dialog, ErrorNote, Field, Score, Segmented, Toggle, useLoad, useToast } from './ui'
import { Icon } from './Icon'
import { plural } from '../lib/format'
import { go } from '../lib/router'

// Studying a module: its exam preset and topics, what is due for review, mistakes to redo,
// traps that keep catching you, and practice sets drawn from all its quizzes.

export function presetLabel(id: PresetId | null): string {
  return id ? `${id} preset` : 'No preset'
}

/** Start a set; offers to start over when one is already open. */
function useStartSet(): { start: (req: Omit<StartSetRequest, 'replaceInProgress'>, replace?: boolean) => Promise<void>; busy: boolean; error: string | null; clash: (() => void) | null } {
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

const base = (moduleId: number, kind: SetKind): Omit<StartSetRequest, 'replaceInProgress'> => ({
  moduleId,
  quizId: null,
  kind,
  count: 200,
  topics: [],
  sources: [],
  traps: [],
  weightWeak: false,
  practice: true,
  showPace: false
})

export function StudySection({ module: m, onChanged }: { module: ModuleRow; onChanged: () => void }) {
  const { data, error, reload } = useLoad(() => api('modules:study', { id: m.id }), [m.id])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [setOpen, setSetOpen] = useState(false)
  const run = useStartSet()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (!data) return null
  const archived = !!m.archivedAt
  const preset = m.settings.preset

  return (
    <section className="section study" aria-labelledby="st-h" data-testid="study">
      <div className="section-head">
        <h2 id="st-h">Study</h2>
        <div className="section-tools">
          <span className="tag" data-testid="module-preset">{presetLabel(preset)}</span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSettingsOpen(true)} data-testid="module-settings">
            <Icon name="settings" size={16} /> Module settings
          </button>
        </div>
      </div>
      {preset ? <p className="muted small study-preset">{PRESETS[preset].summary}</p> : null}

      {data.questions === 0 ? (
        <p className="muted small">Add a quiz to this module to build practice sets from it.</p>
      ) : (
        <>
          <div className="study-actions">
            <div className="study-card">
              <span className="study-num num" data-testid="due-count">{data.due}</span>
              <span className="study-what">due for review</span>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={archived || run.busy || data.due === 0}
                onClick={() => void run.start(base(m.id, 'review'))}
                data-testid="start-review"
              >
                Review due
              </button>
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
            Review brings back each question you have answered: a day after a first right answer, then after 3, 7, 14, 30 and 60 days; a wrong answer brings it back at once.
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
  const [preset, setPreset] = useState<PresetId | ''>(m.settings.preset ?? '')
  const [topics, setTopics] = useState((m.settings.topics.length ? m.settings.topics : []).join('\n'))
  const [error, setError] = useState<string | null>(null)
  const toast = useToast()
  const save = async (): Promise<void> => {
    try {
      await api('modules:settings', {
        id: m.id,
        settings: {
          preset: preset || null,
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
        label="Exam preset"
        htmlFor="ms-preset"
        hint="Quizzes imported into this module are checked against it and set up like the exam. Practice sets use its scoring and pace."
      >
        <select id="ms-preset" className="select" value={preset} onChange={(e) => setPreset(e.target.value as PresetId | '')}>
          <option value="">None</option>
          {PRESET_IDS.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </Field>
      {preset ? <p className="muted small">{PRESETS[preset].summary}</p> : null}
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
  const preset = m.settings.preset ? PRESETS[m.settings.preset] : null
  const [count, setCount] = useState(Math.min(study.questions, preset?.questionCount ?? 10))
  const [topics, setTopics] = useState<string[]>([])
  const [sources, setSources] = useState<string[]>([])
  const [traps, setTraps] = useState<string[]>([])
  const [weightWeak, setWeightWeak] = useState(false)
  const [mode, setMode] = useState<'exam' | 'practice'>('exam')
  const [showPace, setShowPace] = useState(false)
  const run = useStartSet()
  const pace = preset ? Math.round(((preset.timeLimitMinutes * 60) / (preset.questionCount ?? Math.max(1, count))) / 6) / 10 : null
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
            onClick={() => void run.start({ ...base(m.id, 'bank'), count, topics, sources, traps, weightWeak, practice: mode === 'practice', showPace })}
            data-testid="start-set"
          >
            Start
          </button>
        </>
      }
    >
      <p className="muted small">
        Questions from every quiz in {m.name}, each once. Questions that share a stem come together, so a set can run a question or two over.
        {preset ? ` Scored like ${preset.name}.` : ''}
      </p>
      <Field label="Questions" htmlFor="set-count">
        <input
          id="set-count"
          className="input input-narrow num"
          type="number"
          min={1}
          max={200}
          value={count}
          onChange={(e) => setCount(Math.max(1, Math.min(200, Math.round(Number(e.target.value) || 1))))}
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
            : pace
              ? `Timed at the ${preset!.name} pace: ${pace} minutes a question.`
              : 'Untimed: set a preset in Module settings to time sets like the exam.'}
        </span>
      </div>
      {mode === 'exam' && pace ? (
        <Toggle checked={showPace} onChange={setShowPace} label="Show whether I'm on pace" description="A note by the clock says whether you are ahead of or behind the exam pace." />
      ) : null}
      {run.error ? <ErrorNote>{run.error}</ErrorNote> : null}
    </Dialog>
  )
}
