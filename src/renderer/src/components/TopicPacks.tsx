import { useEffect, useRef, useState } from 'react'
import { DEFAULT_TOPIC_LENGTH, MAX_TOPIC, MAX_TOPIC_INSTRUCTIONS, MAX_TOPIC_MATERIALS, TOPIC_LENGTHS, findNewPack, packKey, topicSlideCount } from '../../../shared/topicPrompt'
import { plainLine } from '../../../shared/searchText'
import type { ReviewQuestion, TopicPackLength, TopicPackRequest, TopicPackRow } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { fmtDate, plural } from '../lib/format'
import { go, href } from '../lib/router'
import { ClaudeTask } from './Claude'
import { ClaudeElapsed } from './ClaudeProgress'
import { Icon } from './Icon'
import { Dialog, Empty, ErrorNote, Field, Segmented, useLoad, useToast } from './ui'

// Topic explanations: asked for from a module's page, or from a question when going over a quiz.
// Claude writes the slides in the background, so a run outlives the dialog and the page.

const viewer = (id: number): string => href({ name: 'view', target: { kind: 'topic', id }, page: null, find: null })

type Question = NonNullable<TopicPackRequest['question']>
const keyOf = (q: Question): string => `${q.attemptId}:${q.questionId}`

/** The run in progress, if any, so a page opened while it goes on can show it. */
let running: { moduleId: number; question: string | null; done: Promise<unknown> } | null = null

/** Whether a run started before this page was opened is still going; `reload` when it ends. */
function useRunElsewhere(matches: (run: NonNullable<typeof running>) => boolean, key: string, reload: () => void): boolean {
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const job = running
    if (!job || !matches(job)) return
    let live = true
    setBusy(true)
    void job.done.then(() => {
      if (!live) return
      setBusy(false)
      reload()
    })
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return busy
}

// Which pack each question's button made, kept on this computer so it can be offered again there.
const MADE_KEY = 'tally-topic-packs'
type Made = Record<string, { id: number; createdAt: string }>

function readMade(): Made {
  try {
    return JSON.parse(localStorage.getItem(MADE_KEY) ?? '{}') as Made
  } catch {
    return {}
  }
}

function remember(q: Question, pack: TopicPackRow): void {
  try {
    localStorage.setItem(MADE_KEY, JSON.stringify({ ...readMade(), [keyOf(q)]: { id: pack.id, createdAt: pack.createdAt } }))
  } catch {
    /* the pack is still listed in its module */
  }
}

const TASK_TEXT = {
  progressLabel: 'Topic explanation',
  busyLabel: 'Claude is writing your topic explanation. This can take a few minutes, and you can carry on using Tally.',
  dialogTitle: 'Create a topic explanation with Claude',
  dialogText: 'The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude writes the slides, and they appear in Tally when it saves them.'
}

/** The Claude side of making a pack: what ClaudeTask needs, and what happens at the end. */
function useTopicTask(onChanged: () => void, onMade: (pack: TopicPackRow, stillHere: boolean) => void) {
  const request = useRef<TopicPackRequest | null>(null)
  const before = useRef<Set<string> | null>(null)
  const made = useRef<TopicPackRow | null>(null)
  const mounted = useRef(true)
  const [busy, setBusy] = useState(false)
  /** Claude Desktop has the prompt, and Tally is waiting for what it saves. */
  const [waiting, setWaiting] = useState(false)
  const [starts, setStarts] = useState(0)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const asked = (): TopicPackRequest => {
    if (!request.current) throw new Error('Choose what the topic explanation should cover first.')
    return request.current
  }
  const found = (pack: TopicPackRow, q: Question | null): void => {
    made.current = pack
    if (q) remember(q, pack)
  }

  return {
    busy,
    waiting,
    start: (r: TopicPackRequest): void => {
      // The request being waited for mustn't be swapped for another.
      if (busy || waiting) return
      request.current = r
      setStarts((n) => n + 1)
    },
    task: {
      ...TASK_TEXT,
      startOn: starts,
      prompt: async () => {
        const r = asked()
        made.current = null
        before.current = new Set((await api('topicPacks:list', { moduleId: r.moduleId })).map(packKey))
        const { prompt } = await api('topicPacks:prompt', r)
        setWaiting(true)
        return prompt
      },
      run: async () => {
        const r = asked()
        made.current = null
        // Noted here rather than in the page, which may be gone by the time Claude finishes.
        const job = api('topicPacks:make', r).then((pack) => {
          found(pack, r.question)
          return pack
        })
        const mine = { moduleId: r.moduleId, question: r.question ? keyOf(r.question) : null, done: job.catch(() => undefined) }
        // A second try while Claude is busy fails at once; it mustn't hide the first.
        running ??= mine
        setBusy(true)
        try {
          await job
        } finally {
          if (running === mine) running = null
          setBusy(false)
          // Claude may have saved the pack before it was stopped.
          if (mounted.current) onChanged()
        }
      },
      check: async () => {
        const r = request.current
        const known = before.current
        if (!r || !known) return false
        const pack = findNewPack(await api('topicPacks:list', { moduleId: r.moduleId }), known, r.topic)
        if (pack) found(pack, r.question)
        return !!pack
      },
      onStop: () => setWaiting(false),
      onDone: () => {
        setWaiting(false)
        const pack = made.current
        if (!pack) return
        if (mounted.current) onChanged()
        onMade(pack, mounted.current)
      }
    }
  }
}

const elsewhere = (title: string): string => `Your topic explanation “${title}” is ready, under Topic packs in its module.`

/** The module page's topic packs: the ones made so far, and making a new one. */
export function TopicPacksSection({ moduleId, archived, asked = 0 }: { moduleId: number; archived: boolean; /** Goes up when the page's other button is pressed. */ asked?: number }) {
  const { data, error, reload } = useLoad(() => api('topicPacks:list', { moduleId }), [moduleId])
  const [choosing, setChoosing] = useState(false)
  const [removing, setRemoving] = useState<TopicPackRow | null>(null)
  const toast = useToast()
  const { busy, waiting, start, task } = useTopicTask(reload, (pack, here) => {
    toast(here ? 'Your topic explanation is ready.' : elsewhere(pack.title), 'good')
    if (here) go({ name: 'view', target: { kind: 'topic', id: pack.id }, page: null, find: null })
  })
  const busyElsewhere = useRunElsewhere((run) => run.moduleId === moduleId, String(moduleId), reload)

  // From the button beside the quizzes. With a pack already being made, show that instead.
  const section = useRef<HTMLElement>(null)
  const seen = useRef(asked)
  useEffect(() => {
    if (asked === seen.current) return
    seen.current = asked
    if (busy || waiting || busyElsewhere) section.current?.scrollIntoView({ block: 'center' })
    else setChoosing(true)
  }, [asked, busy, waiting, busyElsewhere])

  const save = async (p: TopicPackRow): Promise<void> => {
    try {
      const r = await api('viewer:save', { kind: 'topic', id: p.id })
      if (r) toast(`Saved to ${r.path}.`, 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
  }

  if (archived && !data?.length) return null
  const make = !archived ? (
    <button type="button" className="btn btn-secondary btn-sm" onClick={() => setChoosing(true)} disabled={busy || waiting || busyElsewhere} data-testid="topic-choose">
      <Icon name="plus" size={14} /> Create topic explanation
    </button>
  ) : undefined

  return (
    <section className="section packs" aria-labelledby="tpk-h" data-testid="topic-packs" ref={section}>
      <div className="section-head">
        <h2 id="tpk-h">Topic packs</h2>
        {data?.length ? <div className="section-tools">{make}</div> : null}
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      <div className="pack-task">
        <ClaudeTask label="Create topic explanation" {...task} testId="topic-make" />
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
        <Empty title="No topic packs yet." mark="file" action={make}>
          Claude writes slides that explain a topic, work through examples, then set you questions with full solutions.
        </Empty>
      ) : (
        <ul className="pack-list">
          {data.map((p) => (
            <li key={p.id} className="pack-row" data-testid="topic-row">
              <div className="pack-row-text">
                <p className="pack-row-title">
                  <a href={viewer(p.id)}>{p.title}</a>
                </p>
                <p className="small faint">
                  {[fmtDate(p.createdAt), ...(p.slides ? [plural(p.slides, 'slide'), plural(p.examples, 'example'), plural(p.questions, 'question')] : [])].join(', ')}
                </p>
              </div>
              <div className="pack-row-actions">
                <a className="btn btn-secondary btn-sm" href={viewer(p.id)} aria-label={`Open ${p.title}`}>
                  Open
                </a>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => void save(p)} aria-label={`Save ${p.title} as PDF`}>
                  Save PDF
                </button>
                <button type="button" className="icon-btn" title="Delete" aria-label={`Delete ${p.title}`} onClick={() => setRemoving(p)}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {choosing ? (
        <TopicDialog
          moduleId={moduleId}
          topic=""
          question={null}
          onClose={() => setChoosing(false)}
          onMake={(r) => {
            setChoosing(false)
            start(r)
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
              data-testid="topic-delete"
              onClick={async () => {
                if (!removing) return
                try {
                  await api('topicPacks:remove', { id: removing.id })
                  toast('Topic pack deleted.', 'good')
                } catch (e) {
                  toast(errorMessage(e), 'bad')
                }
                setRemoving(null)
                reload()
              }}
            >
              Delete topic pack
            </button>
          </>
        }
      >
        <p>This deletes its slides. Your quizzes, attempts and study materials stay.</p>
      </Dialog>
    </section>
  )
}

/** A question's topic, or the start of its words when it has none. */
function topicOf(q: ReviewQuestion): string {
  if (q.topic?.trim()) return q.topic.trim().slice(0, MAX_TOPIC)
  const line = plainLine(q.prompt).replace(/\s+/g, ' ').trim()
  if (line.length <= 90) return line
  const cut = line.slice(0, 90)
  return `${cut.slice(0, cut.lastIndexOf(' ') > 40 ? cut.lastIndexOf(' ') : 90)}…`
}

/** Beside Explain with Claude, when going over a finished quiz. */
export function QuestionTopicPack({ attemptId, moduleId, question: q }: { attemptId: number; moduleId: number; question: ReviewQuestion }) {
  const asked: Question = { attemptId, questionId: q.id }
  const packs = useLoad(() => api('topicPacks:list', { moduleId }), [moduleId, attemptId, q.id])
  const [choosing, setChoosing] = useState(false)
  const toast = useToast()
  const { busy, waiting, start, task } = useTopicTask(packs.reload, (pack, here) => toast(here ? 'Your topic explanation is ready. Open it under the question.' : elsewhere(pack.title), 'good'))
  const busyElsewhere = useRunElsewhere((run) => run.question === keyOf(asked), keyOf(asked), packs.reload)

  const mine = readMade()[keyOf(asked)]
  // Ids are reused after a delete, so the time has to match too.
  const made = mine ? packs.data?.find((p) => p.id === mine.id && p.createdAt === mine.createdAt) : undefined
  const working = busy || waiting || busyElsewhere

  return (
    <>
      {working ? null : (
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => setChoosing(true)} data-testid="topic-from-question">
          <Icon name="file" size={15} /> Create topic explanation
        </button>
      )}
      {made && !working ? (
        <a className="btn btn-ghost btn-sm" href={viewer(made.id)}>
          Open topic pack
        </a>
      ) : null}
      <div className="topic-question-task">
        <ClaudeTask label="Create topic explanation" {...task} testId="topic-question" />
        {busyElsewhere ? (
          <div className="claude-marking" role="status" data-testid="topic-question-busy">
            <span className="spinner" aria-hidden="true" />
            <span>{TASK_TEXT.busyLabel}</span>
            <ClaudeElapsed />
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void api('claude:cancelMark')}>
              Stop
            </button>
          </div>
        ) : null}
      </div>
      {choosing ? (
        <TopicDialog
          moduleId={moduleId}
          topic={topicOf(q)}
          question={asked}
          onClose={() => setChoosing(false)}
          onMake={(r) => {
            setChoosing(false)
            start(r)
          }}
        />
      ) : null}
    </>
  )
}

// ---------------------------------------------------------------------------
// Asking for one

/** What a length comes to, in words. */
function sizeOf(length: TopicPackLength): string {
  const { explain, examples, questions } = TOPIC_LENGTHS[length]
  const total = (n: number): number => topicSlideCount({ explain: Array(n), examples: Array(examples), questions: Array(questions) })
  return `${explain[0]} to ${explain[1]} slides of explanation, ${plural(examples, 'worked example')} and ${plural(questions, 'question')} with solutions: about ${total(explain[0])} to ${total(explain[1])} slides.`
}

function TopicDialog({
  moduleId,
  topic: given,
  question,
  onClose,
  onMake
}: {
  moduleId: number
  topic: string
  question: Question | null
  onClose: () => void
  onMake: (r: TopicPackRequest) => void
}) {
  const { data: materials, error } = useLoad(() => api('materials:list', { moduleId }), [moduleId])
  const [topic, setTopic] = useState(given)
  const [picked, setChosen] = useState<Set<number> | null>(null)
  // The lecture a question came from is ticked to begin with, until the student changes anything.
  const { data: source } = useLoad(
    () => (question ? api('viewer:source', question).catch(() => null) : Promise.resolve(null)),
    [question?.attemptId, question?.questionId]
  )
  const from = materials?.some((m) => m.id === source?.materialId) ? source : null
  const chosen = picked ?? new Set(from ? [from.materialId] : [])
  const [length, setLength] = useState<TopicPackLength>(DEFAULT_TOPIC_LENGTH)
  const [instructions, setInstructions] = useState('')
  const all = (materials ?? []).slice(0, MAX_TOPIC_MATERIALS).map((m) => m.id)
  const request: TopicPackRequest = { moduleId, topic: topic.trim(), materialIds: [...chosen], length, instructions: instructions.trim(), question }
  const toggle = (id: number): void => {
    const next = new Set(chosen)
    if (!next.delete(id)) next.add(id)
    setChosen(next)
  }

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Create topic explanation"
      footer={
        <>
          <span className="pack-total" />
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!request.topic && chosen.size === 0} onClick={() => onMake(request)} data-testid="topic-start">
            Create topic explanation
          </button>
        </>
      }
    >
      <div className="pack-form topic-form">
        <p className="muted">Claude writes a slideshow that teaches the topic, works through examples and then tests you, using your Claude plan.</p>
        {error ? <ErrorNote>{error}</ErrorNote> : null}
        <Field label="Topic" htmlFor="topic-topic">
          <textarea
            id="topic-topic"
            className="input textarea"
            rows={2}
            maxLength={MAX_TOPIC}
            placeholder="e.g. Epsilon-NFAs and epsilon closure"
            value={topic}
            onChange={(e) => setTopic(e.target.value)}
          />
        </Field>
        {materials?.length ? (
          <div className="field">
            <div className="topic-pick-head">
              <span className="field-label" id="topic-materials">
                Base it on
              </span>
              <button type="button" className="btn btn-ghost btn-sm" disabled={chosen.size >= all.length} onClick={() => setChosen(new Set(all))}>
                Select all
              </button>
              <button type="button" className="btn btn-ghost btn-sm" disabled={chosen.size === 0} onClick={() => setChosen(new Set())}>
                Select none
              </button>
            </div>
            <ul className="material-pick-list topic-pick-list" aria-labelledby="topic-materials">
              {materials.map((m) => (
                <li key={m.id}>
                  <label className="material-pick">
                    <input type="checkbox" checked={chosen.has(m.id)} disabled={!chosen.has(m.id) && chosen.size >= MAX_TOPIC_MATERIALS} onChange={() => toggle(m.id)} />
                    <span className="material-pick-name">
                      <span>{m.label}</span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <p className="field-hint">
              {from && chosen.has(from.materialId) ? `Your question ${from.how === 'cited' ? 'came from' : 'best matches'} ${from.label}. ` : ''}
              {chosen.size ? 'The slides follow what you ticked and name the pages they use.' : 'With nothing ticked, Claude uses what it knows about the topic.'}
            </p>
          </div>
        ) : null}
        <div className="field">
          <span className="field-label">Length</span>
          <Segmented
            label="Length"
            value={length}
            onChange={setLength}
            options={[
              { value: 'short', label: 'Short' },
              { value: 'standard', label: 'Standard' },
              { value: 'detailed', label: 'Detailed' }
            ]}
          />
          <p className="field-hint" data-testid="topic-size">
            {sizeOf(length)}
          </p>
        </div>
        <Field label="Anything else? (optional)" htmlFor="topic-extra">
          <textarea
            id="topic-extra"
            className="input textarea"
            rows={2}
            maxLength={MAX_TOPIC_INSTRUCTIONS}
            placeholder="e.g. Use the notation from my lectures and add a past-paper style question."
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
          />
        </Field>
      </div>
    </Dialog>
  )
}
