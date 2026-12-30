import { useEffect, useState } from 'react'
import { describeAnswer } from '../../../shared/answers'
import type { MarkingMode, MarkPoint, ParsedQuestion, QuestionGroup, QuestionType, SessionOption } from '../../../shared/types'
import { fmtMarks } from '../lib/format'
import '../styles/hint-preview.css'
import { useHints } from './Hints'
import { QuestionImage, RichText } from './RichText'

/** How each scoring mode is named on screen. */
export const SCORING_LABEL: Record<MarkingMode, string> = {
  strict: 'All or nothing',
  moodle: 'Partial credit',
  custom: 'Marks per option',
  partial: 'Classic partial'
}

/** One line on how a mode scores, for settings and help. */
export const SCORING_HINT: Record<MarkingMode, string> = {
  strict: 'Full marks only for exactly the right answer.',
  moodle: 'A share of the marks for each right tick, minus a share for each wrong one, never below zero (as in Moodle).',
  custom: 'The marks in the option_marks column, added up; between zero and the question’s marks.',
  partial: 'Tally’s original partial marking: right ticks minus wrong ticks, over the number of right options.'
}

const NARROW = '(max-width: 640px)'

/**
 * The stem a group of questions shares: text, an image or a table. Open on wide screens and
 * folded on phones, where it would push the question off screen; either way it can be toggled.
 */
export function GroupStem({ group, first }: { group: QuestionGroup; first: number }) {
  const [open, setOpen] = useState(() => !window.matchMedia?.(NARROW).matches)
  useEffect(() => {
    const mq = window.matchMedia?.(NARROW)
    if (!mq) return
    const on = (e: MediaQueryListEvent): void => setOpen(!e.matches)
    mq.addEventListener('change', on)
    return () => mq.removeEventListener('change', on)
  }, [])
  if (!group.stem) return null
  const last = first + group.size - 1
  return (
    <details className="group-stem" open={open} onToggle={(e) => setOpen((e.currentTarget as HTMLDetailsElement).open)}>
      <summary>
        <span className="mini-h">
          For questions {first} to {last}
        </span>
        <span className="faint small"> · part {group.index} of {group.size}</span>
      </summary>
      <div className="group-stem-body">
        <RichText text={group.stem} />
      </div>
    </details>
  )
}

/** The choices of a matching question, each with its letter. */
export function MatchChoices({ options }: { options: Pick<SessionOption, 'id' | 'label' | 'text'>[] }) {
  return (
    <ul className="match-choices" aria-label="Choices">
      {options.map((o) => (
        <li key={o.id}>
          <span className="opt-key opt-key-single" aria-hidden="true">
            {o.label}
          </span>
          <RichText text={o.text} />
        </li>
      ))}
    </ul>
  )
}

export function TypeBadge({ type }: { type: QuestionType }) {
  if (type === 'match') {
    return (
      <span className="type-badge type-multi">
        <span className="type-glyph type-glyph-box" aria-hidden="true" />
        Matching
      </span>
    )
  }
  if (type === 'short') {
    return (
      <span className="type-badge type-written">
        <span className="type-glyph type-glyph-line" aria-hidden="true" />
        Short answer
      </span>
    )
  }
  if (type === 'written') {
    return (
      <span className="type-badge type-written">
        <span className="type-glyph type-glyph-line" aria-hidden="true" />
        Written answer
      </span>
    )
  }
  return type === 'single' ? (
    <span className="type-badge type-single">
      <span className="type-glyph type-glyph-radio" aria-hidden="true" />
      Choose one
    </span>
  ) : (
    <span className="type-badge type-multi">
      <span className="type-glyph type-glyph-box" aria-hidden="true" />
      Select all that apply
    </span>
  )
}

/** A mark scheme as a numbered list of points with their marks. */
export function MarkSchemeList({ points }: { points: MarkPoint[] }) {
  return (
    <ol className="scheme">
      {points.map((p, i) => (
        <li key={i}>
          <span className="scheme-marks num">
            {fmtMarks(p.marks)} {p.marks === 1 ? 'mark' : 'marks'}
          </span>
          <RichText text={p.text} />
        </li>
      ))}
    </ol>
  )
}

/** What ticking an option is worth, once marked: +5 earned, −5 lost. */
export function OptionMarks({ marks, ticked }: { marks: number; ticked: boolean }) {
  const sign = marks > 0 ? '+' : marks < 0 ? '−' : '±'
  const cls = !ticked ? 'opt-marks faint' : marks > 0 ? 'opt-marks is-gain' : marks < 0 ? 'opt-marks is-loss' : 'opt-marks faint'
  return (
    <span className={cls} title={ticked ? (marks >= 0 ? 'Marks earned by this tick' : 'Marks lost by this tick') : 'Worth this if ticked'}>
      {sign}
      {fmtMarks(Math.abs(marks))}
      {ticked ? '' : ' if ticked'}
    </span>
  )
}

/** A hint in a preview, only for a student who has turned hints on. */
function PreviewHint({ text }: { text: string }) {
  const on = useHints()
  return on ? (
    <details className="qpreview-hint">
      <summary>Hint</summary>
      <RichText text={text} />
    </details>
  ) : null
}

/** A question before it is taken. With hideAnswers, only what the student will see. */
export function QuestionPreview({ q, hideAnswers = false }: { q: ParsedQuestion; hideAnswers?: boolean }) {
  return (
    <article className="qpreview">
      <header className="qpreview-head">
        <span className="faint num">Row {q.row}</span>
        <TypeBadge type={q.type} />
        <span className="faint num">
          {fmtMarks(q.marks)} {q.marks === 1 ? 'mark' : 'marks'}
        </span>
        {q.topic ? <span className="tag">{q.topic}</span> : null}
        {q.scoring ? <span className="tag">{SCORING_LABEL[q.scoring]}</span> : null}
        {q.group ? <span className="tag">Group {q.group}</span> : null}
      </header>
      {q.groupStem ? (
        <div className="group-stem group-stem-static">
          <RichText text={q.groupStem} />
        </div>
      ) : null}
      <QuestionImage src={q.image} />
      <div className="qpreview-prompt">
        <RichText text={q.prompt} large />
      </div>
      {q.type === 'short' && !hideAnswers ? (
        <p className="qpreview-model">
          <span className="mini-h">{(q.answers ?? []).length === 1 ? 'Accepted answer' : 'Accepted answers'}</span>{' '}
          {(q.answers ?? []).map((a) => describeAnswer(a, q.answerRules ?? null)).join(' · ')}
        </p>
      ) : null}
      {q.type === 'match' ? (
        <ol className="qpreview-items">
          {(q.items ?? []).map((item, i) => (
            <li key={i}>
              <RichText text={item} />
              {hideAnswers ? null : (
                <>
                  {' '}
                  <span className="faint">→</span> <strong>{q.matches?.[i]}</strong>
                </>
              )}
            </li>
          ))}
        </ol>
      ) : null}
      {q.type === 'written' && !hideAnswers ? (
        <div className="qpreview-written">
          <MarkSchemeList points={q.markScheme ?? []} />
          {q.modelAnswer ? (
            <p className="qpreview-model">
              <span className="mini-h">Model answer</span>
              <RichText text={q.modelAnswer} />
            </p>
          ) : null}
        </div>
      ) : null}
      <ul className="qpreview-options">
        {q.options.map((o) => (
          <li key={o.label} className={o.isCorrect && !hideAnswers ? 'is-correct' : ''}>
            <span className={`opt-key opt-key-${q.type}`}>{o.label}</span>
            <span className="qpreview-text">
              <RichText text={o.text} large />
              {o.feedback && !hideAnswers ? (
                <span className="opt-feedback">
                  <RichText text={o.feedback} />
                </span>
              ) : null}
            </span>
            {o.marks !== null && o.marks !== undefined && !hideAnswers ? <OptionMarks marks={o.marks} ticked /> : null}
            {o.pinned ? <span className="tag faint" title="Stays in place when options are shuffled">Pinned</span> : null}
            {o.isCorrect && !hideAnswers ? <span className="sr-only">(correct)</span> : null}
          </li>
        ))}
      </ul>
      {q.hint ? <PreviewHint text={q.hint} /> : null}
      {q.explanation && !hideAnswers ? (
        <div className="qpreview-expl">
          <RichText text={q.explanation} />
        </div>
      ) : null}
    </article>
  )
}
