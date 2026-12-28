import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../api'
import type { AttemptResult, MistakeExplanation, ReviewQuestion } from '../../../shared/types'
import { href } from '../lib/router'
import { ClaudeTask } from './Claude'
import { MistakeChat } from './MistakeChat'
import { RichText } from './RichText'
import { QuestionTopicPack } from './TopicPacks'
import { useToast } from './ui'

// Whether to ask for similar questions too: one choice for every question, kept on this computer.
const SIMILAR_KEY = 'tally-mistakes-similar'
const listeners = new Set<() => void>()
let similarChoice = ((): boolean => {
  try {
    return localStorage.getItem(SIMILAR_KEY) === 'yes'
  } catch {
    return false
  }
})()

function setSimilar(on: boolean): void {
  similarChoice = on
  try {
    localStorage.setItem(SIMILAR_KEY, on ? 'yes' : 'no')
  } catch {
    /* the choice still holds until Tally closes */
  }
  listeners.forEach((f) => f())
}

const useSimilar = (): boolean =>
  useSyncExternalStore(
    (f) => {
      listeners.add(f)
      return () => listeners.delete(f)
    },
    () => similarChoice
  )

/** Claude's explanation of a wrong answer, or the button to ask for one. */
export function ExplainMistake({
  attemptId,
  module,
  question: q,
  onResult
}: {
  attemptId: number
  module: { id: number; name: string }
  question: ReviewQuestion
  onResult: (r: AttemptResult) => void
}) {
  const similar = useSimilar()
  const toast = useToast()
  const saved = q.mistake
  // The explanation there was when Claude was asked, and the results once a new one is in.
  const before = useRef<{ mistake: MistakeExplanation | null; similar: boolean }>({ mistake: null, similar: false })
  const fresh = useRef<AttemptResult | null>(null)
  const request = (): { attemptId: number; questionId: number; similar: boolean } => {
    before.current = { mistake: saved, similar }
    fresh.current = null
    return { attemptId, questionId: q.id, similar }
  }
  const done = (): void => {
    if (!fresh.current) return
    onResult(fresh.current)
    const now = fresh.current.questions.find((x) => x.id === q.id)?.mistake
    if (before.current.similar && (!now?.similarDraft || now.similarDraft === before.current.mistake?.similarDraft)) {
      toast('Claude explained the mistake but didn’t write similar questions. Use Explain again to ask once more.')
    }
  }

  return (
    <div className="mistake" data-testid="mistake">
      {saved ? (
        <MistakeChat attemptId={attemptId} questionId={q.id} mistake={saved} onResult={onResult}>
          <Explanation mistake={saved} module={module} />
        </MistakeChat>
      ) : null}
      <div className="mistake-ask">
        <ClaudeTask
          label={saved ? 'Explain again' : 'Explain with Claude'}
          busyLabel="Claude is explaining this mistake…"
          progressLabel="Explaining"
          dialogTitle="Explain in Claude Desktop"
          dialogText="The prompt is copied. Paste it into a new chat in Claude Desktop and send it. Claude reads this question and your answer, and the explanation appears here when it saves it."
          prompt={async () => (await api('mistakes:prompt', request())).prompt}
          run={async () => {
            fresh.current = await api('mistakes:explain', request())
          }}
          check={async () => {
            const r = await api('attempts:result', { id: attemptId })
            const at = r.questions.find((x) => x.id === q.id)?.mistake?.at
            if (!at || at === before.current.mistake?.at) return false
            fresh.current = r
            return true
          }}
          onDone={done}
          small
          testId="explain-mistake"
        />
        <QuestionTopicPack attemptId={attemptId} moduleId={module.id} question={q} />
        <label className="mistake-similar small">
          <input type="checkbox" checked={similar} onChange={(e) => setSimilar(e.target.checked)} data-testid="explain-similar" />
          Also write similar questions
        </label>
      </div>
    </div>
  )
}

function Explanation({ mistake: m, module }: { mistake: MistakeExplanation; module: { id: number; name: string } }) {
  return (
    <>
      <Part title="Why your answer was wrong" text={m.why} />
      <Part title="The right idea" text={m.correct} />
      {m.tip.trim() ? <Part title="How to spot it next time" text={m.tip} /> : null}
      {m.similarDraft ? <SimilarQuestions title={m.similarDraft} module={module} /> : null}
    </>
  )
}

function Part({ title, text }: { title: string; text: string }) {
  return (
    <div className="mistake-part">
      <h3 className="mini-h">{title}</h3>
      <div>
        <RichText text={text} />
      </div>
    </div>
  )
}

/** Where the similar questions are: a draft in the module, until it is added or discarded. */
function SimilarQuestions({ title, module }: { title: string; module: { id: number; name: string } }) {
  const [waiting, setWaiting] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    api('drafts:list', { moduleId: module.id })
      .then((ds) => live && setWaiting(ds.some((d) => d.title === title)))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [module.id, title])
  if (waiting === null) return null
  return (
    <p className="mistake-similar-where small" data-testid="mistake-similar">
      {waiting ? (
        <>
          Similar questions are waiting as a draft, “{title}”. Review and add it in <a href={href({ name: 'module', id: module.id })}>{module.name}</a>.
        </>
      ) : (
        <>You have already added or discarded the similar questions, “{title}”.</>
      )}
    </p>
  )
}
