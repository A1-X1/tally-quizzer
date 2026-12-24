import { useEffect, useRef, useState } from 'react'
import type { CramStatus } from '../../../shared/types'
import { api, errorCode, errorMessage } from '../api'
import { useCramClock } from '../components/CramClock'
import { Icon } from '../components/Icon'
import { RichText } from '../components/RichText'
import { ErrorNote, Loading, useLoad } from '../components/ui'
import { fmtClock, plural } from '../lib/format'
import { go, href } from '../lib/router'

/** Between and after the rounds of a cram session. */
export function CramPage({ attemptId }: { attemptId: number }) {
  const { data, error, reload } = useLoad(() => api('cram:status', { attemptId }), [attemptId])
  const left = useCramClock(data?.cram)
  // Time ran out while the summary was open: what can be done next has changed.
  const ranOut = !!data && left === 0 && data.secondsLeft !== 0
  useEffect(() => {
    if (ranOut) reload()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ranOut])
  if (error) return <div className="page"><ErrorNote>{error}</ErrorNote></div>
  if (!data) return <Loading label="Adding up the round" />
  return <Summary attemptId={attemptId} s={data} left={left} onChanged={reload} />
}

function Summary({ attemptId, s, left, onChanged }: { attemptId: number; s: CramStatus; left: number | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const main = useRef<HTMLButtonElement>(null)
  const last = s.rounds.at(-1)
  const state = s.inProgressAttemptId ? 'unfinished' : s.more ? 'between' : 'over'

  // Enter goes on to the next round. At the end nothing is started by a stray Enter: the
  // heading takes the focus, so it is read out.
  useEffect(() => {
    if (state === 'over') heading.current?.focus({ preventScroll: true })
    else main.current?.focus({ preventScroll: true })
  }, [state])

  const run = async (next: () => Promise<{ attemptId: number }>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      go({ name: 'attempt', id: (await next()).attemptId })
    } catch (e) {
      setError(
        errorCode(e) === 'IN_PROGRESS' ? 'You have another unfinished practice set in this module. Finish or discard it from the dashboard, then carry on here.' : errorMessage(e)
      )
      setBusy(false)
      onChanged()
    }
  }
  const again = (): Promise<void> =>
    run(() => api('cram:start', { moduleId: s.moduleId, minutes: s.cram.minutes, topics: s.cram.topics, replaceInProgress: false }))

  const title =
    state === 'unfinished'
      ? `Round ${s.cram.round} isn’t finished`
      : state === 'between'
        ? last
          ? `${last.right} of ${last.questions} right`
          : 'Ready for the next round'
        : left === 0
          ? 'Time’s up'
          : s.stillWeak.length
            ? 'That’s the end of this session'
            : 'You got everything right'
  const lede =
    state === 'unfinished'
      ? 'Your answers so far are saved.'
      : state === 'between'
        ? s.stillWeak.length
          ? `${plural(s.stillWeak.length, 'missed question')} ${s.stillWeak.length === 1 ? 'comes' : 'come'} back next round.`
          : 'Nothing to repeat. The next round is all new questions.'
        : `${plural(s.asked, 'question')} in ${plural(s.rounds.length, 'round')}: ${s.fixed.length} fixed, ${s.stillWeak.length} still weak.`
  const missedAny = s.fixed.length + s.stillWeak.length > 0

  return (
    <div className="page cram" data-testid="cram-page" data-state={state}>
      <header className="cram-head">
        <p className="muted cram-where">
          <span>
            Cram in <a href={href({ name: 'module', id: s.moduleId })}>{s.moduleName}</a>
            {state === 'between' && last ? `, round ${s.rounds.length} done` : ''}
          </span>
          {left ? (
            <span className="cram-left num" role="timer" aria-label="Time left in the session" data-testid="cram-left">
              <Icon name="clock" size={16} /> {fmtClock(left)} left
            </span>
          ) : null}
        </p>
        <h1 className="page-title" ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p className="lede" id="cram-lede">
          {lede}
        </p>
        <div className="cram-actions">
          {state === 'unfinished' ? (
            <button ref={main} type="button" className="btn btn-primary btn-xl" aria-describedby="cram-lede" onClick={() => go({ name: 'attempt', id: s.inProgressAttemptId! })} data-testid="cram-continue">
              Carry on with round {s.cram.round}
            </button>
          ) : state === 'between' ? (
            <button
              ref={main}
              type="button"
              className="btn btn-primary btn-xl"
              aria-describedby="cram-lede"
              // Not `disabled` while it starts: that would drop the focus.
              aria-disabled={busy}
              // Enter held down from the last question must not skip the summary.
              onKeyDown={(e) => {
                if (e.repeat) e.preventDefault()
              }}
              onClick={() => {
                if (!busy) void run(() => api('cram:next', { attemptId }))
              }}
              data-testid="cram-next"
            >
              Next round <Icon name="arrowRight" size={18} />
            </button>
          ) : (
            <>
              {missedAny ? (
                <button type="button" className="btn btn-primary btn-lg" onClick={() => goToPacks(s.moduleId)} data-testid="cram-pack">
                  Now make a study pack
                </button>
              ) : null}
              <button type="button" className="btn btn-secondary btn-lg" disabled={busy} onClick={() => void again()} data-testid="cram-again">
                Another round
              </button>
            </>
          )}
          <a className="btn btn-ghost" href={href({ name: 'module', id: s.moduleId })}>
            {state === 'over' ? `Back to ${s.moduleName}` : 'Stop here'}
          </a>
        </div>
        {state === 'over' ? (
          <p className="muted small">
            Another round starts a new session{s.cram.minutes === null ? '' : ` of ${s.cram.minutes} minutes`}, weakest first.
          </p>
        ) : null}
        {error ? <ErrorNote>{error}</ErrorNote> : null}
      </header>

      {missedAny ? (
        <div className="cram-lists">
          <Questions title="Still weak" tone="weak" items={s.stillWeak} none="Nothing: everything you missed has been put right." />
          <Questions title="Fixed" tone="fixed" items={s.fixed} none="Nothing yet. A question lands here when you miss it, then get it right." />
        </div>
      ) : null}

      {s.rounds.length ? (
        <section className="section" aria-labelledby="cram-rounds-h">
          <div className="section-head">
            <h2 id="cram-rounds-h" className="h-small">
              Rounds
            </h2>
          </div>
          <ol className="rank cram-rounds" data-testid="cram-rounds">
            {s.rounds.map((r, i) => (
              <li key={r.attemptId}>
                <span>
                  Round {i + 1}{' '}
                  <span className="muted num">
                    {r.right} of {r.questions} right
                  </span>
                </span>
                <a href={href({ name: 'result', id: r.attemptId })} aria-label={`Answers and explanations for round ${i + 1}`}>
                  Answers and explanations
                </a>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  )
}

function Questions({ title, tone, items, none }: { title: string; tone: 'weak' | 'fixed'; items: CramStatus['fixed']; none: string }) {
  const id = `cram-${tone}-h`
  return (
    <section className="section" aria-labelledby={id} data-testid={`cram-${tone}`}>
      <div className="section-head">
        <h2 id={id} className="h-small">
          {title} <span className={`num cram-count cram-count-${tone}`}>{items.length}</span>
        </h2>
      </div>
      {items.length ? (
        <ul className="rank cram-questions">
          {items.map((q) => (
            <li key={q.key}>
              <div className="cram-prompt">
                <RichText text={withoutImages(q.prompt)} />
              </div>
              {q.topic ? <span className="tag">{q.topic}</span> : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">{none}</p>
      )}
    </section>
  )
}

/** A list of prompts has no room for pictures, and the round's answers show them anyway. */
const withoutImages = (text: string): string => text.replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '').trim() || 'A question about a picture'

/** Open the module at its study packs, which come in once the page has loaded. */
function goToPacks(moduleId: number): void {
  go({ name: 'module', id: moduleId })
  const until = Date.now() + 5000
  const look = (): void => {
    const section = document.querySelector('[data-testid="packs"]')
    if (section) {
      section.scrollIntoView({ block: 'start' })
      section.querySelector('button')?.focus({ preventScroll: true })
    } else if (Date.now() < until) setTimeout(look, 50)
  }
  setTimeout(look, 50)
}
