import { useEffect, useRef, useState, type ReactNode } from 'react'
import { DEFAULT_PACK_SLIDES, MAX_PACK_SLIDES } from '../../../shared/packPrompt'
import type { PackPreview, PackQuizChoice, PackScope, StudyPackRow } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { fmtDate, plural } from '../lib/format'
import { go, href } from '../lib/router'
import { ClaudeButton, ClaudeTask } from './Claude'
import { ClaudeElapsed } from './ClaudeProgress'
import { Icon } from './Icon'
import { Dialog, Empty, ErrorNote, Field, Score, Segmented, Toggle, useLoad, useToast } from './ui'

// Making study packs: from any of a module's quizzes, or from one attempt on its results page.
// Claude writes the pack in the background, so a run outlives the dialog and the page.

const defaults = (moduleId: number, attemptId: number | null): PackScope => ({
  moduleId,
  quizIds: [],
  attemptId,
  answers: 'latest',
  topics: [],
  maxSlides: DEFAULT_PACK_SLIDES,
  practice: true
})

const viewer = (id: number, part: 'report' | 'slides'): string => href({ name: 'view', target: { kind: 'pack', id, part }, page: null, find: null })

/** The run in progress, if any, so a page opened while it goes on can show it. */
let running: { moduleId: number; done: Promise<unknown> } | null = null

/**
 * The Claude side of making packs: what ClaudeTask needs, and what happens at the end. Opens the
 * report if this page is still open, and otherwise says where to find it.
 */
function usePackTask(onChanged: () => void): {
  scope: React.RefObject<PackScope | null>
  busy: boolean
  task: { prompt: () => Promise<string>; run: () => Promise<void>; check: () => Promise<boolean>; onDone: () => void }
} {
  const toast = useToast()
  const scope = useRef<PackScope | null>(null)
  const before = useRef<{ packs: Set<number>; drafts: Set<number> } | null>(null)
  const made = useRef<StudyPackRow | null>(null)
  const mounted = useRef(true)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const chosen = (): PackScope => {
    if (!scope.current) throw new Error('Choose what the study pack should cover first.')
    return scope.current
  }
  const drafts = async (moduleId: number): Promise<number[]> => (await api('drafts:list', { moduleId })).map((d) => d.id)
  const remember = async (moduleId: number): Promise<void> => {
    made.current = null
    before.current = { packs: new Set((await api('packs:list', { moduleId })).map((p) => p.id)), drafts: new Set(await drafts(moduleId)) }
  }

  const finish = async (): Promise<void> => {
    const pack = made.current
    if (!pack) return
    const had = before.current?.drafts
    const waiting = had ? (await drafts(pack.moduleId).catch(() => [])).some((id) => !had.has(id)) : false
    const practice = waiting ? ' Practice questions are waiting in the module’s Drafts.' : ''
    toast(`${mounted.current ? 'Your study pack is ready.' : `Your study pack “${pack.title}” is ready, under Study packs in its module.`}${practice}`, 'good')
    if (mounted.current) go({ name: 'view', target: { kind: 'pack', id: pack.id, part: 'report' }, page: null, find: null })
  }

  return {
    scope,
    busy,
    task: {
      prompt: async () => {
        const s = chosen()
        await remember(s.moduleId)
        return (await api('packs:prompt', s)).prompt
      },
      run: async () => {
        const s = chosen()
        await remember(s.moduleId)
        const job = api('packs:make', s)
        const mine = { moduleId: s.moduleId, done: job.catch(() => undefined) }
        // A second try while Claude is busy fails at once; it mustn't hide the first.
        running ??= mine
        setBusy(true)
        try {
          made.current = await job
        } finally {
          if (running === mine) running = null
          setBusy(false)
          // Claude may have saved the pack before it was stopped.
          if (mounted.current) onChanged()
        }
      },
      check: async () => {
        const b = before.current
        if (!b || !scope.current) return false
        const found = (await api('packs:list', { moduleId: scope.current.moduleId })).find((p) => !b.packs.has(p.id))
        made.current = found ?? null
        return !!found
      },
      onDone: () => void finish()
    }
  }
}

const TASK_TEXT = {
  progressLabel: 'Study pack',
  busyLabel: 'Claude is making your study pack. This can take a few minutes, and you can carry on using Tally.',
  dialogTitle: 'Make a study pack with Claude',
  dialogText:
    'The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude goes through the questions you got wrong and writes the pack, which opens here when it is saved.'
}

/** The module page's study packs: the ones made so far, and making a new one. */
export function StudyPacksSection({ moduleId, archived, asked = 0 }: { moduleId: number; archived: boolean; /** Goes up when the page's other button is pressed. */ asked?: number }) {
  const { data, error, reload } = useLoad(() => api('packs:list', { moduleId }), [moduleId])
  const [choosing, setChoosing] = useState(false)
  const [starts, setStarts] = useState(0)
  const [removing, setRemoving] = useState<StudyPackRow | null>(null)
  const [busyElsewhere, setBusyElsewhere] = useState(false)
  const { scope, busy, task } = usePackTask(reload)
  const toast = useToast()

  // A run started before this page was opened (from the results page, or before leaving it).
  useEffect(() => {
    const job = running
    if (job?.moduleId !== moduleId) return
    let live = true
    setBusyElsewhere(true)
    void job.done.then(() => {
      if (!live) return
      setBusyElsewhere(false)
      reload()
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moduleId])

  // From the button beside the quizzes. With a pack already being made, show that instead.
  const section = useRef<HTMLElement>(null)
  const seen = useRef(asked)
  useEffect(() => {
    if (asked === seen.current) return
    seen.current = asked
    if (busy || busyElsewhere) section.current?.scrollIntoView({ block: 'center' })
    else setChoosing(true)
  }, [asked, busy, busyElsewhere])

  if (archived && !data?.length) return null
  const make = !archived ? (
    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setChoosing(true)} disabled={busy || busyElsewhere} data-testid="pack-choose">
      <Icon name="plus" size={14} /> Make a study pack
    </button>
  ) : undefined

  return (
    <section className="section packs" aria-labelledby="pk-h" data-testid="packs" ref={section}>
      <div className="section-head">
        <h2 id="pk-h">Study packs</h2>
        {data?.length ? <div className="section-tools">{make}</div> : null}
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <div className="pack-task">
        <ClaudeTask label="Make study pack" {...TASK_TEXT} {...task} startOn={starts} testId="pack-make" />
        {busyElsewhere ? (
          <div className="claude-marking pack-busy" role="status">
            <span className="spinner" aria-hidden="true" />
            <span>{TASK_TEXT.busyLabel}</span>
            <ClaudeElapsed />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void api('claude:cancelMark')}>
              Stop
            </button>
          </div>
        ) : null}
      </div>
      {!data ? null : data.length === 0 ? (
        <Empty title="No study packs yet." mark="file" action={make}>
          Claude goes through the questions you got wrong and makes a report and slides on what you didn't understand, with definitions and worked examples.
        </Empty>
      ) : (
        <ul className="pack-list">
          {data.map((p) => (
            <li key={p.id} className="pack-row" data-testid="pack-row">
              <div className="pack-row-text">
                <p className="pack-row-title">
                  <a href={viewer(p.id, 'report')}>{p.title}</a>
                </p>
                <p className="small faint">
                  {fmtDate(p.createdAt)}, {plural(p.concepts, 'concept')}
                </p>
              </div>
              <div className="pack-row-actions">
                <a className="btn btn-secondary btn-sm" href={viewer(p.id, 'report')} aria-label={`Open the report for ${p.title}`}>
                  Report
                </a>
                <a className="btn btn-secondary btn-sm" href={viewer(p.id, 'slides')} aria-label={`Open the slides for ${p.title}`}>
                  Slides
                </a>
                <button type="button" className="icon-btn" title="Delete" aria-label={`Delete ${p.title}`} onClick={() => setRemoving(p)}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {choosing ? (
        <PackDialog
          moduleId={moduleId}
          attemptId={null}
          onClose={() => setChoosing(false)}
          onMake={(s) => {
            scope.current = s
            setChoosing(false)
            setStarts((n) => n + 1)
          }}
        />
      ) : null}
      <Dialog
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Delete “${removing?.title ?? ''}”?`}
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRemoving(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              data-testid="pack-delete"
              onClick={async () => {
                if (!removing) return
                try {
                  await api('packs:remove', { id: removing.id })
                  toast('Study pack deleted.', 'good')
                } catch (e) {
                  toast(errorMessage(e), 'bad')
                }
                setRemoving(null)
                reload()
              }}
            >
              Delete study pack
            </button>
          </>
        }
      >
        <p>This deletes its report and slides. Your quizzes, attempts and any practice questions made with it stay.</p>
      </Dialog>
    </section>
  )
}

/** The results page's button: a study pack from this attempt. */
export function AttemptStudyPack({ moduleId, attemptId }: { moduleId: number; attemptId: number }) {
  const standard = defaults(moduleId, attemptId)
  const packs = useLoad(() => api('packs:list', { moduleId }), [moduleId, attemptId])
  const covered = useLoad(() => api('packs:preview', standard), [moduleId, attemptId])
  const [choosing, setChoosing] = useState(false)
  const [starts, setStarts] = useState(0)
  const { scope, busy, task } = usePackTask(() => {
    packs.reload()
    covered.reload()
  })
  if (!packs.data || !covered.data) return null
  const made = packs.data.find((p) => p.scope.attemptId === attemptId)
  const mistakes = covered.data.mistakes
  // Nothing went wrong here, so there is nothing to make a pack from.
  if (!made && mistakes === 0 && starts === 0) return null

  const start = (s: PackScope): void => {
    scope.current = s
    setChoosing(false)
    setStarts((n) => n + 1)
  }

  return (
    <div className="pack-attempt" data-testid="attempt-pack">
      {made ? (
        <>
          <a className="btn btn-secondary btn-sm" href={viewer(made.id, 'report')}>
            <Icon name="file" size={15} /> Open the study pack
          </a>
          <a className="btn btn-ghost btn-sm" href={viewer(made.id, 'slides')}>
            Slides
          </a>
        </>
      ) : busy ? null : (
        <ClaudeButton onClick={() => start(standard)} testId="attempt-pack-make" small disabled={mistakes === 0}>
          Make a study pack
        </ClaudeButton>
      )}
      {busy ? null : (
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setChoosing(true)} data-testid="attempt-pack-options">
          {made ? 'Make another' : 'Options'}
        </button>
      )}
      <ClaudeTask label="Make study pack" {...TASK_TEXT} {...task} startOn={starts} testId="attempt-pack-task" />
      {choosing ? <PackDialog moduleId={moduleId} attemptId={attemptId} onClose={() => setChoosing(false)} onMake={start} /> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Choosing what goes in

const NO_TOPIC = 'No topic'

function PackDialog({ moduleId, attemptId, onClose, onMake }: { moduleId: number; attemptId: number | null; onClose: () => void; onMake: (s: PackScope) => void }) {
  const { data, error } = useLoad(() => api('packs:choices', { moduleId }), [moduleId])
  const [from, setFrom] = useState<'attempt' | 'quizzes'>(attemptId !== null ? 'attempt' : 'quizzes')
  const [picked, setPicked] = useState<Set<number>>(new Set())
  /** Topics left out; everything else is in, topics of quizzes ticked later included. */
  const [without, setWithout] = useState<Set<string>>(new Set())
  const [answers, setAnswers] = useState<'latest' | 'all'>('latest')
  const [slides, setSlides] = useState(String(DEFAULT_PACK_SLIDES))
  const [practice, setPractice] = useState(true)
  const [count, setCount] = useState<PackPreview | null>(null)
  const [countError, setCountError] = useState<string | null>(null)

  // Start with every quiz that has mistakes: the usual pack covers them all.
  useEffect(() => {
    if (data) setPicked(new Set(data.filter((q) => q.mistakes > 0).map((q) => q.quizId)))
  }, [data])

  const takeable = (data ?? []).filter((q) => q.attempts > 0)
  const quizTopics = from === 'attempt' ? [] : [...new Set(takeable.filter((q) => picked.has(q.quizId)).flatMap((q) => q.topics))]
  const topics = quizTopics.sort((a, b) => (a === '' ? 1 : b === '' ? -1 : a.localeCompare(b)))
  const kept = topics.filter((t) => !without.has(t))
  const maxSlides = Math.max(1, Math.min(MAX_PACK_SLIDES, Math.round(Number(slides)) || DEFAULT_PACK_SLIDES))
  const scope: PackScope = {
    moduleId,
    attemptId: from === 'attempt' ? attemptId : null,
    quizIds: from === 'attempt' ? [] : takeable.filter((q) => picked.has(q.quizId)).map((q) => q.quizId),
    answers,
    topics: kept.length === topics.length ? [] : kept,
    maxSlides,
    practice
  }
  const nothingPicked = from === 'quizzes' && (scope.quizIds.length === 0 || kept.length === 0)

  // The count follows every choice that changes what is covered.
  const key = JSON.stringify([scope.attemptId, scope.quizIds, scope.answers, scope.topics, nothingPicked])
  useEffect(() => {
    let live = true
    if (nothingPicked) {
      setCount({ mistakes: 0, questions: 0, unmarked: 0 })
      return
    }
    api('packs:preview', scope)
      .then((c) => {
        if (!live) return
        setCount(c)
        setCountError(null)
      })
      .catch((e: unknown) => {
        if (live) setCountError(errorMessage(e))
      })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const flip = <T,>(set: Set<T>, v: T): Set<T> => {
    const next = new Set(set)
    if (!next.delete(v)) next.add(v)
    return next
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Make a study pack"
      footer={
        <>
          <Total count={count} nothingPicked={nothingPicked} />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!count || count.mistakes === 0 || !!countError} onClick={() => onMake(scope)} data-testid="pack-start">
            Make study pack
          </button>
        </>
      }
    >
      <div className="pack-form">
        <p className="muted">Claude goes through what you got wrong and makes a report and slides from it, using your Claude plan.</p>
        {error || countError ? <ErrorNote>{error ?? countError}</ErrorNote> : null}
        {attemptId !== null ? (
          <Segmented
            label="Make it from"
            value={from}
            onChange={setFrom}
            options={[
              { value: 'attempt', label: 'This attempt' },
              { value: 'quizzes', label: 'Choose quizzes' }
            ]}
          />
        ) : null}
        {from === 'quizzes' && data ? <QuizPicker quizzes={data} picked={picked} onPick={setPicked} toggle={(id) => setPicked(flip(picked, id))} /> : null}
        {topics.length > 1 ? (
          <fieldset className="chips" data-testid="pack-topics">
            <legend className="field-label">Topics</legend>
            {topics.map((t) => {
              const on = !without.has(t)
              return (
                <label key={t} className={on ? 'chip on' : 'chip'}>
                  <input type="checkbox" checked={on} onChange={() => setWithout(flip(without, t))} />
                  {t || NO_TOPIC}
                </label>
              )
            })}
          </fieldset>
        ) : null}
        <div className="pack-options">
          {from === 'quizzes' ? (
            <div className="field">
              <span className="field-label">Mistakes to cover</span>
              <Segmented
                label="Mistakes to cover"
                value={answers}
                onChange={setAnswers}
                options={[
                  { value: 'latest', label: 'Ones I still get wrong' },
                  { value: 'all', label: 'Every mistake I’ve made' }
                ]}
              />
            </div>
          ) : null}
          <Field label="Most concepts" htmlFor="pack-slides">
            <input
              id="pack-slides"
              className="input input-num num"
              type="number"
              min={1}
              max={MAX_PACK_SLIDES}
              value={slides}
              onChange={(e) => setSlides(e.target.value)}
              onBlur={() => setSlides(String(maxSlides))}
            />
          </Field>
        </div>
        <Toggle
          checked={practice}
          onChange={setPractice}
          label="Also write practice questions"
          description="New questions on the same ideas, saved to the module’s Drafts for you to add, or not."
        />
      </div>
    </Dialog>
  )
}

function Total({ count, nothingPicked }: { count: PackPreview | null; nothingPicked: boolean }): ReactNode {
  if (!count) return <span className="pack-total" />
  return (
    <span className="pack-total" role="status" data-testid="pack-total">
      {nothingPicked ? (
        'Nothing chosen yet.'
      ) : count.mistakes === 0 ? (
        count.questions ? 'No mistakes to go over: these answers were all right.' : 'No marked answers here yet.'
      ) : (
        <>
          <strong>{plural(count.mistakes, 'mistake')}</strong> to go over{count.unmarked ? '.' : ''}
        </>
      )}
      {count.unmarked ? ` ${plural(count.unmarked, 'written answer')} not marked yet, so left out.` : ''}
    </span>
  )
}

function QuizPicker({ quizzes, picked, onPick, toggle }: { quizzes: PackQuizChoice[]; picked: Set<number>; onPick: (s: Set<number>) => void; toggle: (id: number) => void }) {
  const open = quizzes.filter((q) => q.attempts > 0)
  return (
    <fieldset className="pack-quizzes">
      <legend className="sr-only">Quizzes</legend>
      <div className="pack-quizzes-head">
        <span className="field-label" aria-hidden="true">
          Quizzes
        </span>
        <span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(new Set(open.map((q) => q.quizId)))} disabled={open.length === 0 || open.every((q) => picked.has(q.quizId))}>
            Select all
          </button>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => onPick(new Set())} disabled={picked.size === 0}>
            Select none
          </button>
        </span>
      </div>
      {quizzes.length === 0 ? (
        <p className="muted small">This module has no quizzes yet.</p>
      ) : (
        <ul className="pack-quiz-list" data-testid="pack-quizzes">
          {quizzes.map((q) => {
            const off = q.attempts === 0
            return (
              <li key={q.quizId}>
                <label className={off ? 'pack-quiz is-off' : 'pack-quiz'}>
                  <input type="checkbox" disabled={off} checked={!off && picked.has(q.quizId)} onChange={() => toggle(q.quizId)} />
                  <span className="pack-quiz-title">{q.title}</span>
                  <span className="pack-quiz-facts num">
                    {off ? (
                      'Not taken yet'
                    ) : (
                      <>
                        {q.latest !== null ? (
                          <>
                            <Score value={q.latest} />,{' '}
                          </>
                        ) : (
                          'Practice only, '
                        )}
                        {q.mistakes ? plural(q.mistakes, 'mistake') : 'no mistakes'}
                      </>
                    )}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
    </fieldset>
  )
}
