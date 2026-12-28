// Making printed study and topic packs fit their pages. Paper can't scroll, so anything too wide is shrunk,
// a slide's text is sized to fill the slide, and a concept with more than one slide can hold at a
// readable size is dealt out over as many as it needs, under the same heading.
//
// This works on the finished page of the hidden window, which is never drawn again afterwards.

const inlineMaths = '.rich .math:not(.math-display)'

/** Shrink formulas, tables and code that are wider than their column. */
export function fitWidth(el: HTMLElement): void {
  for (const x of el.querySelectorAll<HTMLElement>(`.math-display, .rich-table, .proof, ${inlineMaths}`)) {
    x.style.zoom = ''
    const inline = x.matches(inlineMaths)
    if (inline) keepWhole(x)
    // An inline formula breaks between its parts, so only one part can be too wide.
    const room = inline ? (x.closest<HTMLElement>('p, li, td, th, .rich')?.parentElement?.clientWidth ?? 0) : x.clientWidth
    const need = inline
      ? Math.max(0, ...[...x.querySelectorAll<HTMLElement>('.base')].map((b) => b.offsetWidth))
      : (x.matches('.rich-table') ? (x.firstElementChild as HTMLElement) : x).scrollWidth
    if (room > 0 && need > room + 1) x.style.zoom = String(Math.max(0.3, room / need))
  }
}

/** On topic slides, a formula that fits on a line isn't broken across two. */
function keepWhole(x: HTMLElement): void {
  if (!x.closest('.print-topic') || x.closest('table')) return
  x.style.whiteSpace = 'nowrap'
  const line = x.closest<HTMLElement>('p, li, dd, dt, div')
  if (!line) return
  const style = getComputedStyle(line)
  if (x.offsetWidth > line.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)) x.style.whiteSpace = ''
}

/** Text sizes to try, largest first. A concept that fits at none of them gets more slides. */
const SIZES = [1.36, 1.24, 1.12, 1.06, 1, 0.94, 0.88]
/** The opening and closing slides stay one slide each, however long their text. */
const SMALLER = [0.82, 0.76, 0.7, 0.64, 0.58, 0.52, 0.46]
/** Sizes for a concept with several slides: the smaller is used only if it saves a slide. */
const LONG_SIZES = [0.94, 0.88]

const over = (el: HTMLElement): boolean => el.scrollHeight > el.clientHeight + 1

/** How one kind of slide is made to fit. */
export interface Fit {
  /** The box that mustn't overflow. */
  page: string
  /** The pieces dealt out over more slides, in reading order, and those of them never split. */
  parts: string
  whole: string
  /** The class of each column of a dealt slide. */
  column: string
  /** Sizes for a slide on its own, largest first. */
  sizes: number[]
  /** Sizes for a slide that runs on; empty when it has to stay one slide. */
  longSizes: number[]
  /** Mark the heading of a slide that carries on. */
  again: (heading: HTMLElement) => HTMLElement
}

/** The heading again, but only once in the PDF's outline. */
export function repeatHeading(heading: HTMLElement, className: string): HTMLElement {
  const p = document.createElement('p')
  p.className = className
  p.append(...heading.childNodes)
  heading.replaceWith(p)
  return p
}

function packFit(slide: HTMLElement): Fit {
  const concept = slide.classList.contains('ps-concept')
  return {
    page: '.ps-fit',
    parts: '.ps-part, .ps-remember',
    whole: '.ps-remember',
    column: 'ps-col',
    sizes: concept ? SIZES : [...SIZES, ...SMALLER],
    longSizes: concept ? LONG_SIZES : [],
    again: (h) => repeatHeading(h, 'ps-again')
  }
}

export function fitSlide(slide: HTMLElement, fit: Fit = packFit(slide)): void {
  const page = slide.querySelector<HTMLElement>(fit.page)
  if (!page) return
  for (const size of fit.sizes) {
    slide.style.setProperty('--fs', String(size))
    fitWidth(slide)
    if (!over(page)) return
  }
  if (!fit.longSizes.length) return
  const tries = fit.longSizes.map((size) => {
    const pages = deal(slide, size, fit)
    for (const p of pages) p.remove()
    return pages
  })
  slide.replaceWith(...tries.reduce((best, t) => (t.length < best.length ? t : best)))
}

/** The smallest pieces of a part that are kept whole, each inside a copy of what holds it. */
function piecesOf(part: HTMLElement): { holder: HTMLElement[]; piece: Node }[] {
  const out: { holder: HTMLElement[]; piece: Node }[] = []
  const shell = (el: HTMLElement): HTMLElement => el.cloneNode(false) as HTMLElement
  /** A list is dealt out item by item, each inside a copy of the list it came from. */
  const items = (holder: HTMLElement[], list: HTMLElement): void => {
    const first = Number(list.getAttribute('start') ?? 1)
    ;[...list.children].forEach((li, i) => {
      const copy = shell(list)
      if (list.matches('ol')) copy.setAttribute('start', String(first + i))
      // The list is told apart by its original, so items that stay together share one copy.
      out.push({ holder: [...holder, Object.assign(copy, { from: list })], piece: li })
    })
  }
  for (const child of [...part.children] as HTMLElement[]) {
    if (child.matches('h3')) continue
    if (child.matches('dl')) for (const d of [...child.children]) out.push({ holder: [child], piece: d })
    else if (child.matches('.rich-block')) {
      for (const block of [...child.children] as HTMLElement[]) {
        if (block.matches('ul, ol')) items([child], block)
        else out.push({ holder: [child], piece: block })
      }
    } else if (child.matches('ul, ol')) items([], child)
    else out.push({ holder: [], piece: child })
  }
  return out
}

/** A paragraph's contents, cut where a line may end. */
function wordsOf(el: HTMLElement): Node[] {
  return [...el.childNodes].flatMap((n) => (n.nodeType === Node.TEXT_NODE ? (n.textContent ?? '').split(/(?<=\s)/).map((w) => document.createTextNode(w)) : [n]))
}

/** Lay a long slide out over several, in two columns each, in reading order. */
function deal(slide: HTMLElement, size: number, fit: Fit): HTMLElement[] {
  const pages: HTMLElement[] = []
  const parts = [...slide.querySelectorAll<HTMLElement>(fit.parts)]
  const work = parts.map((part) => ({ part, pieces: part.matches(fit.whole) ? [] : piecesOf(part) }))
  const blank = slide.cloneNode(true) as HTMLElement
  blank.style.setProperty('--fs', String(size))
  blank.classList.add('is-dealt')
  blank.querySelector(fit.page)!.innerHTML = `<div class="${fit.column}"></div>`.repeat(2)

  let last: HTMLElement = slide
  let cols: HTMLElement[] = []
  let col!: HTMLElement
  const nextColumn = (): void => {
    const next = cols[cols.indexOf(col) + 1]
    if (next) {
      col = next
      return
    }
    const page = blank.cloneNode(true) as HTMLElement
    if (last !== slide) {
      const h = page.querySelector<HTMLElement>('h2')
      if (h) fit.again(h)
    }
    last.after(page)
    last = page
    pages.push(page)
    cols = [...page.querySelectorAll<HTMLElement>(`.${fit.column}`)]
    col = cols[0]
  }
  nextColumn()

  for (const { part, pieces } of work) {
    if (!pieces.length) {
      const whole = part.cloneNode(true) as HTMLElement
      col.append(whole)
      if (over(col) && col.children.length > 1) {
        nextColumn()
        col.append(whole)
      }
      shrink(whole)
      continue
    }
    /** This part's box in the current column, and the open copies of what holds its pieces. */
    let box: HTMLElement | null = null
    let open: { from: HTMLElement; el: HTMLElement }[] = []
    const place = (holder: HTMLElement[], piece: Node, start: boolean): void => {
      if (!box) {
        box = part.cloneNode(false) as HTMLElement
        const h = start ? part.querySelector('h3') : null
        if (h) box.append(h.cloneNode(true))
        col.append(box)
        open = []
      }
      let at: HTMLElement = box
      holder.forEach((h, i) => {
        const from = (h as HTMLElement & { from?: HTMLElement }).from ?? h
        if (open[i]?.from !== from) {
          const el = h.cloneNode(false) as HTMLElement
          at.append(el)
          open = [...open.slice(0, i), { from, el }]
        }
        at = open[i].el
      })
      open = open.slice(0, holder.length)
      at.append(piece)
    }
    const undo = (piece: Node): void => {
      let up = piece.parentElement
      piece.parentNode?.removeChild(piece)
      while (up && up !== col && ![...up.children].some((c) => !c.matches('h3'))) {
        const parent: HTMLElement | null = up.parentElement
        up.remove()
        up = parent
      }
      if (!box?.isConnected) box = null
      open = open.filter((o) => o.el.isConnected)
    }
    pieces.forEach(({ holder, piece: original }, i) => {
      // A line ending in a colon leads into what follows, so it goes where that goes.
      const next = pieces[i + 1]
      if (next && (original as HTMLElement).matches?.('p') && original.textContent?.trim().endsWith(':')) {
        const lead = original.cloneNode(true) as HTMLElement
        const led = next.piece.cloneNode(true) as HTMLElement
        place(holder, lead, i === 0)
        place(next.holder, led, false)
        fitWidth(col)
        const apart = over(col)
        undo(led)
        undo(lead)
        if (apart && col.childElementCount > 0) {
          nextColumn()
          box = null
        }
      }
      const piece = original.cloneNode(true) as HTMLElement
      const start = i === 0
      place(holder, piece, start)
      fitWidth(piece.parentElement ?? col)
      if (!over(col)) return
      const splits = piece.matches('p, .rich:not(.rich-block)')
      if (!splits || col.clientHeight - (piece.offsetTop - col.offsetTop) < 90) {
        // Better at the top of the next column than squeezed in at the foot of this one.
        const alone = col.children.length === 1 && start
        undo(piece)
        if (!alone) nextColumn()
        box = null
        place(holder, piece, start)
        fitWidth(piece.parentElement ?? col)
        if (!over(col)) return
        if (!splits) {
          shrink(piece)
          return
        }
      }
      // A paragraph longer than the room left runs on into the next column.
      let run = piece
      const words = wordsOf(piece)
      run.replaceChildren()
      for (const w of words) {
        run.append(w)
        if (!over(col) || run.childNodes.length === 1) continue
        w.parentNode?.removeChild(w)
        nextColumn()
        box = null
        run = piece.cloneNode(false) as HTMLElement
        place(holder, run, false)
        run.append(w)
      }
    })
    if (box) (box as HTMLElement).normalize()
  }
  return pages

  /** Something that can't be split and is taller than a whole column. */
  function shrink(el: HTMLElement): void {
    for (let z = 0.95; over(col) && z >= 0.3; z -= 0.05) el.style.zoom = z.toFixed(2)
  }
}
