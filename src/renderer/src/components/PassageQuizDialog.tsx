import { useEffect, useRef, useState, type SyntheticEvent } from 'react'
import { clampCount, DEFAULT_QUIZ_COUNT, MAX_QUIZ_COUNT, MIN_QUIZ_COUNT } from '../../../shared/passageQuizPrompt'
import type { PassageQuizRequest, QuizDraftRow } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { plural } from '../lib/format'
import { href } from '../lib/router'
import { ClaudeTask } from './Claude'
import { Icon } from './Icon'
import { Dialog, ErrorNote, Field, Loading, useLoad, useToast } from './ui'
import '../styles/page-quiz.css'

// "Quiz me on this page": choose how many questions, and Claude writes them as a draft. The run
// belongs to the app, not to this dialog, so closing it changes nothing but where the news appears.

/** The quiz being written now, so a dialog opened meanwhile shows that instead of failing. */
let running: Promise<QuizDraftRow | null> | null = null

/** Drafts by number and time: the number alone can be used again after one is discarded. */
const keyOf = (d: QuizDraftRow): string => `${d.id} ${d.createdAt}`

/** What a prompt pasted into Claude Desktop should lead to. */
interface Waiting {
  moduleId: number
  material: string
  before: Set<string>
}

async function arrived(w: Waiting): Promise<QuizDraftRow | null> {
  const drafts = await api('drafts:list', { moduleId: w.moduleId })
  return drafts.find((d) => !w.before.has(keyOf(d)) && d.materials.length === 1 && d.materials[0] === w.material) ?? null
}

const WATCH_MS = 30 * 60_000

/** Keep looking for a quiz from Claude Desktop once the dialog that asked for it has gone. */
function watch(w: Waiting, tell: (d: QuizDraftRow) => void): void {
  const until = Date.now() + WATCH_MS
  const timer = window.setInterval(() => {
    if (Date.now() > until) return window.clearInterval(timer)
    void arrived(w)
      .then((d) => {
        if (!d) return
        window.clearInterval(timer)
        tell(d)
      })
      .catch(() => undefined)
  }, 3000)
}

const FROM: Record<PassageQuizRequest['from'], string> = {
  selection: 'the text you selected',
  page: 'the whole page',
  highlights: 'your highlights'
}

/** React passes a dialog's cancel event up to the dialog around it; its types only know it on <dialog>. */
const innerCancel = { onCancel: (e: SyntheticEvent) => e.stopPropagation() }

/** Make a draft quiz from selected text, a page or highlights. */
export function PassageQuizDialog({
  request,
  label,
  moduleId,
  onClose
}: {
  request: Omit<PassageQuizRequest, 'count'>
  label: string
  moduleId: number
  onClose: () => void
}) {
  const toast = useToast()
  const [count, setCount] = useState(String(DEFAULT_QUIZ_COUNT))
  const [busy, setBusy] = useState(false)
  const [other, setOther] = useState(running !== null)
  const [draft, setDraft] = useState<QuizDraftRow | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const made = useRef<QuizDraftRow | null>(null)
  const waiting = useRef<Waiting | null>(null)
  const mounted = useRef(true)
  const asked: PassageQuizRequest = { ...request, count: clampCount(count.trim() === '' ? Number.NaN : Number(count)) }
  // Checks there is text to work from, and whether it all fits, before anything starts.
  const { data: plan, error } = useLoad(() => api('passages:quizPrompt', { ...request, count: DEFAULT_QUIZ_COUNT }), [])

  const announce = (d: QuizDraftRow): void => toast(`Your quiz “${d.title}” is ready. It is waiting on its module’s page.`, 'good')
  const latest = useRef(announce)
  latest.current = announce

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      const w = waiting.current
      waiting.current = null
      if (w) watch(w, (d) => latest.current(d))
    }
  }, [])

  // A quiz asked for earlier, from a dialog since closed.
  useEffect(() => {
    if (!running) return
    let live = true
    void running.then((d) => {
      if (!live) return
      setOther(false)
      if (d) setDraft(d)
    })
    return () => {
      live = false
    }
  }, [])

  const run = async (): Promise<void> => {
    setProblem(null)
    setBusy(true)
    made.current = null
    const job = api('passages:quiz', asked)
    const mine = job.catch(() => null)
    // A second try while Claude is busy fails at once; it mustn't hide the first.
    running ??= mine
    try {
      made.current = await job
    } catch (e) {
      // A message under this dialog would be hard to see; with the dialog gone it is the only place.
      if (!mounted.current) throw e
      const message = errorMessage(e)
      if (!/was stopped/i.test(message)) setProblem(message)
    } finally {
      if (running === mine) running = null
      setBusy(false)
    }
  }

  const prompt = async (): Promise<string> => {
    setProblem(null)
    const p = await api('passages:quizPrompt', asked)
    waiting.current = { moduleId, material: p.material, before: new Set((await api('drafts:list', { moduleId })).map(keyOf)) }
    return p.prompt
  }

  const finish = (): void => {
    const d = made.current
    waiting.current = null
    if (!d) return
    if (mounted.current) setDraft(d)
    else announce(d)
  }

  const working = busy || other
  return (
    <Dialog
      open
      onClose={onClose}
      title={draft ? 'Your quiz is ready' : 'Quiz me on this'}
      footer={
        draft ? (
          <>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              Close
            </button>
            <a className="btn btn-primary" href={href({ name: 'module', id: draft.moduleId })} onClick={onClose} data-testid="page-quiz-open">
              Go to the draft
            </a>
          </>
        ) : (
          // Esc in a dialog ClaudeTask opens from here closes that one only.
          <div className="page-quiz-foot" {...innerCancel}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {working ? 'Close' : 'Cancel'}
            </button>
            {other ? (
              <div className="claude-marking" role="status">
                <span className="spinner" aria-hidden="true" />
                <span>Claude is still writing the last quiz you asked for.</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void api('claude:cancelMark')}>
                  Stop
                </button>
              </div>
            ) : (
              <ClaudeTask
                label="Write the quiz"
                busyLabel="Claude is writing your quiz. You can close this and carry on: Tally tells you when it is ready."
                progressLabel="Writing quiz"
                dialogTitle="Write a quiz with Claude"
                dialogText="The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude writes the questions and saves them in Tally as a draft."
                prompt={prompt}
                run={run}
                check={async () => {
                  made.current = waiting.current ? await arrived(waiting.current) : null
                  return made.current !== null
                }}
                onDone={finish}
                onStop={() => {
                  waiting.current = null
                }}
                disabled={!plan}
                testId="page-quiz-start"
              />
            )}
          </div>
        )
      }
    >
      <div className="page-quiz" data-testid="page-quiz">
        {draft ? (
          <p role="status">
            <Icon name="check" size={16} /> <strong>{draft.title}</strong> has {plural(draft.questionCount, 'question')}. It is a draft in your module: look it over there, then add it.
          </p>
        ) : (
          <>
            {error || problem ? <ErrorNote>{problem ?? error}</ErrorNote> : null}
            {!plan && !error ? <Loading label="Reading the page" /> : null}
            {error ? null : (
              <p>
                Claude writes questions on {FROM[request.from]}, from <strong>{plan?.title ?? label}</strong>, using your Claude plan. Each one links back to its page.
              </p>
            )}
            {plan?.cut ? (
              <p className="page-quiz-cut" data-testid="page-quiz-cut">
                <Icon name="info" size={16} />
                <span>This is more text than Claude can be sent at once, so some of it is left out. To cover it all, make a few quizzes on shorter parts.</span>
              </p>
            ) : null}
            {error ? null : (
              <Field label="Questions" htmlFor="page-quiz-count" hint={`Up to ${MAX_QUIZ_COUNT}. Claude writes fewer if there isn’t enough text for them.`}>
                <input
                  id="page-quiz-count"
                  className="input input-num num"
                  type="number"
                  min={MIN_QUIZ_COUNT}
                  max={MAX_QUIZ_COUNT}
                  value={count}
                  disabled={working}
                  onChange={(e) => setCount(e.target.value)}
                  onBlur={() => setCount(String(asked.count))}
                  data-testid="page-quiz-count"
                />
              </Field>
            )}
          </>
        )}
      </div>
    </Dialog>
  )
}
