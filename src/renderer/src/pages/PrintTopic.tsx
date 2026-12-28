import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { TopicDiagram, TopicExample, TopicPack, TopicQuestion, TopicSlide } from '../../../shared/types'
import { api } from '../api'
import { TallyMark } from '../components/Icon'
import { RichText } from '../components/RichText'
import { fitSlide, fitWidth, repeatHeading, type Fit } from '../lib/packPages'
import { fmtDate, plural } from '../lib/format'

// A topic pack as 16:9 lecture slides. The hidden window opens this page, waits for
// <html data-print="ready">, and prints it. It is always light, and what is measured here to
// carry long text onto more slides is exactly what comes out in the PDF.

const root = document.documentElement

type Section = 'explain' | 'examples' | 'questions' | 'recap'
type Kind = 'title' | 'outcomes' | 'explain' | 'example' | 'question' | 'solution' | 'recap'

const SECTIONS: { key: Section; label: string }[] = [
  { key: 'explain', label: 'Explanation' },
  { key: 'examples', label: 'Examples' },
  { key: 'questions', label: 'Questions' },
  { key: 'recap', label: 'Recap' }
]

/** Body text is 26px times these: never below 22px. */
const FIT: Fit = {
  page: '.tp-fit',
  parts: '.tp-part',
  whole: '.tp-whole',
  column: 'tp-col',
  sizes: [1.08, 1, 0.95, 0.9],
  longSizes: [0.92, 0.86],
  again: (h) => {
    const p = repeatHeading(h, 'tp-again')
    p.append(' (continued)')
    return p
  }
}
/** The opening slide stays one slide, whatever its length. */
const TITLE_FIT: Fit = { ...FIT, sizes: [1, 0.92, 0.84, 0.76, 0.68, 0.6], longSizes: [] }

export function PrintTopic({ id }: { id: number }) {
  const [pack, setPack] = useState<TopicPack | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    root.dataset.theme = 'light'
    root.classList.add('printing')
  }, [])
  useEffect(() => {
    api('topicPacks:get', { id })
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
      // A drawing that won't decode still takes its place, with its description.
      await Promise.all([...el.querySelectorAll('img')].map((i) => i.decode().catch(() => undefined)))
      if (!live) return
      fitWidth(el)
      for (const s of el.querySelectorAll<HTMLElement>('.tp')) {
        dropWhatDoesNotFit(s)
        fitSlide(s, s.dataset.kind === 'title' ? TITLE_FIT : FIT)
      }
      finishPages(el)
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
    <div ref={ref} className="print print-topic">
      <style>{'@page { size: 1280px 720px; margin: 0 }'}</style>
      <Slides pack={pack} />
    </div>
  )
}

/** A solution shows its question's drawing again only when the working leaves room for it. */
function dropWhatDoesNotFit(slide: HTMLElement): void {
  const again = slide.querySelector('.tp-again-figure')
  const page = slide.querySelector<HTMLElement>('.tp-fit')
  if (!again || !page) return
  fitWidth(slide)
  if (page.scrollHeight <= page.clientHeight + 1) return
  again.parentElement!.className = 'tp-layout is-plain'
  again.remove()
}

/** Once every slide is made: give a question that ran on its room to work, and number the pages. */
function finishPages(el: HTMLElement): void {
  const slides = [...el.querySelectorAll<HTMLElement>('.tp')]
  slides.forEach((s, i) => {
    if (s.dataset.kind === 'question' && s.classList.contains('is-dealt') && slides[i + 1]?.dataset.kind !== 'question') {
      const empty = [...s.querySelectorAll<HTMLElement>('.tp-col')].find((c) => !c.childElementCount)
      empty?.append(Object.assign(document.createElement('div'), { className: 'tp-space' }))
    }
    // A drawing left on a page of its own has the whole width.
    const [first, second] = s.querySelectorAll<HTMLElement>('.tp-col')
    if (second && !second.childElementCount && first.querySelector('.tp-figure')) first.classList.add('is-wide')
    const n = s.querySelector('.tp-page')
    if (n) n.textContent = `${i + 1} of ${slides.length}`
  })
}

// ---------------------------------------------------------------------------
// Drawings

/** A drawing is only ever shown as a picture, so nothing in it can run or load anything. */
function pictureOf(svg: string): string {
  let bytes = ''
  for (const b of new TextEncoder().encode(svg)) bytes += String.fromCharCode(b)
  return `data:image/svg+xml;base64,${btoa(bytes)}`
}

function sizeOf(svg: string): { width: number; height: number } {
  const box = /\sviewBox\s*=\s*["']\s*[-\d.e]+[\s,]+[-\d.e]+[\s,]+([\d.e]+)[\s,]+([\d.e]+)/.exec(svg)
  const width = Number(box?.[1])
  const height = Number(box?.[2])
  return width > 0 && height > 0 ? { width, height } : { width: 4, height: 3 }
}

/** Wide drawings sit under the text; the rest sit beside it. */
const isWide = (d: TopicDiagram): boolean => sizeOf(d.svg).width / sizeOf(d.svg).height >= 1.8

function Figure({ d }: { d: TopicDiagram }) {
  const { width, height } = sizeOf(d.svg)
  return (
    <figure className="tp-part tp-whole tp-figure">
      <img src={pictureOf(d.svg)} alt={d.alt} style={{ aspectRatio: `${width} / ${height}` }} />
    </figure>
  )
}

// ---------------------------------------------------------------------------
// The slides

function Slide({
  kind,
  section,
  heading,
  count,
  source,
  moduleName,
  children
}: {
  kind: Kind
  section: Section | null
  heading: ReactNode
  count?: string
  /** Outside the text that is fitted, so it sits in one place and stays on a slide that runs on. */
  source?: string | null
  moduleName: string
  children: ReactNode
}) {
  return (
    <section className={`tp tp-${kind}`} data-kind={kind}>
      <header className="tp-head">
        <h2>{heading}</h2>
        {count ? <p className="tp-count">{count}</p> : null}
      </header>
      <div className="tp-fit">{children}</div>
      {source ? <p className="tp-source">Source: {source}</p> : null}
      <footer className="tp-foot">
        <span className="tp-module">{moduleName}</span>
        <ol className="tp-track">
          {SECTIONS.map((s) => (
            <li key={s.key} className={s.key === section ? 'is-on' : undefined}>
              {s.label}
            </li>
          ))}
        </ol>
        <span className="tp-page" />
      </footer>
    </section>
  )
}

/** Text with a drawing beside it, under it, or with neither. */
function Layout({ diagram, aside, children }: { diagram: TopicDiagram | null; aside?: ReactNode; children: ReactNode }) {
  const shape = diagram ? (isWide(diagram) ? 'is-below' : 'is-beside') : aside ? 'is-aside' : 'is-plain'
  return (
    <div className={`tp-layout ${shape}`}>
      <div className="tp-text">{children}</div>
      {diagram ? <Figure d={diagram} /> : null}
      {aside}
    </div>
  )
}

function Terms({ terms }: { terms: TopicSlide['terms'] }) {
  return (
    <div className="tp-part tp-terms">
      <h3>{terms.length === 1 ? 'Key term' : 'Key terms'}</h3>
      <dl>
        {terms.map((t, i) => (
          <div key={i}>
            <dt>
              <RichText text={t.term} />
            </dt>
            <dd>
              <RichText text={t.meaning} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Body({ text, className = '' }: { text: string; className?: string }) {
  return (
    <div className={`tp-part ${className}`}>
      <RichText text={text} />
    </div>
  )
}

function Answer({ text }: { text: string }) {
  return (
    <div className="tp-part tp-whole tp-answer">
      <h3>Answer</h3>
      <RichText text={text} />
    </div>
  )
}

function Explain({ s, moduleName }: { s: TopicSlide; moduleName: string }) {
  // With no drawing the terms have the right-hand side to themselves.
  const terms = s.terms.length ? <Terms terms={s.terms} /> : null
  return (
    <Slide kind="explain" section="explain" heading={<RichText text={s.title} />} source={s.source} moduleName={moduleName}>
      <Layout diagram={s.diagram} aside={s.diagram ? undefined : terms}>
        <Body text={s.body} />
        {s.diagram ? terms : null}
        {s.remember ? (
          <div className="tp-part tp-whole tp-remember">
            <h3>Remember</h3>
            <RichText text={s.remember} />
          </div>
        ) : null}
      </Layout>
    </Slide>
  )
}

function Example({ x, n, of, moduleName }: { x: TopicExample; n: number; of: number; moduleName: string }) {
  return (
    <Slide kind="example" section="examples" heading={<RichText text={x.title} />} count={`Worked example ${n} of ${of}`} moduleName={moduleName}>
      <Layout diagram={x.diagram}>
        <Body text={x.question} className="tp-asked" />
        <div className="tp-part tp-working">
          <ol className="tp-steps">
            {x.steps.map((step, i) => (
              <li key={i} data-n={i + 1}>
                <RichText text={step} />
              </li>
            ))}
          </ol>
        </div>
        <Answer text={x.answer} />
      </Layout>
    </Slide>
  )
}

function Question({ q, n, of, moduleName }: { q: TopicQuestion; n: number; of: number; moduleName: string }) {
  // The question again above its working, when it is short enough to sit there.
  const recall = q.question.length <= 180 && !q.question.includes('\n')
  return (
    <>
      <Slide kind="question" section="questions" heading={`Question ${n}`} count={`Your turn, ${n} of ${of}`} moduleName={moduleName}>
        {/* A wide drawing goes between the question and the room to answer it. */}
        <Layout diagram={q.diagram && !isWide(q.diagram) ? q.diagram : null}>
          <Body text={q.question} className="tp-ask" />
          {q.diagram && isWide(q.diagram) ? <Figure d={q.diagram} /> : null}
          {q.marks ? <p className="tp-part tp-whole tp-marks">[{plural(q.marks, 'mark')}]</p> : null}
          <div className="tp-space" />
        </Layout>
      </Slide>
      <Slide kind="solution" section="questions" heading={`Question ${n}: solution`} moduleName={moduleName}>
        <div className={`tp-layout ${!q.diagram ? 'is-plain' : isWide(q.diagram) ? 'is-below' : 'has-again'}`}>
          <div className="tp-text">
            {recall ? <Body text={q.question} className="tp-recall" /> : null}
            <Body text={q.solution} />
            <Answer text={q.answer} />
          </div>
          {q.diagram ? (
            <figure className="tp-again-figure">
              <img src={pictureOf(q.diagram.svg)} alt={q.diagram.alt} />
            </figure>
          ) : null}
        </div>
      </Slide>
    </>
  )
}

/** The materials a pack came from, the first few by name. */
function basedOn(materials: string[]): string {
  if (!materials.length) return ''
  const more = materials.length - 3
  return `From ${materials.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

function Slides({ pack }: { pack: TopicPack }) {
  const { content, moduleName } = pack
  return (
    <>
      <section className="tp tp-title" data-kind="title">
        <div className="tp-fit">
          <p className="tp-brand">
            <TallyMark size={24} /> <span>{moduleName}</span>
          </p>
          <div className="tp-title-main">
            <h1>
              <RichText text={pack.title} />
            </h1>
            <div className="tp-overview">
              <RichText text={content.overview} />
            </div>
          </div>
          <p className="tp-title-foot">
            <span>{basedOn(pack.materials)}</span>
            <span>{fmtDate(pack.createdAt)}</span>
          </p>
        </div>
      </section>
      <Slide kind="outcomes" section={null} heading="By the end you can" moduleName={moduleName}>
        <div className="tp-layout is-plain">
          <div className="tp-text">
            <div className="tp-part">
              <ul className={content.outcomes.length > 4 ? 'tp-points is-many' : 'tp-points'}>
                {content.outcomes.map((o, i) => (
                  <li key={i}>
                    <RichText text={o} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </Slide>
      {content.explain.map((s, i) => (
        <Explain key={i} s={s} moduleName={moduleName} />
      ))}
      {content.examples.map((x, i) => (
        <Example key={i} x={x} n={i + 1} of={content.examples.length} moduleName={moduleName} />
      ))}
      {content.questions.map((q, i) => (
        <Question key={i} q={q} n={i + 1} of={content.questions.length} moduleName={moduleName} />
      ))}
      <Slide kind="recap" section="recap" heading="What to remember" moduleName={moduleName}>
        <div className="tp-layout is-plain">
          <div className="tp-text">
            <div className="tp-part">
              <ul className={content.recap.length > 4 ? 'tp-points is-recap is-many' : 'tp-points is-recap'}>
                {content.recap.map((o, i) => (
                  <li key={i}>
                    <RichText text={o} />
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </Slide>
    </>
  )
}
