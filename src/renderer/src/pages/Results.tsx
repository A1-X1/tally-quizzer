import { SourceLink, SourcePanel } from '../components/SourceLink'
import { ExplainMistake } from '../components/ExplainMistake'
import { AttemptStudyPack } from '../components/StudyPacks'
import { useEffect, useRef, useState } from 'react'
import type { AiStatus, AttemptResult, ReviewQuestion } from '../../../shared/types'
import { MarkEditor, MarkingTable } from '../components/Marking'
import { MarkWithClaude } from '../components/Claude'
import { api, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { GroupStem, MatchChoices, OptionMarks, SCORING_LABEL, TypeBadge } from '../components/QuestionView'
import { QuestionImage, QuizAssetsProvider, RichText } from '../components/RichText'
import { ErrorNote, Loading, Segmented, Swatch, useLoad, useToast } from '../components/ui'
import { Bars, Donut, HBars } from '../components/Charts'
import { band, fmtDateTime, fmtDuration, fmtMarks, fmtRelativeInline, plural, signed } from '../lib/format'
import { go, href } from '../lib/router'
import { canExplain } from '../../../shared/mistakePrompt'
import { strengthBand } from '../../../shared/study'

type Filter = 'all' | 'wrong' | 'flagged'

export function ResultsPage({ id }: { id: number }) {
  const { data: loaded, error } = useLoad(() => api('attempts:result', { id }), [id])
  const [override, setOverride] = useState<AttemptResult | null>(null)
  const data = override ?? loaded
  const [aiStatus, setAiStatus] = useState<AiStatus | null>(null)
  const [markingAll, setMarkingAll] = useState(false)
  useEffect(() => {
    api('ai:status').then(setAiStatus).catch(() => undefined)
  }, [])
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState(false)
  const toast = useToast()

  if (error) return <div className="page"><ErrorNote>{error}</ErrorNote></div>
  if (!data) return <Loading />
  const a = data.attempt
  const pct = a.percentage ?? 0
  const vsPrev = data.previous ? pct - data.previous.percentage : null
  const isBest = data.best !== null && a.attemptNumber === data.best.attemptNumber
  const s = data.settings
  const hintsUsed = data.questions.filter((q) => q.hintUsed).length
  const rightCount = data.questions.filter((q) => q.isCorrect).length

  const practise = async (): Promise<void> => {
    setBusy(true)
    // A retry stands on its own: it is not another round of the cram session it came from.
    const { cram: _cram, ...again } = s
    try {
      const session = await api('attempts:start', {
        quizId: a.quizId,
        settings: { ...again, timeLimitMinutes: null },
        practiceFromAttemptId: a.id,
        replaceInProgress: false
      })
      go({ name: 'attempt', id: session.id })
    } catch (e) {
      toast(errorMessage(e), 'bad')
      setBusy(false)
    }
  }

  const questions = data.questions.filter((q) =>
    filter === 'wrong' ? !q.isCorrect : filter === 'flagged' ? q.flagged : true
  )

  return (
    <QuizAssetsProvider assets={data.assets}>
    <div className="page results">
      <nav className="crumbs" aria-label="Breadcrumb">
        <Swatch colour={a.moduleColour} size={10} />
        <a href={href({ name: 'module', id: a.moduleId })}>{a.moduleName}</a>
        <span className="crumb-sep" aria-hidden="true">/</span>
        {a.quizKind === 'bank' ? (
          <span>{a.quizTitle}</span>
        ) : (
          <>
            <a href={href({ name: 'quiz', id: a.quizId })}>{a.quizTitle}</a>
            <span className="faint num">v{a.versionNo}</span>
          </>
        )}
      </nav>

      {data.needsMarking > 0 ? (
        <div className="marking-banner" role="status" data-testid="needs-marking">
          <Icon name="edit" size={18} />
          <p>
            <strong>
              {data.needsMarking} written {data.needsMarking === 1 ? 'answer needs' : 'answers need'} marking.
            </strong>{' '}
            The score below counts {data.needsMarking === 1 ? 'it' : 'them'} as zero until then.
          </p>
          <div className="row-actions">
            <MarkWithClaude attemptId={a.id} quizTitle={a.quizTitle} pending={data.needsMarking} onResult={setOverride} />
            {aiStatus?.configured ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={markingAll}
                onClick={async () => {
                  setMarkingAll(true)
                  try {
                    setOverride(await api('attempts:markPending', { id: a.id }))
                  } catch (e) {
                    toast(errorMessage(e), 'bad')
                    setOverride(await api('attempts:result', { id: a.id }))
                  } finally {
                    setMarkingAll(false)
                  }
                }}
              >
                {markingAll ? 'Marking…' : 'Mark with my AI key'}
              </button>
            ) : null}
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => document.querySelector('[data-unmarked="true"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' })}
            >
              Mark them myself
            </button>
          </div>
        </div>
      ) : null}

      <div className="result-grid">
        <section className="card result-main" aria-labelledby="result-h">
          <div>
            <h1 id="result-h" className="result-big num">
              {rightCount} of {data.questions.length}
              <span className="sr-only"> questions right</span>
            </h1>
            <p className="result-caption">
              <span className={`result-pct-inline result-${band(pct)}`} data-testid="result-pct">
                {Math.round(pct)}%
              </span>
              {a.isPractice ? ', practice, not counted' : isBest ? ', your best on this quiz' : ''}.
              {data.previous && !a.isPractice ? ` Last time you got ${Math.round(data.previous.percentage)}%.` : ''}
            </p>
          </div>
          <AnswerSheet questions={data.questions} />
          <dl className="result-facts">
            <div>
              <dt>Mark</dt>
              <dd className="num" data-testid="result-mark">
                {fmtMarks(a.marksAwarded)} <span className="faint">/ {fmtMarks(a.marksAvailable)}</span>
              </dd>
            </div>
            <div>
              <dt>{a.isPractice ? 'Run' : 'Attempt'}</dt>
              <dd className="num" data-testid="result-attempt">
                {a.isPractice ? 'Practice' : `#${a.attemptNumber}`}
              </dd>
            </div>
            <div>
              <dt>Time</dt>
              <dd className="num" data-testid="result-time">{fmtDuration(a.durationSeconds)}</dd>
            </div>
            <div>
              <dt>vs previous</dt>
              <dd className="num">
                {vsPrev === null ? (
                  <span className="faint">—</span>
                ) : (
                  <span className={vsPrev > 0 ? 'good' : vsPrev < 0 ? 'bad' : ''}>{signed(vsPrev, 0)} pts</span>
                )}
              </dd>
            </div>
            <div>
              <dt>Best</dt>
              <dd className="num">{data.best ? `${Math.round(data.best.percentage)}%` : <span className="faint">—</span>}</dd>
            </div>
          </dl>
          <AttemptStudyPack moduleId={a.moduleId} attemptId={a.id} />
          <div className="result-actions">
            {data.wrongCount > 0 ? (
              <button type="button" className="btn btn-primary" onClick={practise} disabled={busy}>
                Retry the {data.wrongCount === 1 ? 'one' : data.wrongCount} you got wrong
              </button>
            ) : null}
            {s.cram ? (
              <a className="btn btn-secondary" href={href({ name: 'cram', attemptId: a.id })} data-testid="back-to-cram">
                Back to your cram session
              </a>
            ) : null}
            {a.quizKind === 'bank' ? (
              <a className={data.wrongCount > 0 ? 'btn btn-secondary' : 'btn btn-primary'} href={href({ name: 'module', id: a.moduleId })}>
                Back to {a.moduleName}
              </a>
            ) : (
              <a className={data.wrongCount > 0 ? 'btn btn-secondary' : 'btn btn-primary'} href={href({ name: 'quiz', id: a.quizId })}>
                Retry quiz
              </a>
            )}
          </div>
        </section>

        {data.topics.length > 0 ? (
          <section className="card result-topics" aria-labelledby="topics-h">
            <h2 id="topics-h" className="card-h">By topic</h2>
            <ul className="topic-rows">
              {data.topics.map((t) => {
                const time = data.timing.topics.find((x) => x.topic === t.topic)
                return (
                  <li key={t.topic} className="topic-row">
                    <span className="topic-name">{t.topic}</span>
                    <div className="bar-track" aria-hidden="true">
                      <span className="bar-fill bar-accent" style={{ width: `${Math.max(2, t.percentage)}%` }} />
                    </div>
                    <span className="num topic-score">
                      {fmtMarks(t.awarded)} of {fmtMarks(t.available)}
                    </span>
                    <span className="num faint topic-time" title="Average time per question">
                      {time ? fmtDuration(time.perQuestion) : '—'}
                    </span>
                  </li>
                )
              })}
            </ul>
            <p className="small muted">Marks, then the average time per question on that topic.</p>
            <TopicHistory rows={data.topicHistory} />
            <TrapsFallen traps={data.traps} />
          </section>
        ) : data.traps.length > 0 ? (
          <section className="card result-topics" aria-labelledby="traps-h">
            <TrapsFallen traps={data.traps} />
          </section>
        ) : (
          <AttemptDetails a={a} s={s} hintsUsed={hintsUsed} />
        )}
      </div>

      {data.topics.length > 0 || data.traps.length > 0 ? <AttemptDetails a={a} s={s} hintsUsed={hintsUsed} section /> : null}

      <TimeBreakdown data={data} />

      {data.pace ? <PaceReport data={data} /> : null}

      <section className="section" aria-labelledby="review-h">
        <div className="section-head">
          <h2 id="review-h">Review</h2>
          <div className="section-tools">
            <ExportButtons attemptId={a.id} />
            <Segmented
              label="Show"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: `All ${data.questions.length}` },
                { value: 'wrong', label: `Wrong ${data.wrongCount}` },
                { value: 'flagged', label: `Flagged ${data.questions.filter((q) => q.flagged).length}` }
              ]}
            />
          </div>
        </div>
        {questions.length === 0 ? (
          <p className="muted">{filter === 'wrong' ? 'Nothing wrong. Every answer was right.' : 'You didn’t flag any questions.'}</p>
        ) : (
          <ol className="review-list">
            {questions.map((q, i) => (
              <ReviewItem
                key={q.id}
                q={q}
                attemptId={a.id}
                module={{ id: a.moduleId, name: a.moduleName }}
                onUpdated={setOverride}
                // A group's stem is shown above its first question in the list being shown.
                showStem={!!q.group && (i === 0 || questions[i - 1].group?.key !== q.group.key)}
              />
            ))}
          </ol>
        )}
      </section>
      <SourcePanel />
    </div>
    </QuizAssetsProvider>
  )
}

function AttemptDetails({ a, s, hintsUsed, section }: { a: AttemptResult['attempt']; s: AttemptResult['settings']; hintsUsed: number; section?: boolean }) {
  return (
    <section className={section ? 'section' : 'card'} aria-labelledby="details-h">
      <h2 id="details-h" className="card-h">
        Attempt details
      </h2>
        <dl className="details">
        <div>
          <dt>Started</dt>
          <dd>{fmtDateTime(a.startedAt)}</dd>
        </div>
        <div>
          <dt>Finished</dt>
          <dd>{fmtDateTime(a.submittedAt)}</dd>
        </div>
        <div>
          <dt>Scoring</dt>
          <dd>{SCORING_LABEL[s.marking] ?? s.marking}</dd>
        </div>
        <div>
          <dt>Mode</dt>
          <dd>{s.practice ? 'Practice' : 'Exam'}</dd>
        </div>
        <div>
          <dt>Feedback</dt>
          <dd>{s.feedback === 'end' ? 'At the end' : 'After each question'}</dd>
        </div>
        <div>
          <dt>Order</dt>
          <dd>
            {s.shuffleQuestions ? 'Questions shuffled' : 'Questions in order'}
            {s.shuffleOptions ? ', answers shuffled' : ''}
          </dd>
        </div>
        <div>
          <dt>Time limit</dt>
          <dd>{s.timeLimitMinutes ? `${s.timeLimitMinutes} min` : 'None'}</dd>
        </div>
        {s.hints ? (
          <div>
            <dt>Hints</dt>
            <dd>{hintsUsed ? `Used on ${plural(hintsUsed, 'question')}` : 'On, none used'}</dd>
          </div>
        ) : null}
      </dl>
    </section>
  )
}

/** Every question as a bubble on an answer sheet: filled right, red cross wrong. */
function AnswerSheet({ questions }: { questions: ReviewQuestion[] }) {
  const state = (q: ReviewQuestion): 'right' | 'part' | 'wrong' | 'pending' | 'unsure' =>
    q.unsure ? 'unsure' : q.written && !q.written.marking ? 'pending' : q.isCorrect ? 'right' : q.marksAwarded > 0 ? 'part' : 'wrong'
  const wrong = questions.filter((q) => state(q) === 'wrong').map((q) => q.displayPosition)
  const unsure = questions.filter((q) => q.unsure).map((q) => q.displayPosition)
  const named = (list: number[]): string => `question${list.length === 1 ? '' : 's'} ${list.join(', ')}`
  const missed = [wrong.length ? `${named(wrong)} wrong` : '', unsure.length ? `“I don’t know” for ${named(unsure)}` : ''].filter(Boolean)
  const label = `Answer sheet: ${missed.length ? missed.join('; ') : 'every question right'}`
  return (
    <div className="answer-sheet" role="img" aria-label={label}>
      {questions.map((q) => {
        const st = state(q)
        return (
          <span key={q.id} className={`sheet-mark sheet-${st}`} title={`Question ${q.displayPosition}${q.unsure ? ': I don’t know' : ''}`}>
            {st === 'right' ? <Icon name="check" size={14} weight={2.8} /> : st === 'wrong' ? <Icon name="cross" size={13} weight={2.8} /> : st === 'pending' ? <Icon name="edit" size={12} weight={2.4} /> : st === 'unsure' ? '?' : null}
          </span>
        )
      })}
    </div>
  )
}

function ReviewItem({
  q,
  attemptId,
  module,
  onUpdated,
  showStem
}: {
  q: ReviewQuestion
  attemptId: number
  module: { id: number; name: string }
  onUpdated: (r: AttemptResult) => void
  showStem: boolean
}) {
  const unmarked = !!q.written && !q.written.marking
  const verdict = unmarked ? 'pending' : q.isCorrect ? 'right' : q.marksAwarded > 0 ? 'part' : 'wrong'
  return (
    <li className={`review review-${verdict}`} data-testid="review-item" data-unmarked={unmarked ? 'true' : undefined}>
      <header className="review-head">
        <span className="question-n question-n-sm num">{String(q.displayPosition).padStart(2, '0')}</span>
        <span className={`verdict verdict-${verdict}`}>
          <Icon name={unmarked ? 'edit' : q.isCorrect ? 'check' : 'cross'} size={14} weight={2.6} />
          {unmarked ? 'Needs marking' : q.unsure ? 'I don’t know' : q.isCorrect ? 'Correct' : !q.answered ? 'Not answered' : q.marksAwarded > 0 ? 'Partly right' : 'Wrong'}
        </span>
        <TypeBadge type={q.type} />
        {q.hintUsed ? <span className="tag tag-hint" data-testid="hint-used">Hint used</span> : null}
        {q.topic ? <span className="tag">{q.topic}</span> : null}
        {q.type === 'multi' || q.type === 'match' ? <span className="tag">{SCORING_LABEL[q.scoring]}</span> : null}
        {q.group ? (
          <span className="tag" title="Shares a stem with the questions next to it">
            Part {q.group.index} of {q.group.size}
          </span>
        ) : null}
        <span className="review-score num">
          {fmtMarks(q.marksAwarded)}/{fmtMarks(q.marks)}
        </span>
        <span className="faint num small" title="Time spent">
          {fmtDuration(q.timeSpent)}
          {q.visits > 1 ? ` · ${q.visits} visits` : ''}
          {q.answerChanges > 0 ? ` · changed ${q.answerChanges}×` : ''}
        </span>
        {q.flagged ? (
          <span className="faint small">
            <Icon name="flag" size={13} /> Flagged
          </span>
        ) : null}
      </header>
      {q.group && showStem ? <GroupStem group={q.group} first={q.displayPosition - q.group.index + 1} /> : null}
      {q.source || q.traps.length ? (
        <p className="review-source small" data-testid="review-source">
          {q.source ? (
            <span>
              <span className="mini-h">Source</span> {q.source}
            </span>
          ) : null}
          {q.traps.length ? (
            <span>
              <span className="mini-h">Traps</span>{' '}
              {q.traps.map((t) => (
                <span key={t} className={!q.isCorrect ? 'tag tag-trap' : 'tag'}>
                  {t}
                </span>
              ))}
            </span>
          ) : null}
        </p>
      ) : null}
      <QuestionImage src={q.image} />
      <div className="review-prompt">
        <RichText text={q.prompt} large />
      </div>
      {q.written && q.type === 'written' ? <WrittenReviewBlock q={q} attemptId={attemptId} onUpdated={onUpdated} /> : null}
      {q.acceptedAnswers ? (
        <div className="short-review">
          <p>
            <span className="mini-h">Your answer</span>{' '}
            {q.writtenAnswer?.trim() ? <span className="mono">{q.writtenAnswer.trim()}</span> : <span className="faint">No answer given.</span>}
          </p>
          <p>
            <span className="mini-h">{q.acceptedAnswers.length === 1 ? 'Accepted answer' : 'Accepted answers'}</span>{' '}
            {q.acceptedAnswers.map((x, i) => (
              <span key={i}>
                {i ? ', ' : ''}
                <RichText text={x} />
              </span>
            ))}
          </p>
        </div>
      ) : null}
      {q.written && q.type === 'short' ? <WrittenReviewBlock q={q} attemptId={attemptId} onUpdated={onUpdated} /> : null}
      {q.type === 'match' ? <MatchReview q={q} /> : null}
      {q.options.length && q.type !== 'match' ? (
      <ul className="review-options">
        {q.options.map((o) => {
          const chosen = q.selected.includes(o.id)
          const cls = o.isCorrect ? (chosen ? 'ro-right' : 'ro-missed') : chosen ? 'ro-wrong' : 'ro-idle'
          return (
            <li key={o.id} className={`ro ${cls}`}>
              <span className={`opt-key opt-key-${q.type}`}>{o.label}</span>
              <span className="ro-text">
                <RichText text={o.text} large />
                {o.feedback ? (
                  <span className="opt-feedback">
                    <RichText text={o.feedback} />
                  </span>
                ) : null}
              </span>
              <span className="ro-notes">
                {o.marks !== null ? <OptionMarks marks={o.marks} ticked={chosen} /> : null}
                {chosen ? <span className="ro-note">Your answer</span> : null}
                {o.isCorrect ? <span className="ro-note ro-note-correct">Correct</span> : null}
              </span>
            </li>
          )
        })}
      </ul>
      ) : null}
      {q.options.some((o) => o.marks !== null) ? <TickSummary q={q} /> : null}
      {q.hintUsed && q.hint ? (
        <div className="review-expl">
          <span className="mini-h">Hint you used</span>
          <p>
            <RichText text={q.hint} />
          </p>
          {q.isCorrect ? <p className="small">Right with a hint keeps the full mark, but doesn’t move the question towards Secure.</p> : null}
        </div>
      ) : null}
      {q.explanation ? (
        <div className="review-expl">
          <span className="mini-h">Why</span>
          <p>
            <RichText text={q.explanation} />
          </p>
        </div>
      ) : null}
      <SourceLink attemptId={attemptId} question={q} />
      {canExplain(q) ? <ExplainMistake attemptId={attemptId} module={module} question={q} onResult={onUpdated} /> : null}
      <QuestionHistory q={q} />
    </li>
  )
}

const STRENGTH_LABEL = { weak: 'Weak', learning: 'Learning', secure: 'Secure', unseen: 'Not seen' } as const

/** Every answer to this question so far (by its id, across quizzes and imports), and how well it is known. */
function QuestionHistory({ q }: { q: ReviewQuestion }) {
  if (q.history.length === 0) return null
  const right = q.history.filter((h) => h.isCorrect).length
  return (
    <div className="q-history small" data-testid="question-history">
      <span className="mini-h">History</span>
      <span className="q-history-marks" aria-label={`Right ${right} of ${q.history.length} times`}>
        {q.history.map((h, i) => (
          <span
            key={i}
            className={`sheet-mark sheet-${h.isCorrect ? 'right' : h.unsure ? 'unsure' : h.awarded > 0 ? 'part' : 'wrong'}`}
            title={`${fmtRelativeInline(h.at)}: ${fmtMarks(h.awarded)}/${fmtMarks(h.marks)}${h.unsure ? ', I don’t know' : ''}${h.hinted ? ', with a hint' : ''}`}
          >
            {h.isCorrect ? <Icon name="check" size={12} weight={2.8} /> : h.unsure ? '?' : h.awarded > 0 ? null : <Icon name="cross" size={11} weight={2.8} />}
          </span>
        ))}
      </span>
      <span className="muted">
        Right {right} of {plural(q.history.length, 'time')}
        {q.strength ? ` · ${STRENGTH_LABEL[strengthBand(q.strength)]}` : ''}
      </span>
    </div>
  )
}

/** Traps fallen for: on questions answered wrong or partly wrong here, with the running total. */
function TrapsFallen({ traps }: { traps: AttemptResult['traps'] }) {
  if (traps.length === 0) return null
  return (
    <div className="traps-fallen" data-testid="traps-fallen">
      <h3 id="traps-h" className="mini-h">
        Traps fallen for
      </h3>
      <ul className="trap-rows">
        {traps.map((t) => (
          <li key={t.trap}>
            <span>{t.trap}</span>
            <span className="num bad">{t.here}×</span>
            <span className="num faint small">{t.total} in all</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Time against the exam pace: per question, and per topic. */
function PaceReport({ data }: { data: AttemptResult }) {
  const p = data.pace!
  const answered = data.questions.length
  const used = data.questions.reduce((n, q) => n + q.timeSpent, 0)
  const per = answered ? used / answered : 0
  const over = data.questions.filter((q) => q.timeSpent > p.targetSeconds).length
  const status = (seconds: number, target: number): 'good' | 'bad' => (seconds <= target ? 'good' : 'bad')
  return (
    <section className="section" aria-labelledby="pace-h" data-testid="pace">
      <div className="section-head">
        <h2 id="pace-h">Pace</h2>
      </div>
      <p className="muted small">
        Target {fmtDuration(p.targetSeconds)} a question
        {', the time limit spread over the questions'}.
      </p>
      <dl className="stat-strip time-strip">
        <div>
          <dt>Per question</dt>
          <dd className={`num ${status(per, p.targetSeconds)}`}>{fmtDuration(per)}</dd>
        </div>
        <div>
          <dt>Target</dt>
          <dd className="num">{fmtDuration(p.targetSeconds)}</dd>
        </div>
        <div>
          <dt>Over target</dt>
          <dd className="num">{plural(over, 'question')}</dd>
        </div>
        <div>
          <dt>Overall</dt>
          <dd className={`num ${status(used, p.targetSeconds * answered)}`}>{used <= p.targetSeconds * answered ? 'On pace' : 'Behind'}</dd>
        </div>
      </dl>
      {p.topics.length > 0 ? (
        <table className="table pace-table">
          <caption className="sr-only">Time per topic against the target</caption>
          <thead>
            <tr>
              <th scope="col">Topic</th>
              <th scope="col" className="num-col">Questions</th>
              <th scope="col" className="num-col">Time</th>
              <th scope="col" className="num-col">Target</th>
              <th scope="col" className="num-col">Per question</th>
              <th scope="col">Pace</th>
            </tr>
          </thead>
          <tbody>
            {p.topics.map((t) => (
              <tr key={t.topic}>
                <th scope="row">{t.topic}</th>
                <td className="num-col num">{t.questions}</td>
                <td className="num-col num">{fmtDuration(t.seconds)}</td>
                <td className="num-col num">{fmtDuration(t.target)}</td>
                <td className="num-col num">{fmtDuration(t.seconds / Math.max(1, t.questions))}</td>
                <td className={status(t.seconds, t.target)}>{t.seconds <= t.target ? 'On pace' : `${fmtDuration(t.seconds - t.target)} over`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  )
}

function ExportButtons({ attemptId }: { attemptId: number }) {
  const toast = useToast()
  const run = async (format: 'csv' | 'json'): Promise<void> => {
    try {
      const r = await api('export:attempt', { id: attemptId, format })
      if (r.saved) toast(`Saved ${plural(r.rows ?? 0, 'answer')} to ${r.path}.`, 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
  }
  return (
    <span className="export-buttons">
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run('csv')} data-testid="export-attempt-csv">
        <Icon name="download" size={15} /> CSV
      </button>
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void run('json')} data-testid="export-attempt-json">
        JSON
      </button>
    </span>
  )
}

/** A matching question in review: each item, the choice given and the right one. */
function MatchReview({ q }: { q: ReviewQuestion }) {
  const label = (id: number | null | undefined): string | null => (id == null ? null : (q.options.find((o) => o.id === id)?.label ?? null))
  return (
    <div className="match">
      <MatchChoices options={q.options} />
      <ol className="match-items">
        {q.items.map((item, i) => {
          const given = q.matchAnswer[i] ?? null
          const right = q.correctMatch[i]
          const ok = given !== null && given === right
          return (
            <li key={i} className={`match-item match-${ok ? 'right' : 'wrong'}`}>
              <span className="match-n num" aria-hidden="true">
                {i + 1}
              </span>
              <span className="match-text">
                <RichText text={item} />
              </span>
              <span className="match-verdict small">
                <Icon name={ok ? 'check' : 'cross'} size={14} weight={2.4} />
                {given === null ? 'No answer' : `You: ${label(given)}`}
                {ok ? '' : ` · Answer: ${label(right) ?? '—'}`}
              </span>
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** Each topic's score in every attempt at this quiz, so a trend shows at a glance. */
function TopicHistory({ rows }: { rows: AttemptResult['topicHistory'] }) {
  if (!rows.some((r) => r.attempts.length > 1)) return null
  return (
    <div className="topic-history" data-testid="topic-history">
      <h3 className="mini-h">Across your attempts</h3>
      <ul>
        {rows.map((r) => (
          <li key={r.topic}>
            <span className="topic-name">{r.topic}</span>
            <span className="num small topic-trend" aria-label={`Attempts: ${r.attempts.map((x) => `${Math.round(x.percentage)}%`).join(', ')}`}>
              {r.attempts.slice(-6).map((x, i) => (
                <span key={x.attemptNumber} className={`trend-step result-${band(x.percentage)}`} title={`Attempt ${x.attemptNumber}`}>
                  {i ? '→ ' : ''}
                  {Math.round(x.percentage)}%{' '}
                </span>
              ))}
            </span>
            <span className="num faint small">{Math.round(r.overall)}% overall</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** For per-option marks: how the ticks added up to the question's score. */
function TickSummary({ q }: { q: ReviewQuestion }) {
  const ticked = q.options.filter((o) => q.selected.includes(o.id) && o.marks !== null)
  if (ticked.length === 0) return <p className="faint small tick-summary">No options ticked, so no marks gained or lost.</p>
  const sum = ticked.reduce((n, o) => n + (o.marks ?? 0), 0)
  const parts = ticked.map((o) => `${o.label} ${(o.marks ?? 0) < 0 ? '−' : '+'}${fmtMarks(Math.abs(o.marks ?? 0))}`)
  const note = sum < 0 ? ', floored at 0' : sum > q.marks ? `, capped at ${fmtMarks(q.marks)}` : ''
  return (
    <p className="small tick-summary num">
      Ticks: {parts.join(', ')} = {sum < 0 ? '−' : ''}
      {fmtMarks(Math.abs(sum))}
      {note} → {fmtMarks(q.marksAwarded)}/{fmtMarks(q.marks)}
    </p>
  )
}

const TOPIC_COLOURS = ['cobalt', 'orange', 'teal', 'ochre', 'rose', 'violet']

function TimeBreakdown({ data }: { data: AttemptResult }) {
  const [view, setView] = useState<'questions' | 'topics'>('questions')
  const t = data.timing
  if (t.questionSeconds === 0) return null
  const slowest = [...data.questions].sort((a, b) => b.timeSpent - a.timeSpent)[0]
  const multipleTopics = t.topics.length > 1
  return (
    <section className="section" aria-labelledby="time-h">
      <div className="section-head">
        <h2 id="time-h">Time</h2>
        <div className="section-tools">
          <Segmented
            label="Time view"
            value={view}
            onChange={setView}
            options={[
              { value: 'questions', label: 'Per question' },
              { value: 'topics', label: 'Per topic' }
            ]}
          />
        </div>
      </div>
      <dl className="stat-strip time-strip">
        <div>
          <dt>Per question</dt>
          <dd className="num">{fmtDuration(t.perQuestion)}</dd>
        </div>
        <div>
          <dt>Median</dt>
          <dd className="num">{fmtDuration(t.median)}</dd>
        </div>
        <div>
          <dt>On right answers</dt>
          <dd className="num">{t.rightPerQuestion === null ? '—' : fmtDuration(t.rightPerQuestion)}</dd>
        </div>
        <div>
          <dt>On wrong answers</dt>
          <dd className="num">{t.wrongPerQuestion === null ? '—' : fmtDuration(t.wrongPerQuestion)}</dd>
        </div>
        <div>
          <dt>Longest</dt>
          <dd className="num">
            Q{slowest.displayPosition} · {fmtDuration(slowest.timeSpent)}
          </dd>
        </div>
        <div>
          <dt>Answers changed</dt>
          <dd className="num">{t.answerChanges}</dd>
        </div>
      </dl>
      {view === 'questions' ? (
        <>
          <Bars
            key="q"
            height={240}
            label="Seconds spent on each question; green right, red wrong"
            valueFormat={(n) => `${Math.round(n)}`}
            reference={{ value: t.perQuestion, label: `average ${Math.round(t.perQuestion)}s` }}
            bars={data.questions.map((q) => ({
              key: String(q.id),
              value: q.timeSpent,
              label: `Question ${q.displayPosition}: ${q.timeSpent} seconds, ${q.isCorrect ? 'right' : 'wrong'}`,
              tick: data.questions.length <= 30 || q.displayPosition % 5 === 0 ? String(q.displayPosition) : '',
              tone: q.isCorrect ? 'good' : 'bad',
              tip: (
                <>
                  <span className="chart-tip-score num">{fmtDuration(q.timeSpent)}</span>
                  <span className="chart-tip-title">
                    Question {q.displayPosition} · {q.isCorrect ? 'right' : q.unsure ? '“I don’t know”' : q.answered ? 'wrong' : 'not answered'}
                  </span>
                  <span className="chart-tip-meta">
                    {q.topic ?? 'No topic'}
                    {q.firstAnswerSeconds !== null ? ` · first answer after ${fmtDuration(q.firstAnswerSeconds)}` : ''}
                  </span>
                </>
              )
            }))}
          />
          <p className="viz-note">Active seconds on each question, in the order you saw them. The dashed line is your average.</p>
        </>
      ) : (
        <div className="viz-grid">
          <div className="viz-cell">
            {multipleTopics ? (
              <Donut
                key="donut"
                label="Share of time per topic"
                centre={{ value: fmtDuration(t.questionSeconds), caption: 'on questions' }}
                slices={t.topics.map((tp, i) => ({
                  key: tp.topic,
                  label: tp.topic,
                  value: tp.seconds,
                  colour: `var(--mod-${TOPIC_COLOURS[i % TOPIC_COLOURS.length]})`,
                  display: fmtDuration(tp.seconds)
                }))}
              />
            ) : (
              <p className="muted">All of this quiz’s questions share one topic.</p>
            )}
          </div>
          <div className="viz-cell">
            <HBars
              label="Seconds per question in each topic"
              rows={t.topics.map((tp) => ({
                key: tp.topic,
                label: tp.topic,
                sub: `${plural(tp.questions, 'question')} · ${Math.round(tp.percentage)}% right`,
                value: tp.perQuestion,
                display: `${tp.perQuestion}s each`,
                tone: tp.percentage >= 70 ? 'good' : tp.percentage < 50 ? 'bad' : 'ink'
              }))}
            />
          </div>
        </div>
      )}
    </section>
  )
}

function WrittenReviewBlock({ q, attemptId, onUpdated }: { q: ReviewQuestion; attemptId: number; onUpdated: (r: AttemptResult) => void }) {
  const w = q.written!
  const short = q.type === 'short'
  const shown = (short ? q.working : q.writtenAnswer) ?? ''
  const [editing, setEditing] = useState(!w.marking && !!q.writtenAnswer?.trim())
  // Marks saved elsewhere (by Claude or the AI) replace the open marking form.
  const markedAt = w.marking?.markedAt ?? null
  const lastMarkedAt = useRef(markedAt)
  useEffect(() => {
    if (markedAt && markedAt !== lastMarkedAt.current) setEditing(false)
    lastMarkedAt.current = markedAt
  }, [markedAt])
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  const save = async (awarded: number[]): Promise<void> => {
    setBusy(true)
    try {
      onUpdated(await api('attempts:adjustMarks', { attemptId, questionId: q.id, awarded }))
      setEditing(false)
      toast('Marks saved.', 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="written-review">
      <div className="your-answer">
        <span className="mini-h">{short ? 'Your working' : 'Your answer'}</span>
        {shown.trim() ? <p className="your-answer-text">{shown}</p> : <p className="faint">{short ? 'No working shown.' : 'No answer given.'}</p>}
      </div>
      {editing ? (
        <MarkEditor
          scheme={w.markScheme}
          initial={w.marking ? w.marking.points.map((p) => p.awarded) : null}
          onSave={save}
          onCancel={w.marking ? () => setEditing(false) : undefined}
          busy={busy}
        />
      ) : (
        <>
          <MarkingTable scheme={w.markScheme} marking={w.marking} />
          {w.marking?.feedback ? <p className="marking-feedback"><RichText text={w.marking.feedback} /></p> : null}
          <p className="faint small marking-by">
            {w.marking
              ? w.marking.markedBy === 'ai' || w.marking.markedBy === 'claude'
                ? `Marked by ${w.marking.markedBy === 'claude' ? 'Claude' : (w.marking.model ?? 'AI')} against the mark scheme${w.marking.edited ? ', then adjusted by you' : ''}.`
                : w.marking.markedBy === 'auto'
                  ? short
                    ? q.isCorrect
                      ? 'The final answer is right, so full marks.'
                      : 'The final answer is wrong and there is no working to mark.'
                    : 'No answer, so no marks.'
                  : 'Marked by you.'
              : short
                ? 'The final answer is wrong, so the working is marked against the mark scheme. Not marked yet.'
                : 'Not marked yet.'}{' '}
            {shown.trim() ? (
              <button type="button" className="link-btn" onClick={() => setEditing(true)} data-testid="adjust-marks">
                {w.marking ? 'Change marks' : 'Mark it'}
              </button>
            ) : null}
          </p>
        </>
      )}
      {w.modelAnswer ? (
        <div className="model-answer">
          <span className="mini-h">{short ? 'Worked solution' : 'Model answer'}</span>
          <p>
            <RichText text={w.modelAnswer} />
          </p>
        </div>
      ) : null}
    </div>
  )
}
