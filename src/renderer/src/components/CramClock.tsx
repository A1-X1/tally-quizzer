import { useEffect, useState } from 'react'
import { cramSecondsLeft } from '../../../shared/cram'
import type { CramInfo } from '../../../shared/types'

/** Seconds left in a cram session, counting down; null without a session or a limit. */
export function useCramClock(cram: CramInfo | undefined): number | null {
  const [, tick] = useState(0)
  const timed = !!cram && cram.minutes !== null
  useEffect(() => {
    if (!timed) return
    const t = setInterval(() => tick((n) => n + 1), 1000)
    return () => clearInterval(t)
  }, [timed])
  return cram ? cramSecondsLeft(cram, new Date()) : null
}

/**
 * Time ran out during a round: finish it or stop now. It sits above the question and takes
 * neither the focus nor the keys, so an answer being typed carries on.
 */
export function CramTimeUp({ secondsLeft, unanswered, busy, onStop }: { secondsLeft: number | null; unanswered: number; busy: boolean; onStop: () => void }) {
  const [finishing, setFinishing] = useState(false)
  return (
    <div className="cram-up-slot" role="status">
      {secondsLeft === 0 && !finishing ? (
        <div className="cram-up" data-testid="cram-time-up">
          <p>
            <strong>Time’s up.</strong> Your answers are saved. Finish this round, or stop now
            {unanswered ? ` and leave out the ${unanswered === 1 ? 'question' : `${unanswered} questions`} you haven’t answered` : ''}.
          </p>
          <div className="cram-up-actions">
            <button type="button" className="btn btn-secondary btn-sm" onClick={() => setFinishing(true)} data-testid="cram-finish-round">
              Finish this round
            </button>
            <button type="button" className="btn btn-primary btn-sm" onClick={onStop} disabled={busy} data-testid="cram-stop">
              Stop now
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
