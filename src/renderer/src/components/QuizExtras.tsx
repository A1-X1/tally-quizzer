import { useId } from 'react'
import { reuseCount } from '../../../shared/makeQuizPrompt'
import { NEGATIVE_TOTAL, TRAP_MARK, WRONG_MARK } from '../../../shared/negativeMarking'
import type { GenerateFormat } from '../../../shared/types'
import { plural } from '../lib/format'
import { Toggle } from './ui'

// The two switches at the foot of Make with Claude: questions to use again, and negative marking.
// Both stay as last set, so they needn't be asked for every time.

export interface QuizExtras {
  negativeMarking: boolean
  reusePercent: number
}

const KEY = 'tally.makeQuiz.extras'

export function readExtras(): QuizExtras {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<QuizExtras>
    const p = Number(v.reusePercent)
    return { negativeMarking: v.negativeMarking === true, reusePercent: Number.isFinite(p) ? Math.min(100, Math.max(0, p)) : 0 }
  } catch {
    return { negativeMarking: false, reusePercent: 0 }
  }
}

export function saveExtras(v: QuizExtras): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(v))
  } catch {
    // Only the next form's starting point is lost.
  }
}

const loss = (n: number): string => `−${Math.abs(n)}`

export function QuizExtrasFields({
  value,
  onChange,
  count,
  format,
  available
}: {
  value: QuizExtras
  onChange: (v: QuizExtras) => void
  count: number
  format: GenerateFormat
  /** How many of the module's questions could be used again; null until known. */
  available: number | null
}) {
  const id = useId()
  const written = format === 'written'
  const kind = format === 'choice' ? 'multiple-choice question' : written ? 'written question' : 'question'
  const wanted = reuseCount(count, value.reusePercent, Infinity)
  const reused = reuseCount(count, value.reusePercent, available ?? 0)
  const none = available === 0
  const split =
    value.reusePercent === 0
      ? 'Every question is new.'
      : available === null
        ? ''
        : reused === count
          ? `All ${count} are reused.`
          : `${reused} reused and ${count - reused} new.`
  return (
    <div className="quiz-extras">
      <section className="quiz-extra" aria-labelledby={`${id}-reuse`}>
        <div className="quiz-extra-head">
          <label className="field-label" id={`${id}-reuse`} htmlFor={`${id}-range`}>
            Reuse questions from this module
          </label>
          <output className="num quiz-extra-value" htmlFor={`${id}-range`}>
            {none ? 0 : value.reusePercent}%
          </output>
        </div>
        <input
          id={`${id}-range`}
          type="range"
          min={0}
          max={100}
          step={5}
          value={none ? 0 : value.reusePercent}
          disabled={none}
          onChange={(e) => onChange({ ...value, reusePercent: Number(e.target.value) })}
          data-testid="reuse-percent"
        />
        <p className="field-hint" data-testid="reuse-split">
          {none ? (
            `There is no ${kind} in this module to reuse yet.`
          ) : (
            <>
              <strong>{split}</strong>{' '}
              {value.reusePercent > 0 && available !== null
                ? wanted > available
                  ? `This module has only ${plural(available, kind)} to choose from.`
                  : `Claude picks the best fit from this module’s ${plural(available, kind)}, starting with ones you got wrong. They keep their history.`
                : null}
            </>
          )}
        </p>
      </section>
      <section className="quiz-extra" aria-label="Negative marking">
        <div data-testid="negative-marking">
          <Toggle
            checked={value.negativeMarking && !written}
            onChange={(negativeMarking) => (written ? undefined : onChange({ ...value, negativeMarking }))}
            label="Negative marking"
            description={
              written
                ? 'Only for multiple-choice questions, so it is off for a written quiz.'
                : `Multiple-choice questions become “select all that apply”, worth ${NEGATIVE_TOTAL} marks each, and wrong ticks lose marks.`
            }
          />
        </div>
        {value.negativeMarking && !written ? (
          <div className="negative-rules" data-testid="negative-rules">
            <dl>
              <div>
                <dt>Right option</dt>
                <dd>
                  <span className="opt-marks is-gain">+{NEGATIVE_TOTAL} shared</span> such as 5 + 5, or 3 + 3 + 4
                </dd>
              </div>
              <div>
                <dt>Wrong option</dt>
                <dd>
                  <span className="opt-marks is-loss">{loss(WRONG_MARK)}</span>
                </dd>
              </div>
              <div>
                <dt>Tempting trap</dt>
                <dd>
                  <span className="opt-marks is-loss">{loss(TRAP_MARK)}</span> based on a common misconception
                </dd>
              </div>
              <div>
                <dt>Not ticked</dt>
                <dd>
                  <span className="opt-marks faint">0</span>
                </dd>
              </div>
            </dl>
            <p className="field-hint">
              Each question scores the total of what you tick, never below 0, so a bad one can’t cost you marks elsewhere. The marks stay hidden until you
              answer. Then every option shows its mark, and every wrong one says why it’s wrong.
              {format === 'mixed' ? ' Written, short-answer and matching questions keep their usual marks.' : ''}
            </p>
          </div>
        ) : null}
      </section>
    </div>
  )
}
