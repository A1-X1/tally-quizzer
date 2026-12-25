import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { AttemptResult, MistakeExplanation } from '../../../shared/types'
import { FOLLOW_UP_MAX } from '../../../shared/mistakePrompt'
import { api, errorMessage } from '../api'
import { trackClaude, useClaudeActivity } from '../lib/claudeActivity'
import { ClaudeElapsed } from './ClaudeProgress'
import { ClaudeLogo } from './Brand'
import { RichText } from './RichText'
import '../styles/mistake-chat.css'

// The follow-up being answered. Kept outside the page: leaving the results doesn't stop it, and
// coming back shows it.
interface Asking {
  key: string
  question: string
  done: Promise<unknown>
}
let asking: Asking | null = null
const listeners = new Set<() => void>()
function setAsking(a: Asking | null): void {
  asking = a
  for (const l of listeners) l()
}
const useAsking = (): Asking | null =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    () => asking
  )

/** Claude's explanation as the start of a conversation: it scrolls, with a box below to ask more. */
export function MistakeChat({
  attemptId,
  questionId,
  mistake,
  onResult,
  children
}: {
  attemptId: number
  questionId: number
  mistake: MistakeExplanation
  onResult: (r: AttemptResult) => void
  /** The explanation. */
  children: ReactNode
}) {
  const key = `${attemptId}-${questionId}`
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const current = useAsking()
  const activity = useClaudeActivity()
  const mine = current?.key === key ? current : null
  const busyElsewhere = !mine && activity?.state === 'running'
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const last = useRef<HTMLDivElement>(null)

  // Asked before this page was opened: show the answer when it comes.
  useEffect(() => {
    if (asking?.key !== key) return
    let live = true
    void asking.done
      .catch(() => undefined)
      .then(() => api('attempts:result', { id: attemptId }))
      .then((r) => live && onResult(r))
      .catch(() => undefined)
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  // Show the newest question at the top of the area, with its answer below. Not on arriving:
  // the explanation comes first then.
  const answered = mistake.chat.length
  const seen = useRef({ answered, asked: !!mine })
  useLayoutEffect(() => {
    const before = seen.current
    seen.current = { answered, asked: !!mine }
    if ((answered > before.answered || (mine && !before.asked)) && box.current && last.current) box.current.scrollTop = last.current.offsetTop - 2
  }, [answered, mine])

  // The box grows with what is typed, up to a limit set by its style.
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [typed])

  const ask = async (): Promise<void> => {
    const question = typed.trim()
    if (!question || mine || busyElsewhere) return
    setError(null)
    try {
      if (!(await api('claude:status')).codeInstalled) {
        setError('Follow-up questions need Claude Code on this computer. Install it and sign in, then ask again.')
        return
      }
      const job = trackClaude('Answering', () => api('mistakes:ask', { attemptId, questionId, question }), errorMessage)
      setAsking({ key, question, done: job })
      setTyped('')
      onResult(await job)
    } catch (e) {
      const m = errorMessage(e)
      if (!/was stopped/i.test(m)) setError(m)
      // Give the question back, unless another has been started.
      setTyped((t) => t || question)
    } finally {
      setAsking(null)
      input.current?.focus({ preventScroll: true })
    }
  }

  const turns = [...mistake.chat, ...(mine ? [{ question: mine.question, answer: null, at: 'now' }] : [])]
  return (
    <section className="mchat" aria-label="Claude's explanation" data-testid="mistake-text">
      <div className="mchat-scroll" ref={box} tabIndex={0} role="group" aria-label="Conversation with Claude" data-testid="mistake-chat">
        <div className="mchat-claude">{children}</div>
        {turns.map((t, i) => (
          <div key={`${t.at}-${i}`} className="mchat-turn" ref={i === turns.length - 1 ? last : undefined}>
            <p className="mchat-you">
              <span className="sr-only">You asked: </span>
              {t.question}
            </p>
            {t.answer === null ? (
              <p className="mchat-thinking" role="status">
                <span className="spinner" aria-hidden="true" /> Claude is thinking <ClaudeElapsed />
              </p>
            ) : (
              <div className="mchat-claude" data-testid="mistake-answer">
                <RichText text={t.answer} />
              </div>
            )}
          </div>
        ))}
      </div>
      <div className="mchat-foot">
        {error ? (
          <p className="mchat-error small" role="alert">
            {error}
          </p>
        ) : null}
        <form
          className="mchat-box"
          onSubmit={(e) => {
            e.preventDefault()
            void ask()
          }}
        >
          <textarea
            ref={input}
            rows={1}
            value={typed}
            maxLength={FOLLOW_UP_MAX}
            placeholder="Ask a follow-up"
            aria-label="Ask a follow-up question"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              void ask()
            }}
            data-testid="mistake-follow-up"
          />
          <div className="mchat-bar">
            <span className="mchat-by">
              <ClaudeLogo size={14} /> Claude can be wrong. Check against your notes.
            </span>
            {mine ? (
              <button type="button" className="mchat-send" onClick={() => void api('claude:cancelMark')} aria-label="Stop" title="Stop">
                <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
                  <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
                </svg>
              </button>
            ) : (
              <button
                type="submit"
                className="mchat-send"
                disabled={!typed.trim() || busyElsewhere}
                aria-label="Send"
                title={busyElsewhere ? 'Claude is working on something else. Wait for it to finish.' : 'Send (Enter)'}
                data-testid="mistake-send"
              >
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 19V5m0 0-6 6m6-6 6 6" />
                </svg>
              </button>
            )}
          </div>
        </form>
      </div>
    </section>
  )
}
