import { CramButton } from '../components/CramButton'
import { ExamPanel } from '../components/Exams'
import { TopicMap } from '../components/TopicMap'
import { StudyPacksSection } from '../components/StudyPacks'
import { TopicPacksSection } from '../components/TopicPacks'
import { useState } from 'react'
import { api, errorMessage } from '../api'
import { AttemptsTable } from '../components/AttemptsTable'
import { Icon } from '../components/Icon'
import { LineChart } from '../components/LineChart'
import { HBars } from '../components/Charts'
import { MaterialsSection } from '../components/Materials'
import { ClaudeButton } from '../components/Claude'
import { DraftsSection } from '../components/Drafts'
import { MakeQuizDialog } from '../components/MakeQuiz'
import { ModuleDialog } from '../components/ModuleForm'
import { RichText } from '../components/RichText'
import { StudySection } from '../components/Study'
import { Dialog, Empty, ErrorNote, Field, Loading, Score, Toggle, Trend, useLoad, useToast } from '../components/ui'
import { fmtNumber, fmtPct, fmtRelative, fmtRelativeInline, plural } from '../lib/format'
import { go, href } from '../lib/router'
import type { ModuleDetail } from '../../../shared/types'

export function ModulePage({ id }: { id: number }) {
  const { data, error, reload } = useLoad(() => api('modules:detail', { id }), [id])
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [showArchivedQuizzes, setShowArchivedQuizzes] = useState(false)
  const [busy, setBusy] = useState(false)
  const [making, setMaking] = useState(false)
  const [packAsks, setPackAsks] = useState(0)
  const [topicAsks, setTopicAsks] = useState(0)
  const toast = useToast()

  if (error) return <div className="page"><ErrorNote>{error}</ErrorNote></div>
  if (!data) return <Loading />
  const m = data.module
  const quizzes = data.quizzes.filter((q) => showArchivedQuizzes || !q.archivedAt)
  const archivedCount = data.quizzes.filter((q) => q.archivedAt).length

  const archive = async (): Promise<void> => {
    await api('modules:archive', { id: m.id, archived: !m.archivedAt })
    toast(m.archivedAt ? `${m.name} is back in your modules.` : `${m.name} archived. Its data is kept.`, 'good')
    reload()
  }

  const remove = async (): Promise<void> => {
    setBusy(true)
    try {
      await api('modules:delete', { id: m.id, confirmName: confirm })
      toast(`${m.name} deleted. A backup was saved first.`, 'good')
      go({ name: 'modules' })
    } catch (e) {
      toast(errorMessage(e), 'bad')
      setBusy(false)
    }
  }

  return (
    <div className="page">
      <header className="page-head module-head" style={{ borderBottomColor: `var(--mod-${m.colour})` }}>
        <div className="module-head-text">
          <p className="muted">
            <a href={href({ name: 'modules' })}>Modules</a>
            {m.archivedAt ? <span className="tag">Archived</span> : null}
          </p>
          <h1 className="page-title">{m.name}</h1>
          <p className="module-meta">
            {[m.code, m.description?.replace(/[.\s]+$/, '')].filter(Boolean).join('. ')}
            {m.code || m.description ? '. ' : ''}
            {plural(m.quizCount, 'quiz', 'quizzes')}, {plural(m.attemptCount, 'attempt')}
            {m.average !== null ? `, ${fmtPct(m.average)} average` : ''}.
          </p>
        </div>
        <div className="page-actions">
          <button type="button" className="btn btn-ghost btn-sm" onClick={archive}>
            <Icon name="archive" size={16} /> {m.archivedAt ? 'Unarchive' : 'Archive'}
          </button>
          <button type="button" className="btn btn-ghost btn-sm btn-danger" onClick={() => setDeleting(true)}>
            <Icon name="trash" size={16} /> Delete
          </button>
          <button type="button" className="btn btn-secondary" onClick={() => setEditing(true)}>
            Edit module
          </button>
          <CramButton moduleId={m.id} topics={m.settings.topics} disabled={!!m.archivedAt || m.quizCount === 0} />
          {!m.archivedAt ? (
            <a className="btn btn-primary" href={href({ name: 'upload', moduleId: m.id })}>
              New quiz
            </a>
          ) : null}
        </div>
      </header>

      <dl className="stat-strip stat-strip-wide">
        <div>
          <dt>Quizzes</dt>
          <dd className="num">{m.quizCount}</dd>
        </div>
        <div>
          <dt>Attempts</dt>
          <dd className="num">{fmtNumber(m.attemptCount)}</dd>
        </div>
        <div>
          <dt>Average</dt>
          <dd><Score value={m.average} /></dd>
        </div>
        <div>
          <dt>Latest</dt>
          <dd><Score value={m.latest} /></dd>
        </div>
        <div>
          <dt>Trend</dt>
          <dd><Trend value={m.trend} /></dd>
        </div>
        <div>
          <dt>Last studied</dt>
          <dd>{fmtRelative(m.lastStudied)}</dd>
        </div>
      </dl>

      <ExamPanel moduleId={m.id} archived={!!m.archivedAt} />

      <section className="section" aria-labelledby="q-h" data-testid="quizzes">
        <div className="section-head">
          <h2 id="q-h">Quizzes</h2>
          <div className="section-tools">
            {archivedCount > 0 ? <Toggle checked={showArchivedQuizzes} onChange={setShowArchivedQuizzes} label={`Show ${archivedCount} archived`} /> : null}
            {!m.archivedAt && data.quizzes.length > 0 ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setPackAsks((n) => n + 1)}>
                <Icon name="file" size={14} /> Make a study pack
              </button>
            ) : null}
            {!m.archivedAt && data.quizzes.length > 0 ? (
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTopicAsks((n) => n + 1)}>
                <Icon name="file" size={14} /> Create topic explanation
              </button>
            ) : null}
            {!m.archivedAt ? (
              <ClaudeButton small testId="make-quiz" onClick={() => setMaking(true)}>
                Make with Claude
              </ClaudeButton>
            ) : null}
          </div>
        </div>
        {quizzes.length === 0 ? (
          <Empty
            title="No quizzes in this module yet."
            mark="file"
            action={
              !m.archivedAt ? (
                <a className="btn btn-secondary" href={href({ name: 'upload', moduleId: m.id })}>
                  Create a quiz
                </a>
              ) : undefined
            }
          >
            Create a quiz of questions on this subject. <a href={href({ name: 'help', section: 'csv' })}>See the format.</a>
          </Empty>
        ) : (
          <ul className="quiz-cards">
            {quizzes.map((q) => (
              <li key={q.id}>
                <a className={q.archivedAt ? 'quiz-card is-archived' : 'quiz-card'} href={href({ name: 'quiz', id: q.id })}>
                  <span className="quiz-card-title">
                    {q.title}
                    <span className="faint num quiz-v">v{q.versionNo}</span>
                  </span>
                  <span className="quiz-card-meta">
                    {plural(q.questionCount, 'question')}, {q.attemptCount === 0 ? 'not taken yet' : `${plural(q.attemptCount, 'attempt')}, last ${fmtRelativeInline(q.lastAttempted)}`}
                  </span>
                  <span className="quiz-card-foot">
                    <span className="quiz-card-tags">
                      {q.inProgressAttemptId ? <span className="tag tag-live">Unfinished</span> : null}
                      {q.archivedAt ? <span className="tag">Archived</span> : null}
                    </span>
                    {q.best !== null ? (
                      <span className="quiz-card-best">
                        <span className="faint">Best</span> <Score value={q.best} />
                      </span>
                    ) : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!m.archivedAt ? <DraftsSection moduleId={m.id} onAdded={reload} /> : null}

      <TopicMap moduleId={m.id} archived={!!m.archivedAt} />

      <StudySection module={m} onChanged={reload} />

      <StudyPacksSection moduleId={m.id} archived={!!m.archivedAt} asked={packAsks} />

      <TopicPacksSection moduleId={m.id} archived={!!m.archivedAt} asked={topicAsks} />

      <MaterialsSection moduleId={m.id} archived={!!m.archivedAt} />

      <section className="section" aria-labelledby="t-h">
        <div className="section-head">
          <h2 id="t-h">Performance</h2>
        </div>
        {data.series.length > 0 ? (
          <LineChart points={data.series} height={260} label={`Scores in ${m.name} over time`} onOpen={(aid) => go({ name: 'result', id: aid })} />
        ) : (
          <Empty title="No finished attempts in this module." mark="clock">
            Your scores will be plotted here.
          </Empty>
        )}
      </section>

      <div className="split split-3">
        <section className="section" aria-labelledby="wq-h">
          <div className="section-head">
            <h2 id="wq-h" className="h-small">Weakest quizzes</h2>
          </div>
          {data.weakestQuizzes.length ? (
            <ol className="rank">
              {data.weakestQuizzes.map((q) => (
                <li key={q.id}>
                  <a href={href({ name: 'quiz', id: q.id })}>{q.title}</a>
                  <Score value={q.average} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">Take a quiz to see which ones score lowest.</p>
          )}
        </section>
        <section className="section" aria-labelledby="wt-h">
          <div className="section-head">
            <h2 id="wt-h" className="h-small">Weakest topics</h2>
          </div>
          {data.topics.length ? (
            <ol className="rank">
              {data.topics.slice(0, 5).map((t) => (
                <li key={t.topic}>
                  <span>{t.topic}</span>
                  <Score value={t.percentage} />
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">Add a topic column to your CSV to see topic scores.</p>
          )}
        </section>
        <section className="section" aria-labelledby="wqs-h">
          <div className="section-head">
            <h2 id="wqs-h" className="h-small">Most-missed questions</h2>
          </div>
          {data.missed.length ? (
            <ol className="rank rank-questions">
              {data.missed.slice(0, 5).map((q, i) => (
                <li key={i}>
                  <RichText text={q.prompt.length > 110 ? `${q.prompt.slice(0, 107)}…` : q.prompt} />
                  <span className="num bad nowrap">
                    {q.missed}/{q.seen}
                  </span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">Nothing missed yet.</p>
          )}
        </section>
      </div>

      {data.topicProgress ? <TopicProgress progress={data.topicProgress} /> : null}

      {data.topicTime.length ? (
        <section className="section" aria-labelledby="tt-h">
          <div className="section-head">
            <h2 id="tt-h">Time by topic</h2>
          </div>
          <HBars
            label={`Seconds per question in each topic of ${m.name}`}
            rows={data.topicTime.map((t) => ({
              key: t.topic,
              label: t.topic,
              sub: `${Math.round(t.accuracy)}% right · ${t.answered} answered`,
              value: t.perQuestion,
              display: `${t.perQuestion}s each`,
              tone: t.accuracy >= 70 ? 'good' : t.accuracy < 50 ? 'bad' : 'ink'
            }))}
          />
          <p className="viz-note">Average active seconds per question. Long bars in red are where time goes without paying off.</p>
        </section>
      ) : null}

      <section className="section" aria-labelledby="a-h">
        <div className="section-head">
          <h2 id="a-h">Attempts</h2>
          <div className="section-tools">
            <a className="btn btn-ghost btn-sm" href={href({ name: 'history', moduleId: m.id, quizId: null })}>
              Filter in History <Icon name="arrowRight" size={16} />
            </a>
          </div>
        </div>
        {data.attempts.length ? (
          <AttemptsTable rows={data.attempts} columns={['when', 'quiz', 'version', 'attempt', 'score', 'mark', 'time']} caption={`Attempts in ${m.name}`} />
        ) : (
          <Empty title="No attempts yet." mark="clock" />
        )}
      </section>

      {making ? <MakeQuizDialog moduleId={m.id} moduleName={m.name} onClose={() => setMaking(false)} /> : null}

      {editing ? (
        <ModuleDialog
          open
          existing={m}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false)
            toast('Module saved.', 'good')
            reload()
          }}
        />
      ) : null}

      <Dialog
        open={deleting}
        onClose={() => {
          setDeleting(false)
          setConfirm('')
        }}
        title={`Delete ${m.name}?`}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setDeleting(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger-solid" disabled={confirm.trim() !== m.name || busy} onClick={remove}>
              Delete permanently
            </button>
          </>
        }
      >
        <p>
          This removes the module, its {m.quizCount === 1 ? 'quiz' : `${m.quizCount} quizzes`} and{' '}
          {m.attemptCount === 1 ? 'one attempt' : `all ${m.attemptCount} attempts`}. Tally saves a backup first, but
          the module will disappear from the app. To keep it out of sight without losing anything, archive it instead.
        </p>
        <Field label={`Type “${m.name}” to confirm`} htmlFor="del-confirm">
          <input id="del-confirm" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </Field>
      </Dialog>
    </div>
  )
}

/** Score per topic over time, drawn by Tally's own chart renderer. */
function TopicProgress({ progress }: { progress: NonNullable<ModuleDetail['topicProgress']> }) {
  // Commas, colons and dollar signs would be read as chart syntax or maths.
  const clean = (t: string): string => {
    const x = t.replace(/[,:$`]/g, ' ').replace(/\s+/g, ' ').trim()
    return x.length > 18 ? `${x.slice(0, 17)}…` : x
  }
  const block = [
    '```chart',
    'line',
    'y: 0..100',
    'ylabel: Score (%)',
    `categories: ${progress.periods.map(clean).join(', ')}`,
    ...progress.topics.map((t) => `${clean(t.topic)}: ${t.scores.map((v) => (v === null ? '-' : String(v))).join(', ')}`),
    '```'
  ].join('\n')
  return (
    <section className="section" aria-labelledby="tp-h" data-testid="topic-progress">
      <div className="section-head">
        <h2 id="tp-h">Topic progress</h2>
      </div>
      <RichText text={block} />
      <p className="viz-note">
        Your score in each topic {progress.by === 'week' ? 'week by week' : 'day by day'}, practice included. A gap means the
        topic wasn't answered that {progress.by}.
      </p>
    </section>
  )
}
