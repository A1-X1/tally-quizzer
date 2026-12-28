import { CalculatorSetting, useCalculatorChoice } from '../components/calc/CalculatorSetting'
import { HintsToggle, useHints } from '../components/Hints'
import { useEffect, useState } from 'react'
import type { AiStatus, AttemptSettings, MarkingMode, QuizSettings, QuizTiming } from '../../../shared/types'
import { Bars, HBars } from '../components/Charts'
import { RichText } from '../components/RichText'
import { SCORING_HINT, SCORING_LABEL } from '../components/QuestionView'
import { api, errorCode, errorMessage } from '../api'
import { AttemptsTable } from '../components/AttemptsTable'
import { Icon } from '../components/Icon'
import { Dialog, Empty, ErrorNote, Field, Loading, Score, Segmented, Swatch, Toggle, useLoad, useToast } from '../components/ui'
import { fmtDate, fmtDuration, fmtMarks, plural } from '../lib/format'
import { go, href } from '../lib/router'
import { paceSeconds } from '../../../shared/study'

const MODES: MarkingMode[] = ['strict', 'moodle', 'custom', 'partial']
const MODE_OPTIONS = MODES.map((m) => ({ value: m, label: SCORING_LABEL[m] }))

const DEFAULTS: AttemptSettings = {
  shuffleQuestions: false,
  shuffleOptions: false,
  feedback: 'end',
  timeLimitMinutes: null,
  marking: 'strict'
}

export function QuizSetup({ id }: { id: number }) {
  const { data, error, reload } = useLoad(() => api('quizzes:detail', { id }), [id])
  const [s, setS] = useState<AttemptSettings>(DEFAULTS)
  const hints = useHints()
  const [calculator, setCalculator] = useCalculatorChoice()
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  useEffect(() => {
    api('ai:status')
      .then((st) => {
        setAiStatus(st)
        setS((x) => ({ ...x, aiMarking: st.configured && st.aiMarking }))
      })
      .catch(() => undefined)
  }, [])
  const [limitOn, setLimitOn] = useState(false)
  const [limit, setLimit] = useState(20)
  const [busy, setBusy] = useState(false)
  const [startError, setStartError] = useState<string | null>(null)
  const [renaming, setRenaming] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [editing, setEditing] = useState(false)
  const toast = useToast()
  // Start from the quiz's own settings (time limit, scoring) each time it loads.
  const quizSettings = data?.quiz.settings
  useEffect(() => {
    if (!quizSettings) return
    setS((x) => ({
      ...x,
      marking: quizSettings.scoring ?? 'strict',
      shuffleOptions: x.shuffleOptions && quizSettings.shuffleOptions,
      timeWarning: quizSettings.timeWarning,
      showPace: quizSettings.showPace
    }))
    setLimitOn(quizSettings.timeLimitMinutes !== null)
    if (quizSettings.timeLimitMinutes !== null) setLimit(quizSettings.timeLimitMinutes)
  }, [quizSettings])

  if (error) return <div className="page"><ErrorNote>{error}</ErrorNote></div>
  if (!data) return <Loading />
  const q = data.quiz
  const v = data.version
  const archived = !!q.archivedAt

  const start = async (replace: boolean): Promise<void> => {
    setBusy(true)
    setStartError(null)
    try {
      const session = await api('attempts:start', {
        quizId: q.id,
        settings: {
          ...s,
          aiMarking: !!s.aiMarking && !!aiStatus?.configured,
          timeLimitMinutes: !s.practice && limitOn ? Math.max(1, Math.min(600, Math.round(limit))) : null,
          feedback: s.practice ? 'each' : s.feedback,
          shuffleOptions: s.shuffleOptions && q.settings.shuffleOptions,
          hints: v.hintCount > 0 ? (hints ?? undefined) : false,
          calculator: calculator?.on ? calculator.model : undefined
        },
        practiceFromAttemptId: null,
        replaceInProgress: replace
      })
      go({ name: 'attempt', id: session.id })
    } catch (e) {
      if (errorCode(e) === 'IN_PROGRESS') {
        setStartError('You already have an unfinished attempt at this quiz. Resume it, or start over.')
      } else setStartError(errorMessage(e))
      setBusy(false)
    }
  }

  return (
    <div className="page quiz-setup">
      <header className="page-head">
        <div>
          <p className="eyebrow">
            <Swatch colour={data.module.colour} size={12} />
            <a href={href({ name: 'module', id: data.module.id })}>{data.module.name}</a>
            <span className="faint num">v{v.versionNo}</span>
            {archived ? <span className="tag">Archived</span> : null}
          </p>
          <h1 className="page-title">{q.title}</h1>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => setEditing(true)} data-testid="quiz-settings">
            <Icon name="settings" size={16} /> Quiz settings
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setNewTitle(q.title)
              setRenaming(true)
            }}
          >
            <Icon name="edit" size={16} /> Rename
          </button>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={async () => {
              await api('quizzes:archive', { id: q.id, archived: !archived })
              toast(archived ? 'Quiz restored.' : 'Quiz archived. Its attempts are kept.', 'good')
              reload()
            }}
          >
            <Icon name="archive" size={16} /> {archived ? 'Unarchive' : 'Archive'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => setDeleting(true)}>
            <Icon name="trash" size={16} /> Delete
          </button>
        </div>
      </header>

      <div className="setup-grid">
        <section className="setup-facts" aria-label="About this quiz">
          <dl className="facts">
            <div>
              <dt>Questions</dt>
              <dd className="num">{v.questionCount}</dd>
            </div>
            <div>
              <dt>Marks</dt>
              <dd className="num">{fmtMarks(v.totalMarks)}</dd>
            </div>
            <div>
              <dt>Choose one</dt>
              <dd className="num">{v.singleCount}</dd>
            </div>
            <div>
              <dt>{['Select all', v.shortCount ? 'Short' : '', v.matchCount ? 'Match' : '', v.writtenCount ? 'Written' : ''].filter(Boolean).join(' · ')}</dt>
              <dd className="num">{[v.multiCount, v.shortCount || null, v.matchCount || null, v.writtenCount || null].filter((x) => x !== null).join(' · ')}</dd>
            </div>
          </dl>
          <div className="best">
            <div>
              <p className="best-label">Best</p>
              <p className="best-value">
                {data.best ? <Score value={data.best.percentage} /> : <span className="faint num">—</span>}
              </p>
              <p className="faint small">
                {data.best ? `Attempt ${data.best.attemptNumber} · ${fmtDate(data.best.submittedAt)}` : 'Not attempted yet'}
              </p>
            </div>
            <div>
              <p className="best-label">Last</p>
              <p className="best-value">
                {data.last ? <Score value={data.last.percentage} /> : <span className="faint num">—</span>}
              </p>
              <p className="faint small">
                {data.last ? `Attempt ${data.last.attemptNumber} · ${fmtDate(data.last.submittedAt)}` : ''}
              </p>
            </div>
          </div>
          {v.topics.length ? (
            <p className="muted small">
              <span className="faint">Topics </span>
              {v.topics.join(' · ')}
            </p>
          ) : null}
          <p className="faint small">
            Version {v.versionNo} imported {fmtDate(v.importedAt)}
            {v.sourceFilename ? (
              <>
                {' '}from <span className="mono">{v.sourceFilename}</span>
              </>
            ) : null}
            {data.versions.length > 1 ? ` · ${data.versions.length} versions` : ''}
          </p>
                  {data.generation ? (
            <div className="generated-from" data-testid="generated-from">
              <p className="best-label">Generated by AI{data.generation.extended ? ' (extended)' : ''}</p>
              <p className="small muted">
                “{data.generation.topic.length > 120 ? `${data.generation.topic.slice(0, 117)}…` : data.generation.topic}” ·{' '}
                {data.generation.format === 'choice' ? 'multiple choice' : data.generation.format === 'written' ? 'written only' : 'mixed'} ·{' '}
                <span className="mono">{data.generation.model}</span>
              </p>
              {data.generation.materials.length ? (
                <ul aria-label="Source material">
                  {data.generation.materials.map((m, i) => (
                    <li key={i} className={m.available ? '' : m.materialId === null ? '' : 'is-gone'} title={m.filename}>
                      <Icon name="file" size={13} /> {m.label}
                      {m.materialId === null ? <span className="faint">(one-off)</span> : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="faint small">No study material; general knowledge.</p>
              )}
              {!archived ? (
                <div className="row-actions">
                  <a className="btn btn-secondary btn-sm" href={href({ name: 'upload', moduleId: data.module.id, quizId: q.id })} data-testid="regenerate">
                    <Icon name="retry" size={14} /> New version
                  </a>
                  <a className="btn btn-ghost btn-sm" href={href({ name: 'upload', moduleId: data.module.id, quizId: q.id, extend: true })} data-testid="extend">
                    <Icon name="plus" size={14} /> Add questions
                  </a>
                </div>
              ) : null}
            </div>
          ) : null}
        </section>

        <section className="setup-form" aria-labelledby="setup-h">
          <h2 id="setup-h" className="h-small">Settings for this attempt</h2>
          {q.inProgressAttemptId ? (
            <div className="resume-inline">
              <p>
                <strong>You have an unfinished attempt.</strong> Your answers so far are saved.
              </p>
              <div className="row-actions">
                <a className="btn btn-primary" href={href({ name: 'attempt', id: q.inProgressAttemptId })} data-testid="resume-here">
                  Resume <Icon name="arrowRight" size={16} />
                </a>
              </div>
            </div>
          ) : null}
          <div className="setup-options">
            <div className="setup-row">
              <span className="setup-row-label">Mode</span>
              <Segmented
                label="Mode"
                value={s.practice ? 'practice' : 'exam'}
                onChange={(x) => setS({ ...s, practice: x === 'practice' })}
                options={[
                  { value: 'exam', label: 'Exam' },
                  { value: 'practice', label: 'Practice' }
                ]}
              />
            </div>
            <p className="setup-explain muted small" data-testid="mode-explain">
              {s.practice
                ? 'No clock. Each answer, its explanation and any option feedback show straight after the question.'
                : 'As in the exam: the time limit below, if any, and your results at the end unless you choose otherwise.'}
            </p>
            {v.hintCount > 0 ? (
              <HintsToggle
                description={`${v.hintCount === v.questionCount ? 'Every question has one' : `${v.hintCount} of ${v.questionCount} questions ${v.hintCount === 1 ? 'has' : 'have'} one`}, shown only when you ask. Your mark stays the same, but a right answer with a hint doesn’t move the question towards Secure.`}
              />
            ) : (
              <div className="setup-row" data-testid="no-hints">
                <span className="setup-row-label">Hints</span>
                <span className="muted small">None in this quiz. New quizzes from Claude come with them.</span>
              </div>
            )}
            <CalculatorSetting choice={calculator} onChange={setCalculator} />
            <Toggle
              checked={s.shuffleQuestions}
              onChange={(x) => setS({ ...s, shuffleQuestions: x })}
              label="Shuffle questions"
            />
            {q.settings.shuffleOptions ? (
              <Toggle
                checked={s.shuffleOptions}
                onChange={(x) => setS({ ...s, shuffleOptions: x })}
                label="Shuffle answers"
                description="Letters follow the new order. Pinned answers, such as “None of the above”, stay put."
              />
            ) : (
              <p className="muted small">This quiz keeps its answers in order (change it in Quiz settings).</p>
            )}
            {!s.practice ? (
            <div className="setup-row">
              <span className="setup-row-label" id="fb-l">Feedback</span>
              <Segmented
                label="Feedback"
                value={s.feedback}
                onChange={(x) => setS({ ...s, feedback: x })}
                options={[
                  { value: 'end', label: 'At the end' },
                  { value: 'each', label: 'After each question' }
                ]}
              />
            </div>
            ) : null}
            <div className="setup-row setup-row-wrap">
              <span className="setup-row-label">Scoring</span>
              <Segmented label="Scoring" value={s.marking} onChange={(x) => setS({ ...s, marking: x })} options={MODE_OPTIONS} />
            </div>
            <p className="setup-explain muted small" data-testid="scoring-explain">
              {SCORING_HINT[s.marking]} Questions with their own <span className="mono">scoring</span> column keep it, and
              questions with <span className="mono">option_marks</span> use those marks.
            </p>
            {v.writtenCount > 0 && v.singleCount + v.multiCount + v.shortCount > 0 ? (
              <div className="setup-row">
                <span className="setup-row-label">Questions</span>
                <Segmented
                  label="Which questions"
                  value={s.questionTypes ?? 'all'}
                  onChange={(x) => setS({ ...s, questionTypes: x })}
                  options={[
                    { value: 'all', label: `All ${v.questionCount}` },
                    { value: 'choice', label: `${v.shortCount ? 'Marked automatically' : 'Multiple choice'} ${v.singleCount + v.multiCount + v.shortCount}` },
                    { value: 'written', label: `Written ${v.writtenCount}` }
                  ]}
                />
              </div>
            ) : null}
            {v.writtenCount > 0 && s.questionTypes !== 'choice' ? (
              <Toggle
                checked={!!s.aiMarking && !!aiStatus?.configured}
                onChange={(x) => setS({ ...s, aiMarking: x })}
                label="Mark written answers with AI"
                description={
                  aiStatus?.configured
                    ? 'Marked point by point against each mark scheme when you submit. You can change any mark.'
                    : 'Add an OpenRouter key in Settings to use this. Otherwise you mark them yourself against the scheme.'
                }
              />
            ) : null}
            {!s.practice ? (
            <div className="setup-row">
              <Toggle checked={limitOn} onChange={setLimitOn} label="Time limit" />
              {limitOn ? (
                <label className="limit-input">
                  <input
                    type="number"
                    className="input input-num mono"
                    min={1}
                    max={600}
                    value={limit}
                    onChange={(e) => setLimit(Number(e.target.value))}
                    aria-label="Time limit in minutes"
                  />
                  <span className="muted">minutes</span>
                </label>
              ) : null}
            </div>
            ) : null}
            {!s.practice && limitOn ? (
              <Toggle
                checked={s.timeWarning !== false}
                onChange={(x) => setS({ ...s, timeWarning: x })}
                label="Warn me with 15 minutes left"
                description="The attempt is submitted automatically when the time runs out."
              />
            ) : null}
            {!s.practice && limitOn ? (
              <Toggle
                checked={s.showPace === true}
                onChange={(x) => setS({ ...s, showPace: x })}
                label="Show whether I'm on pace"
                description={`Target ${fmtDuration(paceSeconds(limit, data.version.questionCount) ?? 0)} a question.`}
              />
            ) : null}
          </div>
          {startError ? (
            <ErrorNote>
              {startError}
              {q.inProgressAttemptId ? (
                <div className="row-actions">
                  <button type="button" className="btn btn-sm btn-secondary" onClick={() => start(true)}>
                    Discard it and start over
                  </button>
                </div>
              ) : null}
            </ErrorNote>
          ) : null}
          <div className="setup-start">
            <button
              type="button"
              className="btn btn-primary btn-xl"
              disabled={busy || archived}
              onClick={() => start(false)}
              data-testid="start-quiz"
            >
              {q.inProgressAttemptId ? 'Start a new attempt' : q.attemptCount ? `Start attempt ${(data.attempts.filter((a) => !a.isPractice).length) + 1}` : 'Start quiz'}
              <Icon name="arrowRight" size={20} />
            </button>
            <p className="faint small">
              Keys: <kbd>A</kbd>–<kbd>E</kbd> or <kbd>1</kbd>–<kbd>5</kbd> to answer, <kbd>Enter</kbd> next, <kbd>F</kbd> flag, <kbd>?</kbd> “I don’t know”.
            </p>
          </div>
        </section>
      </div>

      <QuizTimingSection timing={data.timing} />

      <section className="section" aria-labelledby="past-h">
        <div className="section-head">
          <h2 id="past-h">Past attempts</h2>
        </div>
        {data.attempts.length ? (
          <AttemptsTable rows={data.attempts} columns={['when', 'attempt', 'version', 'score', 'mark', 'time', 'marking']} caption="Past attempts" />
        ) : (
          <Empty title="No attempts yet." mark="clock">
            Each finished attempt is listed here with its mark, time and settings.
          </Empty>
        )}
      </section>

      <Dialog
        open={renaming}
        onClose={() => setRenaming(false)}
        title="Rename quiz"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRenaming(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!newTitle.trim()}
              onClick={async () => {
                try {
                  await api('quizzes:rename', { id: q.id, title: newTitle, description: q.description })
                  setRenaming(false)
                  reload()
                } catch (e) {
                  toast(errorMessage(e), 'bad')
                }
              }}
            >
              Save
            </button>
          </>
        }
      >
        <Field label="Title" htmlFor="rename">
          <input id="rename" className="input" value={newTitle} maxLength={200} onChange={(e) => setNewTitle(e.target.value)} />
        </Field>
      </Dialog>

      <QuizSettingsDialog
        open={editing}
        settings={q.settings}
        onClose={() => setEditing(false)}
        onSave={async (next) => {
          try {
            await api('quizzes:settings', { id: q.id, settings: next })
            setEditing(false)
            toast('Quiz settings saved.', 'good')
            reload()
          } catch (e) {
            toast(errorMessage(e), 'bad')
          }
        }}
      />

      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        title={`Delete “${q.title}”?`}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              onClick={async () => {
                await api('quizzes:delete', { id: q.id })
                toast('Quiz deleted. A backup was saved first.', 'good')
                go({ name: 'module', id: data.module.id })
              }}
            >
              Delete quiz and attempts
            </button>
          </>
        }
      >
        <p>
          All {data.versions.length > 1 ? `${data.versions.length} versions` : 'questions'} and{' '}
          {q.attemptCount === 1 ? 'the one attempt' : `${q.attemptCount} attempts`} will be removed. Tally saves a backup
          first. Archive the quiz instead to hide it and keep its history.
        </p>
      </Dialog>
    </div>
  )
}

/** The quiz's own defaults: how it is scored, its exam time limit, and whether options may move. */
function QuizSettingsDialog({
  open,
  settings,
  onClose,
  onSave
}: {
  open: boolean
  settings: QuizSettings
  onClose: () => void
  onSave: (s: QuizSettings) => void
}) {
  const [draft, setDraft] = useState<QuizSettings>(settings)
  const [limit, setLimit] = useState(settings.timeLimitMinutes ?? 120)
  useEffect(() => {
    if (open) {
      setDraft(settings)
      setLimit(settings.timeLimitMinutes ?? 120)
    }
  }, [open, settings])
  const scoring = draft.scoring ?? 'strict'
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Quiz settings"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-testid="save-quiz-settings"
            onClick={() =>
              onSave({
                ...draft,
                timeLimitMinutes: draft.timeLimitMinutes === null ? null : Math.max(1, Math.min(600, Math.round(limit) || 1))
              })
            }
          >
            Save
          </button>
        </>
      }
    >
      <p className="muted small">New attempts start with these. You can still change them for one attempt.</p>
      <Field label="Scoring" hint={SCORING_HINT[scoring]} htmlFor="qs-scoring">
        <select
          id="qs-scoring"
          className="input"
          value={scoring}
          onChange={(e) => setDraft({ ...draft, scoring: e.target.value as MarkingMode })}
        >
          {MODES.map((m) => (
            <option key={m} value={m}>
              {SCORING_LABEL[m]}
            </option>
          ))}
        </select>
      </Field>
      <div className="setup-options">
        <div className="setup-row">
          <Toggle
            checked={draft.timeLimitMinutes !== null}
            onChange={(x) => setDraft({ ...draft, timeLimitMinutes: x ? limit : null })}
            label="Exam time limit"
          />
          {draft.timeLimitMinutes !== null ? (
            <label className="limit-input">
              <input
                type="number"
                className="input input-num mono"
                min={1}
                max={600}
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                aria-label="Exam time limit in minutes"
              />
              <span className="muted">minutes</span>
            </label>
          ) : null}
        </div>
        <Toggle
          checked={draft.timeWarning}
          onChange={(x) => setDraft({ ...draft, timeWarning: x })}
          label="Warn with 15 minutes left"
        />
        <Toggle
          checked={draft.shuffleOptions}
          onChange={(x) => setDraft({ ...draft, shuffleOptions: x })}
          label="Allow shuffling answers"
          description="Off keeps every question’s answers in the CSV’s order."
        />
        <Field label="Unanswered questions" htmlFor="qs-blank">
          <select
            id="qs-blank"
            className="input"
            value={draft.warnUnanswered === null ? '' : draft.warnUnanswered ? 'warn' : 'quiet'}
            onChange={(e) => setDraft({ ...draft, warnUnanswered: e.target.value === '' ? null : e.target.value === 'warn' })}
          >
            <option value="">List them before I submit</option>
            <option value="warn">Warn before I submit (no penalty, so guess)</option>
            <option value="quiet">Don't nag (wrong answers cost marks)</option>
          </select>
        </Field>
        <Toggle checked={draft.showPace} onChange={(x) => setDraft({ ...draft, showPace: x })} label="Show whether I'm on pace" description="With a time limit, a note by the clock says whether you are ahead of the target per question." />
      </div>
    </Dialog>
  )
}

function QuizTimingSection({ timing }: { timing: QuizTiming }) {
  const [view, setView] = useState<'questions' | 'topics' | 'attempts'>('questions')
  if (timing.attempts.length === 0) return null
  const qs = timing.questions.filter((q) => q.perQuestion !== null)
  const maxSecs = Math.max(1, ...qs.map((q) => q.perQuestion ?? 0))
  return (
    <section className="section" aria-labelledby="qt-h">
      <div className="section-head">
        <h2 id="qt-h">Time and accuracy</h2>
        <div className="section-tools">
          <Segmented
            label="Breakdown"
            value={view}
            onChange={setView}
            options={[
              { value: 'questions', label: 'By question' },
              { value: 'topics', label: 'By topic' },
              { value: 'attempts', label: 'By attempt' }
            ]}
          />
        </div>
      </div>
      {view === 'questions' ? (
        <div className="table-wrap anim-enter" key="q">
          <table className="table table-dense qtime-table">
            <caption className="sr-only">Average time and accuracy for each question</caption>
            <thead>
              <tr>
                <th scope="col" className="num-col">#</th>
                <th scope="col">Question</th>
                <th scope="col">Topic</th>
                <th scope="col" className="bar-col">Average time</th>
                <th scope="col" className="num-col">Right</th>
              </tr>
            </thead>
            <tbody>
              {timing.questions.map((q, i) => (
                <tr key={q.position}>
                  <td className="num-col num faint">{q.position}</td>
                  <td className="qtime-prompt">
                    <RichText text={q.prompt.length > 120 ? `${q.prompt.slice(0, 117)}…` : q.prompt} />
                  </td>
                  <td className="muted nowrap">{q.topic ?? '—'}</td>
                  <td className="bar-col">
                    {q.perQuestion === null ? (
                      <span className="faint small">Not yet seen</span>
                    ) : (
                      <div className="qtime-bar">
                        <div className="hbar-track">
                          <span
                            className="hbar-fill tone-accent anim-grow-x"
                            style={{ width: `${Math.max(2, (q.perQuestion / maxSecs) * 100)}%`, '--i': i } as React.CSSProperties}
                          />
                        </div>
                        <span className="num">{fmtDuration(q.perQuestion)}</span>
                      </div>
                    )}
                  </td>
                  <td className="num-col">
                    <Score value={q.accuracy} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : view === 'topics' ? (
        timing.topics.length === 0 ? (
          <p className="muted">This quiz has no topic column.</p>
        ) : (
          <HBars
            key="t"
            label="Seconds per question in each topic"
            rows={timing.topics.map((t) => ({
              key: t.topic,
              label: t.topic,
              sub: `${Math.round(t.accuracy)}% right · ${fmtDuration(t.seconds)} in total`,
              value: t.perQuestion,
              display: `${t.perQuestion}s each`,
              tone: t.accuracy >= 70 ? 'good' : t.accuracy < 50 ? 'bad' : 'ink'
            }))}
          />
        )
      ) : (
        <>
          <Bars
            key="a"
            height={220}
            label="Seconds per question in each attempt"
            valueFormat={(n) => `${Math.round(n)}s`}
            bars={timing.attempts.map((a) => ({
              key: String(a.attemptNumber),
              value: a.perQuestion,
              label: `Attempt ${a.attemptNumber}: ${a.perQuestion} seconds per question, ${a.percentage}%`,
              tick: `#${a.attemptNumber}`,
              tone: 'accent',
              tip: (
                <>
                  <span className="chart-tip-score num">{a.perQuestion}s a question</span>
                  <span className="chart-tip-title">Attempt {a.attemptNumber} · {Math.round(a.percentage)}%</span>
                  <span className="chart-tip-meta">
                    {fmtDuration(a.durationSeconds)} in total · {fmtDate(a.submittedAt)}
                  </span>
                </>
              )
            }))}
          />
          <p className="viz-note">
            Seconds per question across {plural(timing.attempts.length, 'attempt')}. Getting faster while the score holds
            is a sign it’s sticking.
          </p>
        </>
      )}
    </section>
  )
}
