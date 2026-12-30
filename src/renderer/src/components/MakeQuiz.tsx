import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from 'react'
import { clampMakeCount, DEFAULT_MAKE_COUNT, MAX_MAKE_COUNT, MAX_MAKE_MATERIALS, MIN_MAKE_COUNT } from '../../../shared/makeQuizPrompt'
import type { Difficulty, GenerateFormat, MakeQuizRequest, QuizDraftRow } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { plural } from '../lib/format'
import { href } from '../lib/router'
import { ClaudeTask } from './Claude'
import { DRAFT_SAVED } from './Drafts'
import { Icon } from './Icon'
import { QuizExtrasFields, readExtras, saveExtras, type QuizExtras } from './QuizExtras'
import { Dialog, ErrorNote, Field, Segmented, useLoad, useToast } from './ui'
import '../styles/page-quiz.css'
import '../styles/make-quiz.css'

// "Make with Claude": choose what a quiz should be like, and Claude writes it as a draft. The run
// belongs to the app, not to this form, so leaving changes nothing but where the news appears.

/** The quiz being written now, so a form opened meanwhile shows that instead of failing. */
let running: Promise<QuizDraftRow | null> | null = null

const keyOf = (d: QuizDraftRow): string => `${d.id} ${d.createdAt}`

/** The form's fields and its button, for a dialog or a page to lay out. */
function useMakeQuiz(moduleId: number): { fields: ReactNode; action: ReactNode; draft: QuizDraftRow | null; working: boolean } {
  const toast = useToast()
  const { data: materials } = useLoad(() => api('materials:list', { moduleId }), [moduleId])
  const [chosen, setChosen] = useState<Set<number>>(new Set())
  const [topic, setTopic] = useState('')
  const [instructions, setInstructions] = useState('')
  const [count, setCount] = useState(String(DEFAULT_MAKE_COUNT))
  const [format, setFormat] = useState<GenerateFormat>('mixed')
  const [difficulty, setDifficulty] = useState<Difficulty>('mixed')
  const [extras, setExtras] = useState<QuizExtras>(readExtras)
  const { data: available } = useLoad(() => api('quizzes:reusable', { moduleId, format }), [moduleId, format])
  const [busy, setBusy] = useState(false)
  const [other, setOther] = useState(running !== null)
  const [draft, setDraft] = useState<QuizDraftRow | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const made = useRef<QuizDraftRow | null>(null)
  const before = useRef<Set<string> | null>(null)
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  // Another module's materials and draft don't belong here.
  useEffect(() => {
    setChosen(new Set())
    setDraft(null)
    setProblem(null)
  }, [moduleId])

  // A quiz asked for earlier, from a form since closed.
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

  const asked: MakeQuizRequest = {
    moduleId,
    count: clampMakeCount(count.trim() === '' ? Number.NaN : Number(count)),
    format,
    difficulty,
    topic: topic.trim(),
    instructions: instructions.trim(),
    materialIds: [...chosen],
    ...extras
  }
  const working = busy || other
  const all = (materials ?? []).slice(0, MAX_MAKE_MATERIALS).map((m) => m.id)

  const run = async (): Promise<void> => {
    setProblem(null)
    setBusy(true)
    made.current = null
    const job = api('quizzes:make', asked)
    const mine = job.catch(() => null)
    // A second try while Claude is busy fails at once; it mustn't hide the first.
    running ??= mine
    try {
      made.current = await job
    } catch (e) {
      // With the form gone, a passing message is the only place left to say it.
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
    before.current = new Set((await api('drafts:list', { moduleId })).map(keyOf))
    return (await api('quizzes:makePrompt', asked)).prompt
  }

  const finish = (): void => {
    const d = made.current
    if (!d) return
    window.dispatchEvent(new Event(DRAFT_SAVED))
    if (mounted.current) setDraft(d)
    else toast(`Your quiz “${d.title}” is ready. It is waiting on its module’s page.`, 'good')
  }

  const toggle = (id: number): void =>
    setChosen((c) => {
      const n = new Set(c)
      if (!n.delete(id)) n.add(id)
      return n
    })

  const fields = (
    <fieldset className="make-quiz" disabled={working} data-testid="make-quiz-form">
      {problem ? <ErrorNote>{problem}</ErrorNote> : null}
      <Field label="What should it cover?" htmlFor="make-topic" hint={materials?.length ? 'Leave it empty to cover everything in the materials you tick.' : undefined}>
        <textarea
          id="make-topic"
          className="input textarea"
          rows={2}
          maxLength={2000}
          placeholder="e.g. Osmosis and active transport"
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
        />
      </Field>
      {materials?.length ? (
        <div className="field">
          <div className="make-quiz-pick">
            <span className="field-label" id="make-materials">
              Write it from
            </span>
            <button type="button" className="btn btn-ghost btn-sm" disabled={chosen.size >= all.length} onClick={() => setChosen(new Set(all))}>
              Select all
            </button>
            <button type="button" className="btn btn-ghost btn-sm" disabled={chosen.size === 0} onClick={() => setChosen(new Set())}>
              Select none
            </button>
          </div>
          <ul className="material-pick-list" aria-labelledby="make-materials">
            {materials.map((m) => (
              <li key={m.id}>
                <label className="material-pick">
                  <input type="checkbox" checked={chosen.has(m.id)} disabled={!chosen.has(m.id) && chosen.size >= MAX_MAKE_MATERIALS} onChange={() => toggle(m.id)} />
                  <span className="material-pick-name">
                    <span>{m.label}</span>
                  </span>
                  {m.usedBy === 0 ? <span className="tag tag-live">New</span> : null}
                </label>
              </li>
            ))}
          </ul>
          {materials.length > MAX_MAKE_MATERIALS ? <p className="field-hint">One quiz can use up to {MAX_MAKE_MATERIALS} materials, so Select all ticks the first {MAX_MAKE_MATERIALS}.</p> : null}
          <p className="field-hint">{chosen.size ? 'Every question comes from what you ticked and names its page.' : 'With nothing ticked, Claude uses what it knows about the topic.'}</p>
        </div>
      ) : null}
      <div className="gen-options">
        <label className="gen-option">
          <span className="field-label">Questions</span>
          <input
            className="input input-num num"
            type="number"
            min={MIN_MAKE_COUNT}
            max={MAX_MAKE_COUNT}
            value={count}
            onChange={(e) => setCount(e.target.value)}
            onBlur={() => setCount(String(asked.count))}
            data-testid="make-count"
          />
        </label>
        <div className="gen-option">
          <span className="field-label">Type</span>
          <Segmented
            label="Question type"
            value={format}
            onChange={setFormat}
            options={[
              { value: 'choice', label: 'Multiple choice' },
              { value: 'mixed', label: 'Mixed' },
              { value: 'written', label: 'Written' }
            ]}
          />
        </div>
        <div className="gen-option">
          <span className="field-label">Difficulty</span>
          <Segmented
            label="Difficulty"
            value={difficulty}
            onChange={setDifficulty}
            options={[
              { value: 'easy', label: 'Easy' },
              { value: 'medium', label: 'Medium' },
              { value: 'hard', label: 'Hard' },
              { value: 'mixed', label: 'Mixed' }
            ]}
          />
        </div>
      </div>
      <QuizExtrasFields
        value={extras}
        onChange={(v) => {
          setExtras(v)
          saveExtras(v)
        }}
        count={asked.count}
        format={format}
        available={available ?? null}
      />
      <Field label="Anything specific? (optional)" htmlFor="make-extra">
        <textarea
          id="make-extra"
          className="input textarea"
          rows={2}
          maxLength={2000}
          placeholder="e.g. Include two calculations and a table to read from. Skip definitions."
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
        />
      </Field>
    </fieldset>
  )

  const action = other ? (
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
      busyLabel="Claude is writing your quiz. You can leave this and carry on: Tally tells you when it is ready."
      progressLabel="Writing quiz"
      dialogTitle="Write a quiz with Claude"
      dialogText="The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude writes the questions and saves them in Tally as a draft."
      prompt={prompt}
      run={run}
      check={async () => {
        const known = before.current
        const d = known ? (await api('drafts:list', { moduleId })).find((x) => !known.has(keyOf(x))) : undefined
        made.current = d ?? null
        return d !== undefined
      }}
      onDone={finish}
      // The request for the prompt turns on what is needed.
      allow={async () => undefined}
      disabled={!asked.topic && chosen.size === 0}
      testId="make-quiz-start"
    />
  )

  return { fields, action, draft, working }
}

function Ready({ draft }: { draft: QuizDraftRow }) {
  return (
    <p role="status" className="make-quiz-ready">
      <Icon name="check" size={16} /> <strong>{draft.title}</strong> has {plural(draft.questionCount, 'question')}. It is a draft in your module: look it over there, then add it.
    </p>
  )
}

/** On the New quiz page. */
export function MakeQuizForm({ moduleId }: { moduleId: number }) {
  const { fields, action, draft } = useMakeQuiz(moduleId)
  if (draft) {
    return (
      <>
        <Ready draft={draft} />
        <a className="btn btn-primary" href={href({ name: 'module', id: draft.moduleId })}>
          Go to the draft
        </a>
      </>
    )
  }
  return (
    <>
      {fields}
      <div>{action}</div>
    </>
  )
}

/** React passes a dialog's cancel event up to the dialog around it; its types only know it on <dialog>. */
const innerCancel = { onCancel: (e: SyntheticEvent) => e.stopPropagation() }

/** On a module's page. */
export function MakeQuizDialog({ moduleId, moduleName, onClose }: { moduleId: number; moduleName: string; onClose: () => void }) {
  const { fields, action, draft, working } = useMakeQuiz(moduleId)
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={draft ? 'Your quiz is ready' : `Make a quiz for ${moduleName}`}
      footer={
        draft ? (
          <a
            className="btn btn-primary"
            href={href({ name: 'module', id: draft.moduleId })}
            onClick={() => {
              onClose()
              window.scrollTo({ top: 0 })
              document.getElementById('main')?.scrollTo({ top: 0 })
            }}
          >
            Go to the draft
          </a>
        ) : (
          <div className="page-quiz-foot" {...innerCancel}>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {working ? 'Close' : 'Cancel'}
            </button>
            {action}
          </div>
        )
      }
    >
      {draft ? <Ready draft={draft} /> : fields}
    </Dialog>
  )
}
