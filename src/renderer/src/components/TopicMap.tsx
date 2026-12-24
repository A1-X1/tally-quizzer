import { useEffect, useRef, useState } from 'react'
import { api } from '../api'
import type { TopicTile } from '../../../shared/types'
import { tileBand } from '../../../shared/topics'
import { plural } from '../lib/format'
import { href } from '../lib/router'
import { useReloadOnFocus } from './Exams'
import { base, BANDS, DEFAULT_WEAKEST, useStartSet } from './Study'
import { ErrorNote, useLoad } from './ui'

/** Tiles shown before "Show all": the weakest ones, since the list starts with them. */
const FIRST = 12

/** The module's topics, coloured by how well they are known. Press one to practise it. */
export function TopicMap({ moduleId, archived }: { moduleId: number; archived: boolean }) {
  const { data, error, reload } = useLoad(() => api('modules:topicMap', { id: moduleId }), [moduleId])
  useReloadOnFocus(reload) // With the exam countdown, so the two agree.
  const [all, setAll] = useState(false)
  const run = useStartSet()
  const problem = useRef<HTMLDivElement>(null)
  // The message sits above the tiles, which can be out of sight from the one that was pressed.
  useEffect(() => {
    if (run.error) problem.current?.focus()
  }, [run.error])
  if (!data && !error) return null
  const topics = (data ?? []).filter((t) => t.topic !== '')
  const untagged = (data ?? []).find((t) => t.topic === '')?.questions ?? 0
  const shown = all ? topics : topics.slice(0, FIRST)

  return (
    <section className="section" aria-labelledby="tm-h" data-testid="topic-map">
      <div className="section-head">
        <h2 id="tm-h">Topic map</h2>
      </div>
      {error ? (
        <ErrorNote>{error}</ErrorNote>
      ) : topics.length === 0 ? (
        <p className="muted small">
          {untagged === 0
            ? "Add a quiz to this module and its topics appear here, with how well you know each one."
            : 'None of the questions here have a topic, so there is nothing to map. '}
          {untagged > 0 ? <a href={href({ name: 'help', section: 'csv' })}>Add a topic column to your CSV.</a> : null}
        </p>
      ) : (
        <>
          <p className="topic-note">
            {archived ? 'Restore this module from the archive to practise its topics.' : `Press a topic to practise it: up to ${DEFAULT_WEAKEST} questions, the weakest first.`}
          </p>
          {run.error ? (
            <div className="study-error topic-problem" ref={problem} tabIndex={-1}>
              <ErrorNote>{run.error}</ErrorNote>
              {run.clash ? (
                <button type="button" className="btn btn-secondary btn-sm" onClick={run.clash}>
                  Start this one instead
                </button>
              ) : null}
            </div>
          ) : null}
          <ul className="topic-tiles" id="tm-tiles">
            {shown.map((t) => (
              <li key={t.topic}>
                <Tile
                  tile={t}
                  disabled={archived || run.busy}
                  onStart={() => void run.start({ ...base(moduleId, 'review'), count: DEFAULT_WEAKEST, topics: [t.topic] })}
                />
              </li>
            ))}
          </ul>
          {topics.length > FIRST ? (
            <button type="button" className="btn btn-ghost btn-sm" aria-expanded={all} aria-controls="tm-tiles" onClick={() => setAll(!all)} data-testid="all-topics">
              {all ? `Show the first ${FIRST}` : `Show all ${topics.length} topics`}
            </button>
          ) : null}
          {untagged > 0 ? (
            <p className="viz-note" data-testid="untagged">
              {untagged === 1 ? '1 question has no topic, so it isn’t' : `${plural(untagged, 'question')} have no topic, so they aren’t`} on the map.
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}

function Tile({ tile: t, disabled, onStart }: { tile: TopicTile; disabled: boolean; onStart: () => void }) {
  const band = tileBand(t)
  const label = BANDS.find((b) => b.key === band)!.label
  const parts = BANDS.filter((b) => t[b.key] > 0)
  const counts = parts.map((b) => `${t[b.key]} ${b.label.toLowerCase()}`).join(', ')
  return (
    <button type="button" className={`topic-tile is-${band}`} disabled={disabled} onClick={onStart} title={`${t.topic}: ${counts}`} data-testid="topic-tile" data-band={band}>
      <span className="topic-name">{t.topic}</span>
      <span className="topic-line">
        <span className="topic-state">
          <span className={`strength-dot strength-${band}`} aria-hidden="true" />
          {label}
        </span>
        <span className="topic-count num">
          {t.secure} of {t.questions} secure
        </span>
      </span>
      <span className="topic-bar" aria-hidden="true">
        {parts.map((b) => (
          <span key={b.key} className={`strength-${b.key}`} style={{ flexGrow: t[b.key] }} />
        ))}
      </span>
    </button>
  )
}
