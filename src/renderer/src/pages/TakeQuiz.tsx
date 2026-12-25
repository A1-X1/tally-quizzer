import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { AttemptSession, MatchAnswer, QuestionFeedback, SessionQuestion } from '../../../shared/types'
import { api, errorCode, errorMessage } from '../api'
import { CramTimeUp, useCramClock } from '../components/CramClock'
import { Icon } from '../components/Icon'
import { MarkingTable } from '../components/Marking'
import { GroupStem, MatchChoices, OptionMarks, SCORING_LABEL } from '../components/QuestionView'
import { QuestionImage, QuizAssetsProvider, RichText } from '../components/RichText'
import { Dialog, ErrorNote, Loading, Swatch, useToast } from '../components/ui'
import { fmtClock, fmtDuration, fmtMarks, plural } from '../lib/format'
import { useCrossedOut } from '../lib/crossedOut'
import { go } from '../lib/router'
import { sendSeconds, TypedSaves } from '../lib/saves'
import '../styles/cross-out.css'

const FLUSH_EVERY = 5
/** More than this between two ticks of the clock means the computer was asleep: not counted. */
const ASLEEP_AFTER = 5 * 60
/** Seconds left when a timed attempt warns, if the warning is on. */
const WARN_AT = 15 * 60

/** Symbols for typing logic, sets and bases into a short answer. */
const PALETTE = ['¬', '∧', '∨', '→', '↔', '⊕', '≡', '⊢', '⊨', '⊭', '∀', '∃', '∈', '∉', '⊆', '∪', '∩', '∅', '×', 'ε', 'μ', '₂', '₈', '₁₀', '₁₆']

/** Whether a question has an answer, whatever its kind. */
export const hasAnswer = (x: SessionQuestion): boolean =>
  x.type === 'written' || x.type === 'short'
    ? x.writtenAnswer.trim().length > 0
    : x.type === 'match'
      ? x.matchAnswer.some((m) => m !== null)
      : x.selected.length > 0

/** Dealt with: answered, or "I don't know". */
const isDone = (x: SessionQuestion): boolean => x.unsure || hasAnswer(x)

/** An answer as it was before "I don't know" cleared it. */
type GivenAnswer = Pick<SessionQuestion, 'selected' | 'matchAnswer' | 'writtenAnswer' | 'working'>

/** Questions answered by typing rather than ticking. */
const typed = (q: SessionQuestion): boolean => q.type === 'written' || q.type === 'short'

const TYPE_WORDS: Record<SessionQuestion['type'], string> = {
  single: 'choose one',
  multi: 'select all that apply',
  written: 'written answer',
  short: 'short answer',
  match: 'match each item'
}

export function TakeQuiz({ id }: { id: number }) {
  const [session, setSession] = useState<AttemptSession | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [index, setIndex] = useState(0)
  const [elapsed, setElapsed] = useState(0)
  const [exitOpen, setExitOpen] = useState(false)
  const [blankOpen, setBlankOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved')
  const [checking, setChecking] = useState(false)
  const [navFilter, setNavFilter] = useState<'all' | 'unanswered' | 'flagged'>('all')
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(false)
  const warnedRef = useRef(false)
  const toast = useToast()
  const { isCrossed, cross } = useCrossedOut(session ? `${session.id} ${session.startedAt}` : null)

  const pending = useRef(0)
  const indexRef = useRef(0)
  const sessionRef = useRef<AttemptSession | null>(null)
  const submittedRef = useRef(false)
  const [saves] = useState(() => new TypedSaves())
  // Answers "I don't know" cleared in this sitting, so pressing it again brings them back.
  const clearedRef = useRef(new Map<number, GivenAnswer>())
  // The question whose answer is being shown: it can't change any more.
  const revealingRef = useRef<number | null>(null)
  // Goes up when an answer is cleared or brought back, so the typing boxes start again from it.
  const [boxes, setBoxes] = useState(0)

  useEffect(() => {
    api('attempts:session', { id })
      .then((s) => {
        setSession(s)
        sessionRef.current = s
        const start = Math.min(s.currentPosition, s.questions.length - 1)
        setIndex(Math.max(0, start))
        indexRef.current = Math.max(0, start)
        setElapsed(s.durationSeconds)
        const q = s.questions[Math.max(0, start)]
        if (q) void api('attempts:tick', { attemptId: s.id, questionId: q.id, seconds: 0, position: Math.max(0, start), visit: true }).catch(() => undefined)
      })
      .catch((e: unknown) => {
        if (errorCode(e) === 'NOT_IN_PROGRESS') go({ name: 'result', id }, true)
        else setError(errorMessage(e))
      })
  }, [id])

  /** Send the active seconds counted so far, attributed to the question on screen. */
  const flush = useCallback(async (): Promise<void> => {
    const s = sessionRef.current
    if (!s || pending.current <= 0) return
    const seconds = pending.current
    pending.current = 0
    const position = indexRef.current
    const q = s.questions[position] as SessionQuestion | undefined
    pending.current += await sendSeconds(seconds, (n) => api('attempts:tick', { attemptId: s.id, questionId: q ? q.id : null, seconds: n, position }))
  }, [])

  // The clock runs while the quiz is open, also when Tally is in the background (as an exam's
  // would), and stops only when paused. It goes by the real time passed, since timers in a
  // window that is out of sight fire less often. A gap of minutes means the computer slept.
  useEffect(() => {
    if (!session) return
    let last = Date.now()
    let carry = 0
    const t = setInterval(() => {
      const now = Date.now()
      const passed = (now - last) / 1000
      last = now
      if (submittedRef.current || pausedRef.current || passed > ASLEEP_AFTER) return
      // Ticks arrive a few milliseconds early or late: round, and carry the difference.
      carry += passed
      const whole = Math.round(carry)
      if (whole <= 0) return
      carry -= whole
      pending.current += whole
      setElapsed((e) => e + whole)
      if (pending.current >= FLUSH_EVERY) void flush()
    }, 1000)
    const onHide = (): void => {
      if (document.visibilityState === 'hidden') void flush()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('blur', onHide)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('blur', onHide)
      void flush()
    }
  }, [session, flush])

  const togglePause = useCallback((): void => {
    const next = !pausedRef.current
    pausedRef.current = next
    setPaused(next)
    if (next) void flush()
  }, [flush])

  const goTo = useCallback(
    (i: number): void => {
      const s = sessionRef.current
      if (!s) return
      const next = Math.max(0, Math.min(s.questions.length, i))
      void flush().then(() => {
        indexRef.current = next
        setIndex(next)
        if (next < s.questions.length) {
          void api('attempts:tick', { attemptId: s.id, questionId: s.questions[next].id, seconds: 0, position: next, visit: true }).catch(
            () => undefined
          )
        }
      })
    },
    [flush]
  )

  const updateQuestion = (qid: number, patch: Partial<SessionQuestion>): void => {
    setSession((s) => {
      if (!s) return s
      const n = { ...s, questions: s.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)) }
      sessionRef.current = n
      return n
    })
  }

  const select = useCallback(
    (q: SessionQuestion, optionId: number): void => {
      const s = sessionRef.current
      if (!s || q.feedback) return
      const selected =
        q.type === 'single'
          ? q.selected.includes(optionId)
            ? q.selected
            : [optionId]
          : q.selected.includes(optionId)
            ? q.selected.filter((x) => x !== optionId)
            : [...q.selected, optionId]
      updateQuestion(q.id, { selected, unsure: false })
      cross(q.id, optionId, false)
      setSaveState('saving')
      api('attempts:answer', { attemptId: s.id, questionId: q.id, selected })
        .then(() => setSaveState('saved'))
        .catch((e: unknown) => {
          setSaveState('error')
          toast(`Your answer was not saved: ${errorMessage(e)}`, 'bad')
        })
    },
    [toast, cross]
  )

  const answerMatch = useCallback(
    (q: SessionQuestion, answer: MatchAnswer): void => {
      const s = sessionRef.current
      if (!s || q.feedback) return
      updateQuestion(q.id, { matchAnswer: answer, unsure: false })
      setSaveState('saving')
      api('attempts:answerMatch', { attemptId: s.id, questionId: q.id, answer })
        .then(() => setSaveState('saved'))
        .catch((e: unknown) => {
          setSaveState('error')
          toast(`Your answer was not saved: ${errorMessage(e)}`, 'bad')
        })
    },
    [toast]
  )

  const reveal = useCallback(
    async (q: SessionQuestion): Promise<void> => {
      const s = sessionRef.current
      if (!s || q.feedback) return
      setChecking(true)
      revealingRef.current = q.id
      try {
        await saves.flush()
        const fb: QuestionFeedback = await api('attempts:reveal', { attemptId: s.id, questionId: q.id })
        updateQuestion(q.id, { feedback: fb })
      } catch (e) {
        toast(errorMessage(e), 'bad')
        // The answer is locked even if AI marking failed; show the model answer.
        const fb = await api('attempts:session', { id: s.id }).then((x) => x.questions.find((y) => y.id === q.id)?.feedback ?? null).catch(() => null)
        if (fb) updateQuestion(q.id, { feedback: fb })
      } finally {
        setChecking(false)
        revealingRef.current = null
      }
    },
    [toast, saves]
  )

  /**
   * "I don't know", or undoing it. Requests are handled in the order they are sent, so sending
   * what was typed first means it can't arrive later and count as an answer given afterwards.
   */
  const toggleUnsure = useCallback(
    (id: number): void => {
      const s = sessionRef.current
      const i = s?.questions.findIndex((x) => x.id === id) ?? -1
      const q = s?.questions[i]
      if (!s || !q || q.feedback || revealingRef.current === id) return
      const ids = { attemptId: s.id, questionId: id }
      const failed = (e: unknown): void => {
        setSaveState('error')
        toast(`Your answer was not saved: ${errorMessage(e)}`, 'bad')
      }
      void saves.flush()
      setSaveState('saving')
      setBoxes((n) => n + 1)
      if (q.unsure) {
        const was = clearedRef.current.get(id)
        updateQuestion(id, { ...was, unsure: false })
        const sent: Promise<unknown>[] = [api('attempts:unsure', { ...ids, unsure: false })]
        if (was?.selected.length) sent.push(api('attempts:answer', { ...ids, selected: was.selected }))
        if (was?.matchAnswer.some((m) => m !== null)) sent.push(api('attempts:answerMatch', { ...ids, answer: was.matchAnswer }))
        if (was?.writtenAnswer) sent.push(api('attempts:answerWritten', { ...ids, text: was.writtenAnswer }))
        if (was?.working) sent.push(api('attempts:saveWorking', { ...ids, text: was.working }))
        Promise.all(sent).then(() => setSaveState('saved'), failed)
        return
      }
      const was: GivenAnswer = { selected: q.selected, matchAnswer: q.matchAnswer, writtenAnswer: q.writtenAnswer, working: q.working }
      clearedRef.current.set(id, was)
      updateQuestion(id, { unsure: true, selected: [], matchAnswer: q.matchAnswer.map(() => null), writtenAnswer: '', working: '' })
      const each = s.settings.feedback === 'each'
      if (each) revealingRef.current = id
      api('attempts:unsure', { ...ids, unsure: true }).then(
        () => {
          setSaveState('saved')
          if (each) void reveal(q)
        },
        (e: unknown) => {
          revealingRef.current = null
          setBoxes((n) => n + 1)
          updateQuestion(id, { ...was, unsure: false })
          failed(e)
        }
      )
      if (!each) goTo(i + 1)
    },
    [toast, saves, reveal, goTo]
  )

  const showHint = useCallback(
    async (q: SessionQuestion): Promise<boolean> => {
      const s = sessionRef.current
      if (!s) return false
      try {
        updateQuestion(q.id, await api('attempts:hint', { attemptId: s.id, questionId: q.id }))
        return true
      } catch (e) {
        toast(errorMessage(e), 'bad')
        return false
      }
    },
    [toast]
  )

  const toggleFlag = useCallback(
    (q: SessionQuestion): void => {
      const s = sessionRef.current
      if (!s) return
      updateQuestion(q.id, { flagged: !q.flagged })
      void api('attempts:flag', { attemptId: s.id, questionId: q.id, flagged: !q.flagged }).catch((e: unknown) =>
        toast(errorMessage(e), 'bad')
      )
    },
    [toast]
  )

  const submit = useCallback(async (): Promise<void> => {
    const s = sessionRef.current
    if (!s || submittedRef.current) return
    submittedRef.current = true
    setSubmitting(true)
    try {
      await Promise.all([saves.flush(), flush()])
      await api('attempts:submit', { id: s.id })
      go(s.settings.cram ? { name: 'cram', attemptId: s.id } : { name: 'result', id: s.id }, true)
    } catch (e) {
      submittedRef.current = false
      setSubmitting(false)
      toast(errorMessage(e), 'bad')
    }
  }, [flush, toast, saves])

  // Time limit: submit automatically when the active-time budget is spent.
  const limit = session?.settings.timeLimitMinutes ? session.settings.timeLimitMinutes * 60 : null
  useEffect(() => {
    if (limit !== null && elapsed >= limit && !submittedRef.current) {
      toast('Time is up. Your attempt has been submitted.', 'info')
      void submit()
    }
  }, [elapsed, limit, submit, toast])
  // The 15-minute warning, once per sitting (also when resuming with less time left).
  const warnOn = !!session?.settings.timeWarning
  useEffect(() => {
    if (!warnOn || limit === null || warnedRef.current || limit <= WARN_AT) return
    const left = limit - elapsed
    if (left <= WARN_AT && left > 0) {
      warnedRef.current = true
      toast(`${Math.ceil(left / 60)} minutes left.`, 'info')
    }
  }, [elapsed, limit, warnOn, toast])

  // Cram: the session's clock never submits by itself, and a round with every answer checked is
  // finished as soon as the student moves on, without asking "Ready to submit?".
  const cram = session?.settings.cram
  const cramLeft = useCramClock(cram)
  const roundChecked = !!cram && session.questions.every((x) => x.feedback)
  const roundDone = roundChecked && index >= session.questions.length
  useEffect(() => {
    if (roundDone) void submit()
  }, [roundDone, submit])

  // Keyboard controls.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const s = sessionRef.current
      if (!s || exitOpen || blankOpen || submitting || pausedRef.current) return
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT') && e.key === 'Escape') {
        target.blur()
        return
      }
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return
      if (document.querySelector('dialog[open]')) return
      const i = indexRef.current
      const q = s.questions[i] as SessionQuestion | undefined
      const key = e.key.toLowerCase()
      if (q) {
        // Shift with a number crosses an option out. Where digits themselves need Shift, they still pick.
        const crossing = e.shiftKey && key !== '?' && !/^[0-9]$/.test(key) ? /^Digit([1-9])$/.exec(e.code) : null
        const struck = crossing && !typed(q) && q.type !== 'match' ? q.options[Number(crossing[1]) - 1] : undefined
        if (struck) {
          e.preventDefault()
          if (!e.repeat && !q.feedback && !q.selected.includes(struck.id)) cross(q.id, struck.id, !isCrossed(q.id, struck.id))
          return
        }
        // 1–9 pick the first nine options; letters pick by label, except F, which flags.
        const letter = /^[a-z]$/.test(key) && key !== 'f' ? key.charCodeAt(0) - 97 : -1
        const digit = /^[1-9]$/.test(key) ? Number(key) - 1 : -1
        const pick = letter >= 0 ? letter : digit
        if (pick >= 0 && q.options[pick] && q.type !== 'match') {
          e.preventDefault()
          select(q, q.options[pick].id)
          return
        }
        if (key === 'f') {
          e.preventDefault()
          toggleFlag(q)
          return
        }
        // Not a letter: any letter can be an option. Held down, it must not run through the questions.
        if (key === '?') {
          e.preventDefault()
          if (!e.repeat) toggleUnsure(q.id)
          return
        }
        if (key === 'enter') {
          if (target && target.tagName === 'BUTTON' && !target.classList.contains('opt')) return
          e.preventDefault()
          if (s.settings.feedback === 'each' && !q.feedback && isDone(q)) void reveal(q)
          else goTo(i + 1)
          return
        }
      }
      if (key === 'arrowright') {
        e.preventDefault()
        goTo(i + 1)
      } else if (key === 'arrowleft') {
        e.preventDefault()
        goTo(i - 1)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [exitOpen, blankOpen, submitting, isCrossed, cross, select, toggleFlag, toggleUnsure, reveal, goTo])

  if (error) {
    return (
      <div className="page">
        <ErrorNote>{error}</ErrorNote>
      </div>
    )
  }
  if (!session) return <Loading label="Opening your attempt" />

  const total = session.questions.length
  const onReview = index >= total
  const q = onReview ? null : session.questions[index]
  const isAnswered = isDone
  const unsure = session.questions.filter((x) => x.unsure)
  const answered = session.questions.filter(isAnswered).length
  const unanswered = session.questions.filter((x) => !isAnswered(x))
  const writtenToMark = session.settings.aiMarking ? session.questions.filter((x) => x.type === 'written' && x.writtenAnswer.trim() && !x.feedback?.written?.marking).length : 0
  const flagged = session.questions.filter((x) => x.flagged)
  const remaining = limit !== null ? Math.max(0, limit - elapsed) : cramLeft
  // Blank answers: worth a warning when a guess can't cost marks; no nagging when wrong ticks do.
  const blanks = session.settings.warnUnanswered ?? null
  const pace = session.settings.showPace && session.settings.paceSeconds ? session.settings.paceSeconds : null
  // On pace while the time used fits the budget for the questions answered plus the one in hand.
  const paceGap = pace !== null ? pace * (answered + 1) - elapsed : null

  return (
    <QuizAssetsProvider assets={session.assets}>
    <div className="take">
      <header className="take-bar">
        <button type="button" className="btn btn-secondary take-exit" onClick={() => setExitOpen(true)} aria-label="Exit quiz">
          Save and exit
        </button>
        <div className="take-title">
          <Swatch colour={session.moduleColour} />
          <span className="take-quiz">{session.quizTitle}</span>
          <span className="take-sub muted">{session.moduleName}</span>
          {session.isPractice ? (
            <span className="tag tag-practice">Practice</span>
          ) : (
            <span className="take-sub faint">Attempt {session.projectedAttemptNumber}</span>
          )}
        </div>
        <span className="take-progress muted num" aria-label={`${answered} of ${total} answered`}>
          {answered} of {total} answered
        </span>
        <div
          className={
            remaining !== null && remaining <= 60
              ? 'take-timer is-low'
              : remaining !== null && session.settings.timeWarning && remaining <= WARN_AT
                ? 'take-timer is-warn'
                : 'take-timer'
          }
          role="timer"
          aria-label={remaining !== null ? 'Time remaining' : 'Time elapsed'}
          data-testid="timer"
        >
          <Icon name="clock" size={16} />
          <span className="num">{fmtClock(remaining ?? elapsed)}</span>
        </div>
        {cramLeft === null ? <button
          type="button"
          className="btn btn-ghost btn-sm take-pause"
          onClick={togglePause}
          aria-pressed={paused}
          data-testid="pause"
        >
          <Icon name={paused ? 'play' : 'pause'} size={14} /> {paused ? 'Resume' : 'Pause'}
        </button> : null}
        {paceGap !== null ? (
          <span
            className={paceGap >= 0 ? 'take-pace is-on' : 'take-pace is-behind'}
            data-testid="pace-indicator"
            title={`Target ${fmtDuration(pace!)} a question`}
          >
            {paceGap >= 0 ? 'On pace' : `Behind ${fmtDuration(-paceGap)}`}
          </span>
        ) : null}
        <span className={`take-save take-save-${saveState}`} aria-live="polite">
          {saveState === 'saving' ? 'Saving…' : saveState === 'error' ? 'Not saved' : 'Saved'}
        </span>
      </header>

      {paused ? (
        <section className="take-paused" aria-labelledby="paused-h" data-testid="paused">
          <Icon name="pause" size={28} />
          <h1 id="paused-h" className="take-paused-title">
            Paused
          </h1>
          <p className="muted">
            The clock has stopped at <span className="num">{fmtClock(remaining ?? elapsed)}</span>
            {remaining !== null ? ' left' : ''}. Your answers are saved. The questions are hidden until you carry on.
          </p>
          <button type="button" className="btn btn-primary" onClick={togglePause} autoFocus data-testid="resume">
            <Icon name="play" size={14} /> Resume
          </button>
        </section>
      ) : null}
      {cram ? <CramTimeUp secondsLeft={cramLeft} unanswered={unanswered.length} busy={submitting} onStop={() => void submit()} /> : null}
      <div className="take-body" hidden={paused}>
        <nav className={total > 30 ? 'navigator is-compact' : 'navigator'} aria-label="Questions">
          {total >= 20 ? (
            <div className="nav-filter" role="group" aria-label="Show questions">
              {(
                [
                  ['all', `All ${total}`],
                  ['unanswered', `Unanswered ${unanswered.length}`],
                  ['flagged', `Flagged ${flagged.length}`]
                ] as const
              ).map(([k, label]) => (
                <button key={k} type="button" className={navFilter === k ? 'chip is-on' : 'chip'} aria-pressed={navFilter === k} onClick={() => setNavFilter(k)}>
                  {label}
                </button>
              ))}
            </div>
          ) : null}
          <ol>
            {session.questions.map((x, i) => {
              if (navFilter === 'unanswered' && isAnswered(x) && i !== index) return null
              if (navFilter === 'flagged' && !x.flagged && i !== index) return null
              const cls = [
                'nav-q',
                i === index ? 'is-current' : '',
                hasAnswer(x) ? 'is-answered' : '',
                x.unsure ? 'is-unsure' : '',
                x.flagged ? 'is-flagged' : '',
                x.feedback ? (x.feedback.isCorrect ? 'is-right' : 'is-wrong') : '',
                x.group ? (x.group.index === 1 ? 'in-group is-group-start' : x.group.index === x.group.size ? 'in-group is-group-end' : 'in-group') : ''
              ]
                .filter(Boolean)
                .join(' ')
              return (
                <li key={x.id}>
                  <button
                    type="button"
                    className={cls}
                    onClick={() => goTo(i)}
                    aria-current={i === index ? 'step' : undefined}
                    aria-label={`Question ${i + 1}${x.unsure ? ', I don’t know' : isAnswered(x) ? ', answered' : ', not answered'}${x.flagged ? ', flagged' : ''}${x.group ? `, part ${x.group.index} of ${x.group.size} sharing one stem` : ''}`}
                  >
                    <span className="num">{i + 1}</span>
                  </button>
                </li>
              )
            })}
            <li>
              <button
                type="button"
                className={onReview ? 'nav-q nav-q-submit is-current' : 'nav-q nav-q-submit'}
                onClick={() => goTo(total)}
                aria-label="Review and submit"
              >
                <Icon name="check" size={14} weight={2.4} />
              </button>
            </li>
          </ol>
        </nav>

        {q ? (
          <article className="question" aria-labelledby="q-prompt" key={q.id}>
            <p className="question-meta">
              <span className="question-n num">
                Question {index + 1} of {total}
              </span>
              {q.topic ? `, ${q.topic}` : ''}, {TYPE_WORDS[q.type]}, {fmtMarks(q.marks)} {q.marks === 1 ? 'mark' : 'marks'}
              {q.type === 'multi' || q.type === 'match' ? <span className="faint">, {SCORING_LABEL[q.scoring].toLowerCase()}</span> : null}
              {q.flagged ? <span className="tag tag-flag">Flagged</span> : null}
            </p>
            {q.group ? <GroupStem group={q.group} first={index - q.group.index + 2} /> : null}
            <QuestionImage src={q.image} />
            <h1 id="q-prompt" className="question-prompt">
              <RichText text={q.prompt} large />
            </h1>
            {q.type === 'short' ? (
              <ShortAnswer
                key={`${q.id}-${boxes}`}
                q={q}
                attemptId={session.id}
                saves={saves}
                onChange={(text) => updateQuestion(q.id, { writtenAnswer: text, unsure: false })}
                onWorking={(text) => updateQuestion(q.id, { working: text, unsure: false })}
                onSaveState={setSaveState}
              />
            ) : null}
            {q.type === 'written' ? (
              <WrittenAnswer
                key={`${q.id}-${boxes}`}
                q={q}
                attemptId={session.id}
                saves={saves}
                onChange={(text) => updateQuestion(q.id, { writtenAnswer: text, unsure: false })}
                onSaveState={setSaveState}
              />
            ) : null}
            {q.type === 'match' ? <MatchAnswerBox q={q} onChange={(a) => answerMatch(q, a)} /> : null}
            {typed(q) || q.type === 'match' ? null : (
            <div
              className={`options options-${q.type}`}
              role={q.type === 'single' ? 'radiogroup' : 'group'}
              aria-labelledby="q-prompt"
            >
              {q.options.map((o, i) => {
                const on = q.selected.includes(o.id)
                const fb = q.feedback
                const isRight = fb?.correctOptionIds.includes(o.id) ?? false
                const state = fb ? (isRight ? (on ? 'right' : 'missed') : on ? 'wrong' : 'idle') : on ? 'on' : 'idle'
                const om = fb?.optionMarks ? fb.optionMarks[o.id] : undefined
                const note = fb?.optionFeedback?.[o.id]
                const crossed = !fb && !on && isCrossed(q.id, o.id)
                return (
                  <div key={o.id} className="opt-row" role="presentation">
                  <button
                    type="button"
                    className={crossed ? `opt opt-${state} is-crossed` : `opt opt-${state}`}
                    role={q.type === 'single' ? 'radio' : 'checkbox'}
                    aria-checked={on}
                    aria-disabled={!!fb}
                    onClick={() => select(q, o.id)}
                    data-testid={`option-${o.label}`}
                  >
                    <span className={`opt-key opt-key-${q.type}`} aria-hidden="true">
                      {o.label}
                    </span>
                    <span className="opt-text">
                      <RichText text={o.text} large />
                      {crossed ? <span className="sr-only"> (crossed out)</span> : null}
                      {note ? (
                        <span className="opt-feedback">
                          <RichText text={note} />
                        </span>
                      ) : null}
                    </span>
                    {fb && (isRight || on || om !== undefined) ? (
                      <span className="opt-verdict">
                        {om !== undefined ? <OptionMarks marks={om} ticked={on} /> : null}
                        {isRight || on ? (isRight ? (on ? 'Correct' : 'Correct answer') : 'Not correct') : null}
                      </span>
                    ) : (
                      <kbd className="opt-hint" aria-hidden="true">
                        {i < 9 ? i + 1 : ''}
                      </kbd>
                    )}
                  </button>
                  {fb ? null : (
                    <button
                      type="button"
                      className="opt-cross"
                      aria-pressed={crossed}
                      aria-label={`Cross out ${o.label}`}
                      title={on ? 'This is your answer, so it can’t be crossed out' : crossed ? 'Bring it back' : 'Cross out'}
                      disabled={on}
                      onClick={() => cross(q.id, o.id, !crossed)}
                      data-testid={`cross-${o.label}`}
                    >
                      <Icon name={crossed ? 'retry' : 'close'} size={16} weight={2.2} />
                    </button>
                  )}
                  </div>
                )
              })}
            </div>
            )}

            {q.feedback && q.hint === null ? null : (
              <AnswerHelp q={q} busy={checking} onUnsure={() => toggleUnsure(q.id)} onHint={() => showHint(q)} />
            )}

            {q.feedback?.written ? <WrittenFeedback q={q} aiMarking={!!session.settings.aiMarking} /> : null}

            {q.feedback && !q.feedback.written ? (
              <div className={q.unsure ? 'feedback is-unsure' : q.feedback.isCorrect ? 'feedback is-right' : 'feedback is-wrong'} role="status">
                <p className="feedback-verdict">
                  <Icon name={q.unsure ? 'info' : q.feedback.isCorrect ? 'check' : 'cross'} size={18} weight={2.4} />
                  {q.unsure
                    ? 'You said you don’t know, so here is the answer.'
                    : q.feedback.isCorrect
                      ? 'Correct.'
                      : q.feedback.marksAwarded > 0
                        ? `Partly right: ${fmtMarks(q.feedback.marksAwarded)} of ${fmtMarks(q.marks)} marks.`
                        : 'Not quite.'}
                </p>
                {q.feedback.acceptedAnswers ? (
                  <p className="accepted small">
                    <span className="mini-h">{q.feedback.acceptedAnswers.length === 1 ? 'Accepted answer' : 'Accepted answers'}</span>{' '}
                    {q.feedback.acceptedAnswers.map((a, i) => (
                      <span key={i}>
                        {i ? ', ' : ''}
                        <RichText text={a} />
                      </span>
                    ))}
                  </p>
                ) : null}
                {q.feedback.explanation ? (
                  <p className="feedback-expl">
                    <RichText text={q.feedback.explanation} />
                  </p>
                ) : null}
              </div>
            ) : null}

            <footer className="question-foot">
              <button type="button" className="btn btn-secondary btn-lg" onClick={() => goTo(index - 1)} disabled={index === 0}>
                Previous
              </button>
              <button
                type="button"
                className={q.flagged ? 'btn btn-secondary btn-lg flag-btn is-on' : 'btn btn-secondary btn-lg flag-btn'}
                aria-pressed={q.flagged}
                onClick={() => toggleFlag(q)}
              >
                <Icon name="flag" size={16} />
                {q.flagged ? 'Flagged' : 'Flag to review'}
              </button>
              {session.settings.feedback === 'each' && !q.feedback ? (
                <button
                  type="button"
                  className="btn btn-primary btn-lg question-next"
                  disabled={!isAnswered(q) || checking}
                  onClick={() => void reveal(q)}
                >
                  {checking ? 'Marking…' : 'Check answer'}
                </button>
              ) : (
                <button type="button" className="btn btn-primary btn-lg question-next" onClick={() => goTo(index + 1)} data-testid="next">
                  {index === total - 1 ? (roundChecked ? 'Finish round' : 'Review answers') : 'Next question'}
                </button>
              )}
            </footer>
            <p className="hint-keys muted small">
              {typed(q)
                ? `Keys: Esc leaves the answer box, then the arrow keys move between questions, F flags${q.feedback ? '' : ' and ? is “I don’t know”'}.`
                : q.type === 'match'
                  ? 'Keys: Tab moves between the items; the arrow keys choose within a list. F flags' + (q.feedback ? '.' : ' and ? is “I don’t know”, outside a list.')
                  : `Keys: ${q.options.length <= 9 ? `1 to ${q.options.length}` : '1 to 9'} or the option letter${q.options.length > 5 ? ' (not F)' : ''} choose an option${q.feedback ? '' : ', Shift and its number crosses it out'}, Enter goes ${session.settings.feedback === 'each' && !q.feedback ? 'on' : 'to the next question'}, F flags it${q.feedback ? '' : ', ? is “I don’t know”'}.`}
            </p>
          </article>
        ) : (
          <section className="review-submit" aria-labelledby="submit-h">
            <h1 id="submit-h" className="page-title">Ready to submit?</h1>
            <p className="lede">
              {unsure.length
                ? `${answered - unsure.length} of ${total} questions answered, and “I don’t know” for ${unsure.length}.`
                : answered === total
                  ? `All ${total} questions answered.`
                  : `${answered} of ${total} questions answered.`}{' '}
              {flagged.length ? `${flagged.length} flagged for another look.` : ''}
            </p>
            {unanswered.length ? (
              <div className="submit-list">
                <h2 className="mini-h">Unanswered</h2>
                <ul className="jump-list">
                  {unanswered.map((x) => (
                    <li key={x.id}>
                      <button type="button" className="jump" onClick={() => goTo(session.questions.indexOf(x))}>
                        <span className="num">{session.questions.indexOf(x) + 1}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className={blanks === true ? 'small blank-warn' : 'muted small'} data-testid="blank-note">
                  {cram
                    ? 'Unanswered questions are left out of the round.'
                    : blanks === true
                    ? 'Unanswered questions score zero, and a wrong answer costs nothing here, so a guess can only help.'
                    : blanks === false
                      ? 'Leaving a question blank is safe here: a wrong answer can cost marks, a blank never does.'
                      : 'Unanswered questions score zero.'}
                </p>
              </div>
            ) : null}
            {unsure.length ? (
              <div className="submit-list" data-testid="unsure-list">
                <h2 className="mini-h">I don’t know</h2>
                <ul className="jump-list">
                  {unsure.map((x) => (
                    <li key={x.id}>
                      <button type="button" className="jump jump-unsure" onClick={() => goTo(session.questions.indexOf(x))}>
                        <span className="num">{session.questions.indexOf(x) + 1}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="muted small">These score zero. If something has come back to you, go back and answer.</p>
              </div>
            ) : null}
            {session.questions.some((x) => x.type === 'written' && !x.unsure) ? (
              <p className="muted small submit-note">
                {session.settings.aiMarking
                  ? `Written answers are marked by the AI against each mark scheme when you submit${writtenToMark > 2 ? '; this can take a minute' : ''}. You can change any mark afterwards.`
                  : 'You will mark your written answers yourself against the mark scheme on the next page.'}
              </p>
            ) : null}
            {flagged.length ? (
              <div className="submit-list">
                <h2 className="mini-h">Flagged</h2>
                <ul className="jump-list">
                  {flagged.map((x) => (
                    <li key={x.id}>
                      <button type="button" className="jump jump-flag" onClick={() => goTo(session.questions.indexOf(x))}>
                        <span className="num">{session.questions.indexOf(x) + 1}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <div className="submit-actions">
              <button type="button" className="btn btn-ghost" onClick={() => goTo(total - 1)}>
                <Icon name="arrowLeft" size={16} /> Back to questions
              </button>
              <button
                type="button"
                className="btn btn-primary btn-xl"
                onClick={() => (blanks === true && unanswered.length > 0 ? setBlankOpen(true) : void submit())}
                disabled={submitting}
                data-testid="submit"
              >
                {submitting ? (writtenToMark ? 'Marking written answers…' : 'Submitting…') : cram ? 'Finish round' : 'Submit attempt'}
              </button>
            </div>
          </section>
        )}
      </div>

      <Dialog
        open={blankOpen}
        onClose={() => setBlankOpen(false)}
        title={`${plural(unanswered.length, 'question')} not answered`}
        footer={
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void submit()} data-testid="submit-anyway">
              Submit anyway
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setBlankOpen(false)
                if (unanswered[0]) goTo(session.questions.indexOf(unanswered[0]))
              }}
              data-testid="answer-blanks"
            >
              Answer them
            </button>
          </>
        }
      >
        <p>
          {unanswered.length === 1 ? 'Question' : 'Questions'} {unanswered.map((x) => session.questions.indexOf(x) + 1).join(', ')}{' '}
          {unanswered.length === 1 ? 'has' : 'have'} no answer. This quiz has no penalty for a wrong
          answer, so a blank scores the same as a wrong guess: pick the likeliest option before you submit.
        </p>
      </Dialog>

      <Dialog
        open={exitOpen}
        onClose={() => setExitOpen(false)}
        title="Leave this attempt?"
        footer={
          <>
            <button
              type="button"
              className="btn btn-ghost btn-danger"
              onClick={async () => {
                submittedRef.current = true
                try {
                  await api('attempts:abandon', { id: session.id })
                } catch (e) {
                  submittedRef.current = false
                  toast(errorMessage(e), 'bad')
                  return
                }
                toast('Attempt discarded.', 'info')
                go(cram && cram.round > 1 ? { name: 'cram', attemptId: session.id } : session.settings.set ? { name: 'module', id: session.moduleId } : { name: 'quiz', id: session.quizId }, true)
              }}
            >
              Discard attempt
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setExitOpen(false)}>
              Keep going
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                await Promise.all([saves.flush(), flush()])
                go({ name: 'dashboard' })
              }}
              data-testid="save-exit"
            >
              Save and exit
            </button>
          </>
        }
      >
        <p>
          Your answers are saved as you go. Save and exit to resume later from the dashboard, or discard the attempt
          so it is not counted.{cramLeft ? ' Your cram time keeps running while you are away.' : ''}
        </p>
      </Dialog>
    </div>
    </QuizAssetsProvider>
  )
}

/** Under the answer: "I don't know", and a hint when this attempt offers one. */
function AnswerHelp({ q, busy, onUnsure, onHint }: { q: SessionQuestion; busy: boolean; onUnsure: () => void; onHint: () => Promise<boolean> }) {
  const hintRef = useRef<HTMLDivElement | null>(null)
  const [asked, setAsked] = useState(false)
  // The button goes when the hint comes, so the focus moves to the hint rather than nowhere.
  useEffect(() => {
    if (asked && q.hint !== null) hintRef.current?.focus()
  }, [asked, q.hint])
  return (
    <div className="answer-help">
      {q.feedback ? null : (
        <div className="answer-help-row">
          <button
            type="button"
            className={q.unsure ? 'btn btn-secondary btn-sm unsure-btn is-on' : 'btn btn-secondary btn-sm unsure-btn'}
            aria-pressed={q.unsure}
            disabled={busy}
            onClick={onUnsure}
            data-testid="unsure"
          >
            I don’t know <kbd aria-hidden="true">?</kbd>
          </button>
          {q.hasHint && q.hint === null ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled={busy || asked}
              onClick={() => {
                setAsked(true)
                void onHint().then(setAsked)
              }}
              data-testid="show-hint"
            >
              Show a hint
            </button>
          ) : null}
          {q.unsure ? (
            <span className="muted small" role="status">
              This scores zero. Answer it, or press “I don’t know” again, to undo.
            </span>
          ) : null}
        </div>
      )}
      {q.hint !== null ? (
        <div className="hint-box" role="note" aria-label="Hint" tabIndex={-1} ref={hintRef} data-testid="hint">
          <span className="mini-h">Hint</span>
          <RichText text={q.hint} />
        </div>
      ) : null}
    </div>
  )
}

function WrittenAnswer({
  q,
  attemptId,
  saves,
  onChange,
  onSaveState
}: {
  q: SessionQuestion
  attemptId: number
  saves: TypedSaves
  onChange: (text: string) => void
  onSaveState: (s: 'saved' | 'saving' | 'error') => void
}) {
  const [text, setText] = useState(q.writtenAnswer)
  const locked = !!q.feedback
  const key = `answer-${q.id}`
  const save = useCallback(
    (value: string): Promise<void> => {
      onSaveState('saving')
      return api('attempts:answerWritten', { attemptId, questionId: q.id, text: value })
        .then(() => onSaveState('saved'))
        .catch(() => onSaveState('error'))
    },
    [attemptId, q.id, onSaveState]
  )
  useEffect(
    () => () => {
      // Save immediately when leaving the question.
      void saves.flush(key)
    },
    [saves, key]
  )
  const words = text.trim() ? text.trim().split(/\s+/).length : 0
  return (
    <div className="written-answer">
      <label className="sr-only" htmlFor={`wa-${q.id}`}>
        Your answer
      </label>
      <textarea
        id={`wa-${q.id}`}
        className="input textarea written-input"
        rows={8}
        maxLength={8000}
        value={text}
        readOnly={locked}
        placeholder="Type your answer. Aim for the points a marker would look for."
        onChange={(e) => {
          const v = e.target.value
          setText(v)
          onChange(v)
          onSaveState('saving')
          saves.queue(key, () => save(v), 600)
        }}
        data-testid="written-input"
      />
      <div className="written-meta faint small">
        <span className="num">{words} {words === 1 ? 'word' : 'words'}</span>
        <span>
          Worth {fmtMarks(q.marks)} {q.marks === 1 ? 'mark' : 'marks'}. Keyboard shortcuts pause while you type; press <kbd>Esc</kbd> to leave the box.
        </span>
      </div>
    </div>
  )
}

function WrittenFeedback({ q, aiMarking }: { q: SessionQuestion; aiMarking: boolean }) {
  const w = q.feedback?.written
  if (!w) return null
  const m = w.marking
  const total = m ? m.points.reduce((s, p) => s + p.awarded, 0) : null
  return (
    <div className={`feedback feedback-written ${q.unsure ? 'is-unsure' : m ? (total !== null && total >= q.marks ? 'is-right' : 'is-wrong') : ''}`} role="status">
      {m ? (
        <p className="feedback-verdict">
          {fmtMarks(total ?? 0)} of {fmtMarks(q.marks)} marks
          <span className="faint small">
            {' · '}
            {m.markedBy === 'ai'
              ? 'marked by AI'
              : m.markedBy === 'claude'
                ? 'marked by Claude'
                : q.unsure
                  ? 'you said you don’t know'
                  : m.markedBy === 'auto'
                  ? q.type === 'short'
                    ? total !== null && total >= q.marks
                      ? 'right final answer'
                      : 'wrong final answer, no working'
                    : 'no answer'
                  : 'marked by you'}
          </span>
        </p>
      ) : q.type === 'short' ? (
        <p className="feedback-verdict">The final answer is wrong, so your working will be marked after you submit.</p>
      ) : (
        <p className="feedback-verdict">
          {aiMarking ? 'The AI could not mark this answer. ' : ''}Mark it yourself on the results page.
        </p>
      )}
      {q.feedback?.acceptedAnswers ? (
        <p className="accepted small">
          <span className="mini-h">{q.feedback.acceptedAnswers.length === 1 ? 'Accepted answer' : 'Accepted answers'}</span>{' '}
          {q.feedback.acceptedAnswers.map((a, i) => (
            <span key={i}>
              {i ? ', ' : ''}
              <RichText text={a} />
            </span>
          ))}
        </p>
      ) : null}
      <MarkingTable scheme={w.markScheme} marking={m} />
      {m?.feedback ? <p className="feedback-expl"><RichText text={m.feedback} /></p> : null}
      {w.modelAnswer ? (
        <div className="model-answer">
          <span className="mini-h">{q.type === 'short' ? 'Worked solution' : 'Model answer'}</span>
          <p>
            <RichText text={w.modelAnswer} />
          </p>
        </div>
      ) : null}
    </div>
  )
}

function ShortAnswer({
  q,
  attemptId,
  saves,
  onChange,
  onWorking,
  onSaveState
}: {
  q: SessionQuestion
  attemptId: number
  saves: TypedSaves
  onChange: (text: string) => void
  onWorking: (text: string) => void
  onSaveState: (s: 'saved' | 'saving' | 'error') => void
}) {
  const [text, setText] = useState(q.writtenAnswer)
  const locked = !!q.feedback
  const key = `answer-${q.id}`
  const save = useCallback(
    (value: string): Promise<void> => {
      onSaveState('saving')
      return api('attempts:answerWritten', { attemptId, questionId: q.id, text: value })
        .then(() => onSaveState('saved'))
        .catch(() => onSaveState('error'))
    },
    [attemptId, q.id, onSaveState]
  )
  useEffect(
    () => () => {
      // Save immediately when leaving the question.
      void saves.flush(key)
    },
    [saves, key]
  )
  const fb = q.feedback
  const inputRef = useRef<HTMLInputElement | null>(null)
  const change = (v: string): void => {
    setText(v)
    onChange(v)
    onSaveState('saving')
    saves.queue(key, () => save(v), 500)
  }
  // Where the cursor goes after a symbol is inserted. Placed as soon as the new text is in the
  // box, before any key typed next is handled (a later frame could move it after that typing).
  const caret = useRef<number | null>(null)
  useLayoutEffect(() => {
    const el = inputRef.current
    if (caret.current === null || !el) return
    el.focus()
    el.setSelectionRange(caret.current, caret.current)
    caret.current = null
  }, [text])
  const insert = (sym: string): void => {
    const el = inputRef.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const v = (text.slice(0, start) + sym + text.slice(end)).slice(0, 500)
    if (v === text) {
      // At the length limit nothing changes, so there is no new text to wait for.
      el?.focus()
      return
    }
    caret.current = Math.min(start + sym.length, v.length)
    change(v)
  }
  return (
    <div className="short-answer">
      <label className="sr-only" htmlFor={`sa-${q.id}`}>
        Your answer
      </label>
      <input
        id={`sa-${q.id}`}
        className={`input${fb ? (fb.isCorrect ? ' is-right' : ' is-wrong') : ''}`}
        type="text"
        autoComplete="off"
        spellCheck={false}
        maxLength={500}
        value={text}
        readOnly={locked}
        placeholder="Type your answer"
        ref={inputRef}
        onChange={(e) => change(e.target.value)}
        data-testid="short-input"
      />
      {locked ? null : (
        <div className="palette" role="group" aria-label="Insert a symbol">
          {PALETTE.map((sym) => (
            <button
              key={sym}
              type="button"
              className="palette-key"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insert(sym)}
              aria-label={`Insert ${sym}`}
            >
              {sym}
            </button>
          ))}
        </div>
      )}
      <span className="faint small">
        Worth {fmtMarks(q.marks)} {q.marks === 1 ? 'mark' : 'marks'}. Case and spacing do not matter; for logic, v ^ -&gt; &lt;-&gt; ~ work as well as the symbols. Press <kbd>Esc</kbd> to leave the box.
      </span>
      {q.takesWorking ? <WorkingBox q={q} attemptId={attemptId} saves={saves} onChange={onWorking} onSaveState={onSaveState} /> : null}
    </div>
  )
}

/** Working for a short answer: marked against the mark scheme for method marks if the final answer is wrong. */
function WorkingBox({
  q,
  attemptId,
  saves,
  onChange,
  onSaveState
}: {
  q: SessionQuestion
  attemptId: number
  saves: TypedSaves
  onChange: (text: string) => void
  onSaveState: (s: 'saved' | 'saving' | 'error') => void
}) {
  const [text, setText] = useState(q.working)
  const locked = !!q.feedback
  const key = `working-${q.id}`
  const save = useCallback(
    (value: string): Promise<void> => {
      onSaveState('saving')
      return api('attempts:saveWorking', { attemptId, questionId: q.id, text: value })
        .then(() => onSaveState('saved'))
        .catch(() => onSaveState('error'))
    },
    [attemptId, q.id, onSaveState]
  )
  useEffect(
    () => () => {
      // Save immediately when leaving the question.
      void saves.flush(key)
    },
    [saves, key]
  )
  return (
    <div className="working">
      <label className="mini-h" htmlFor={`wk-${q.id}`}>
        Working (optional)
      </label>
      <textarea
        id={`wk-${q.id}`}
        className="input textarea working-input"
        rows={5}
        maxLength={8000}
        value={text}
        readOnly={locked}
        placeholder="Show your steps. If the final answer is wrong, correct steps can still earn marks."
        onChange={(e) => {
          const v = e.target.value
          setText(v)
          onChange(v)
          onSaveState('saving')
          saves.queue(key, () => save(v), 600)
        }}
        data-testid="working-input"
      />
    </div>
  )
}

/** A matching question: a list of choices and, for each item, a dropdown to pick one. */
function MatchAnswerBox({ q, onChange }: { q: SessionQuestion; onChange: (a: MatchAnswer) => void }) {
  const fb = q.feedback
  return (
    <div className="match">
      <MatchChoices options={q.options} />
      <ol className="match-items">
        {q.items.map((item, i) => {
          const chosen = q.matchAnswer[i] ?? null
          const right = fb?.correctMatch?.[i]
          // Nothing was matched wrongly after "I don't know": the answers show without the red.
          const state = fb ? (q.unsure ? 'idle' : chosen === right ? 'right' : 'wrong') : chosen !== null ? 'on' : 'idle'
          const rightLabel = right !== undefined ? q.options.find((o) => o.id === right)?.label : undefined
          return (
            <li key={i} className={`match-item match-${state}`}>
              <span className="match-n num" aria-hidden="true">
                {i + 1}
              </span>
              <span className="match-text">
                <RichText text={item} />
              </span>
              <label className="sr-only" htmlFor={`m-${q.id}-${i}`}>
                Match for item {i + 1}
              </label>
              <select
                id={`m-${q.id}-${i}`}
                className="input match-select"
                value={chosen ?? ''}
                disabled={!!fb}
                onChange={(e) => {
                  const next = [...q.matchAnswer]
                  next[i] = e.target.value === '' ? null : Number(e.target.value)
                  onChange(next)
                }}
                data-testid={`match-${i + 1}`}
              >
                <option value="">Choose…</option>
                {q.options.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label}. {plain(o.text)}
                  </option>
                ))}
              </select>
              {fb ? (
                <span className="match-verdict small">
                  {q.unsure ? null : <Icon name={state === 'right' ? 'check' : 'cross'} size={14} weight={2.4} />}
                  {state === 'right' ? 'Right' : `Answer: ${rightLabel ?? '—'}`}
                </span>
              ) : null}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/** Text for a dropdown, which cannot show Markdown or maths: keep the source, shortened. */
function plain(text: string): string {
  const t = text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim()
  return t.length > 60 ? `${t.slice(0, 57)}…` : t
}
