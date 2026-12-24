import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { PackConcept, PackPart, PackStats, StudyPack } from '../../../shared/types'
import { api } from '../api'
import { TallyMark } from '../components/Icon'
import { RichText } from '../components/RichText'
import { fitSlide, fitWidth } from '../lib/packPages'
import { fmtDate, fmtDuration, fmtMarks, plural } from '../lib/format'

// A study pack laid out for paper. The hidden window opens this page, waits for
// <html data-print="ready">, and prints it: an A4 report, or 16:9 slides. It is always light.
//
// The screen layout is exactly the printed one (same widths, no @media print), so what is
// measured here to make long content fit is what comes out in the PDF.

const root = document.documentElement

/** Text for a CSS string in the page footer. */
const cssString = (s: string): string => `"${s.replace(/["\\]/g, '\\$&').replace(/[\n\r<>]/g, ' ')}"`

function pageCss(part: PackPart, pack: StudyPack): string {
  if (part === 'slides') return '@page { size: 1280px 720px; margin: 0 }'
  const small = 'font: 500 8pt "Instrument Sans Variable", sans-serif; color: #5a6170;'
  return `@page {
    size: A4 portrait;
    margin: 17mm 17mm 19mm;
    @bottom-left { content: ${cssString(pack.moduleName.slice(0, 80))}; ${small} }
    @bottom-right { content: counter(page) " of " counter(pages); ${small} }
  }`
}

export function PrintPack({ id, part }: { id: number; part: PackPart }) {
  const [pack, setPack] = useState<StudyPack | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    root.dataset.theme = 'light'
    root.classList.add('printing')
  }, [])
  useEffect(() => {
    api('packs:get', { id })
      .then(setPack)
      .catch(() => (root.dataset.print = 'failed'))
  }, [id])

  useEffect(() => {
    const el = ref.current
    if (!pack || !el) return
    document.title = pack.title
    let live = true
    void (async () => {
      // Reading a size lays the page out, which is what asks for the fonts it uses.
      void el.offsetHeight
      await document.fonts.ready
      if (!live) return
      fitWidth(el)
      for (const s of el.querySelectorAll<HTMLElement>('.ps')) fitSlide(s)
      void el.offsetHeight
      await document.fonts.ready
      if (live) root.dataset.print = 'ready'
    })().catch(() => (root.dataset.print = 'failed'))
    return () => {
      live = false
    }
  }, [pack])

  if (!pack) return null
  return (
    <div ref={ref} className={part === 'slides' ? 'print print-slides' : 'print print-report'}>
      <style>{pageCss(part, pack)}</style>
      {part === 'slides' ? <Slides pack={pack} /> : <Report pack={pack} />}
    </div>
  )
}

const scoreOf = (s: PackStats): number => (s.available > 0 ? Math.round((s.awarded / s.available) * 100) : 0)

/** Which answers a pack covers, in words. */
function coverage(p: StudyPack): string {
  const quizzes = p.stats.quizzes
  const from = quizzes.length === 1 ? quizzes[0].title : plural(quizzes.length, 'quiz', 'quizzes')
  const topics = p.scope.topics.filter(Boolean)
  return [
    from,
    p.scope.attemptId !== null || p.stats.quizzes.every((q) => q.attempts === 1) ? '' : p.scope.answers === 'all' ? 'every answer' : 'latest answers',
    topics.length ? (topics.length <= 3 ? topics.join(', ') : plural(topics.length, 'topic')) : ''
  ]
    .filter(Boolean)
    .join(' · ')
}

/** Mistakes as tally marks, five to a bundle: four strokes and one across. */
function Tallies({ count }: { count: number }) {
  const shown = Math.min(count, 60)
  const groups = Array.from({ length: Math.ceil(shown / 5) }, (_, i) => Math.min(5, shown - i * 5))
  return (
    <div className="tallies" aria-hidden="true">
      {groups.map((n, i) => (
        <svg key={i} viewBox="0 0 46 40" width="46" height="40">
          {Array.from({ length: Math.min(n, 4) }, (_, k) => (
            <path key={k} d={`M${8 + k * 10} 5v30`} className="tally-stroke" />
          ))}
          {n === 5 ? <path d="M2 29 44 11" className="tally-cross" /> : null}
        </svg>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// The report

function Report({ pack }: { pack: StudyPack }) {
  const { stats, content } = pack
  return (
    <article className="pr">
      <header className="pr-head">
        <p className="pr-brand">
          <TallyMark size={18} /> <span>Study pack</span>
          <span className="pr-date">{fmtDate(pack.createdAt)}</span>
        </p>
        <h1>
          <RichText text={pack.title} />
        </h1>
        <p className="pr-sub">
          {pack.moduleName}. {coverage(pack)}
        </p>
      </header>

      <div className="pr-lead">
        <RichText text={content.summary} />
      </div>

      <dl className="pr-facts">
        <div>
          <dt>Score</dt>
          <dd>{scoreOf(stats)}%</dd>
          <dd className="pr-fact-sub">
            {fmtMarks(stats.awarded)} of {plural(stats.available, 'mark')}
          </dd>
        </div>
        <div>
          <dt>To go over</dt>
          <dd>{stats.wrong}</dd>
          <dd className="pr-fact-sub">of {plural(stats.questions, 'question')}</dd>
        </div>
        <div>
          <dt>Time</dt>
          <dd>{fmtDuration(stats.seconds)}</dd>
          <dd className="pr-fact-sub">{stats.questions ? `${fmtDuration(stats.seconds / stats.questions)} a question` : ''}</dd>
        </div>
        <div>
          <dt>Concepts</dt>
          <dd>{content.concepts.length}</dd>
          <dd className="pr-fact-sub">in this pack</dd>
        </div>
      </dl>

      {stats.topics.length ? (
        <section>
          <h2>By topic</h2>
          <table className="pr-topics">
            <caption className="sr-only">Marks by topic, weakest first</caption>
            <tbody>
              {stats.topics.map((t) => (
                <tr key={t.topic}>
                  <th scope="row">{t.topic}</th>
                  <td className="pr-bar-cell">
                    <span className="pr-bar">
                      <span style={{ width: `${Math.max(0, Math.min(100, t.percentage))}%` }} />
                    </span>
                  </td>
                  <td className="pr-num">{Math.round(t.percentage)}%</td>
                  <td className="pr-num pr-dim">
                    {fmtMarks(t.awarded)} of {fmtMarks(t.available)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      {content.patterns.length ? (
        <section>
          <h2>What keeps happening</h2>
          <ul className="pr-patterns">
            {content.patterns.map((p, i) => (
              <li key={i}>
                <h3>
                  <RichText text={p.title} />
                </h3>
                <RichText text={p.detail} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h2>What to do next</h2>
        <ol className="pr-plan">
          {content.plan.map((s, i) => (
            <li key={i}>
              <div>
                <RichText text={s} />
              </div>
            </li>
          ))}
        </ol>
      </section>

      {stats.traps.length ? (
        <section>
          <h2>Traps that caught you</h2>
          <ul className="pr-traps">
            {stats.traps.slice(0, 16).map((t) => (
              <li key={t.trap}>
                {t.trap} <b>{t.count === 1 ? 'once' : t.count === 2 ? 'twice' : `${t.count} times`}</b>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section>
        <h2>The concepts</h2>
        <ol className="pr-concepts">
          {content.concepts.map((c, i) => (
            <li key={i}>
              <h3>
                <RichText text={c.title} />
              </h3>
              {c.topic || c.source ? <p className="pr-dim pr-where">{[c.topic, c.source].filter(Boolean).join(' · ')}</p> : null}
              <RichText text={c.misunderstanding} />
              {c.remember ? (
                <p className="pr-remember">
                  <RichText text={c.remember} />
                </p>
              ) : null}
            </li>
          ))}
        </ol>
        <p className="pr-dim pr-note">The slides explain each concept in full, with definitions and worked examples.</p>
      </section>

      {stats.quizzes.length ? (
        <section>
          <h2>{stats.quizzes.length === 1 ? 'Quiz covered' : 'Quizzes covered'}</h2>
          <table className="pr-quizzes">
            <thead>
              <tr>
                <th scope="col">Quiz</th>
                <th scope="col" className="pr-num">
                  Attempts
                </th>
                <th scope="col" className="pr-num">
                  Score
                </th>
              </tr>
            </thead>
            <tbody>
              {stats.quizzes.map((q) => (
                <tr key={q.quizId}>
                  <td>{q.title}</td>
                  <td className="pr-num">{q.attempts}</td>
                  <td className="pr-num">{Math.round(q.percentage)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}
    </article>
  )
}

// ---------------------------------------------------------------------------
// The slides

function Part({ name, kind, children }: { name: string; kind: string; children: ReactNode }) {
  return (
    <section className={`ps-part ps-${kind}`}>
      <h3>{name}</h3>
      {children}
    </section>
  )
}

function ConceptSlide({ c, n, of, moduleName }: { c: PackConcept; n: number; of: number; moduleName: string }) {
  return (
    <section className="ps ps-concept">
      <header className="ps-head">
        <p className="ps-where">
          <span className="ps-n">
            {n} <span>of {of}</span>
          </span>
          {c.topic ? <span>{c.topic}</span> : null}
        </p>
        <h2>
          <RichText text={c.title} />
        </h2>
      </header>
      <div className="ps-fit">
        <div className="ps-cols">
          <div className="ps-side">
            <Part name="What went wrong" kind="wrong">
              <RichText text={c.misunderstanding} />
            </Part>
            {c.definitions.length ? (
              <Part name={c.definitions.length === 1 ? 'Key term' : 'Key terms'} kind="terms">
                <dl>
                  {c.definitions.map((d, i) => (
                    <div key={i}>
                      <dt>
                        <RichText text={d.term} />
                      </dt>
                      <dd>
                        <RichText text={d.meaning} />
                      </dd>
                    </div>
                  ))}
                </dl>
              </Part>
            ) : null}
          </div>
          <div className="ps-main">
            <Part name="The right idea" kind="idea">
              <RichText text={c.idea} />
            </Part>
            {c.example ? (
              <Part name="Worked example" kind="example">
                <RichText text={c.example} />
              </Part>
            ) : null}
          </div>
        </div>
        {c.remember ? (
          <div className="ps-remember">
            <span>Remember</span> <RichText text={c.remember} />
          </div>
        ) : null}
      </div>
      <footer className="ps-foot">
        <span>{c.source ? `Source: ${c.source}` : ''}</span>
        <span>{moduleName}</span>
      </footer>
    </section>
  )
}

function Slides({ pack }: { pack: StudyPack }) {
  const { stats, content } = pack
  return (
    <>
      <section className="ps ps-title">
        <div className="ps-fit">
          <p className="ps-brand">
            <TallyMark size={26} /> <span>{pack.moduleName}</span>
          </p>
          <div className="ps-title-main">
            <Tallies count={stats.wrong} />
            <h1 className={pack.title.length > 60 ? 'is-long-title' : ''}>
              <RichText text={pack.title} />
            </h1>
            <p className="ps-title-sub">
              {plural(stats.wrong, 'mistake')}, {plural(content.concepts.length, 'idea')} to fix {stats.wrong === 1 ? 'it' : 'them'}.
            </p>
          </div>
          <p className="ps-title-foot">
            <span>{coverage(pack)}</span>
            <span>
              {scoreOf(stats)}% · {fmtDate(pack.createdAt)}
            </span>
          </p>
        </div>
      </section>
      {content.concepts.map((c, i) => (
        <ConceptSlide key={i} c={c} n={i + 1} of={content.concepts.length} moduleName={pack.moduleName} />
      ))}
      <section className="ps ps-plan">
        <div className="ps-fit">
          <h2>What to do next</h2>
          <ol className={content.plan.length > 5 ? 'is-many' : ''}>
            {content.plan.map((s, i) => (
              <li key={i}>
                <div>
                  <RichText text={s} />
                </div>
              </li>
            ))}
          </ol>
        </div>
      </section>
    </>
  )
}
