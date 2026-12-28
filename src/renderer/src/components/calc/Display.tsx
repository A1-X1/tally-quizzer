import { useLayoutEffect, useRef } from 'react'
import type { Screen } from '../../../../shared/calc/types'
import { GraphView } from './GraphSlot'
import { calcTex } from './tex'

function Tex({ tex, className }: { tex: string; className?: string }) {
  return <span className={className} dangerouslySetInnerHTML={{ __html: calcTex(tex) }} />
}

export function Display({ screen }: { screen: Screen }) {
  const ref = useRef<HTMLDivElement>(null)
  // Keep the cursor, the chosen item or the cell being filled in view.
  useLayoutEffect(() => {
    const target = ref.current?.querySelector<HTMLElement>('.calc-cursor, [data-at="true"]')
    const box = target?.closest<HTMLElement>('[data-scroll]')
    if (!target || !box) return
    const t = target.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    // Rectangles are in screen pixels; scrolling is in the box's own, which may be zoomed.
    const zoom = b.width / box.offsetWidth || 1
    const pad = 8 * zoom
    if (t.right > b.right - pad) box.scrollLeft += (t.right - b.right + pad) / zoom
    else if (t.left < b.left + pad) box.scrollLeft -= (b.left + pad - t.left) / zoom
    // A table's column names stay at the top, over whatever scrolls under them.
    const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0
    if (t.bottom > b.bottom) box.scrollTop += (t.bottom - b.bottom) / zoom
    else if (t.top < b.top + head) box.scrollTop -= (b.top + head - t.top) / zoom
  })

  // A list or table shows whole rows, with a mark when there are more above or below.
  useLayoutEffect(() => {
    const rows = [...(ref.current?.querySelectorAll<HTMLElement>('[data-scroll] > .calc-title, [data-scroll] li, [data-scroll] tbody tr') ?? [])]
    const box = rows[0]?.closest<HTMLElement>('[data-scroll]')
    let above = false
    let below = false
    if (box) {
      for (const row of rows) row.style.visibility = ''
      const zoom = box.getBoundingClientRect().width / box.offsetWidth || 1
      const head = box.querySelector('thead')?.getBoundingClientRect().height ?? 0
      const edge = (): number => box.getBoundingClientRect().top + head
      if (box.scrollTop > 0) {
        const next = rows.map((row) => row.getBoundingClientRect().top - edge()).find((gap) => gap >= -0.5)
        if (next !== undefined) box.scrollTop += next / zoom
      }
      const bottom = box.getBoundingClientRect().bottom
      for (const row of rows) {
        const r = row.getBoundingClientRect()
        const cutAbove = r.top < edge() - 1
        const cutBelow = r.bottom > bottom + 1
        if (cutAbove || cutBelow) row.style.visibility = 'hidden'
        above ||= cutAbove
        below ||= cutBelow
      }
    }
    const mark = ref.current?.querySelector<HTMLElement>('.calc-more')
    if (mark) mark.textContent = `${above ? '▲' : ''}${below ? '▼' : ''}`
  })

  return (
    <div className="calc-screen" data-kind={screen.kind} data-testid="calc-screen" ref={ref}>
      {screen.kind === 'off' ? null : (
        <>
          <div className="calc-indicators">
            <span className="calc-more" aria-hidden="true" />
            {screen.indicators.map((i) => (
              <span key={i} className={i === 'S' ? 'is-shift' : i === 'A' ? 'is-alpha' : undefined}>
                {i}
              </span>
            ))}
          </div>
          <Body screen={screen} />
          {screen.soft ? (
            <div className="calc-soft">
              {screen.soft.map((label, i) => (
                <span key={i} className={label ? undefined : 'is-empty'}>
                  {label}
                </span>
              ))}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

function Body({ screen }: { screen: Exclude<Screen, { kind: 'off' }> }) {
  switch (screen.kind) {
    case 'calc':
      return (
        <div className="calc-body">
          <div className="calc-input" data-scroll>
            <Tex tex={`\\displaystyle ${screen.inputTex}`} />
          </div>
          {screen.error !== null ? (
            <div className="calc-error">{screen.error}</div>
          ) : (
            <div className="calc-result">{screen.resultTex !== null ? <Tex tex={`\\displaystyle ${screen.resultTex}`} /> : null}</div>
          )}
        </div>
      )
    case 'menu':
      return (
        <div className="calc-body" data-scroll data-menu={screen.title ?? undefined}>
          {screen.title ? <div className="calc-title">{screen.title}</div> : null}
          <ul className="calc-menu" style={{ gridTemplateColumns: `repeat(${screen.columns}, minmax(0, 1fr))` }}>
            {screen.items.map((item) => (
              <li key={item.key} data-at={item.on ? 'true' : undefined} className={item.on ? 'is-on' : undefined}>
                <span className="calc-menu-key">{item.key}</span>
                {item.label}
              </li>
            ))}
          </ul>
        </div>
      )
    case 'grid':
      return (
        <div className="calc-body">
          {screen.title ? <div className="calc-title">{screen.title}</div> : null}
          <div className="calc-table" data-scroll>
            <table>
              <thead>
                <tr>
                  <th />
                  {screen.columns.map((c, i) => (
                    <th key={i}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {screen.rows.map((row, r) => (
                  <tr key={r}>
                    <th>{row.head}</th>
                    {row.cells.map((cell, c) => {
                      const at = screen.at?.row === r && screen.at.col === c
                      return (
                        <td key={c} data-at={at ? 'true' : undefined} className={at ? 'is-on' : undefined}>
                          {cell}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {screen.entryTex !== null ? (
            <div className="calc-entry">
              <Tex tex={screen.entryTex} />
            </div>
          ) : null}
        </div>
      )
    case 'results':
      return (
        <div className="calc-body">
          {screen.title ? <div className="calc-title">{screen.title}</div> : null}
          <ul className="calc-results" data-scroll>
            {screen.lines.map((line, i) => (
              <li key={i} data-at={i === screen.at ? 'true' : undefined} className={i === screen.at ? 'is-on' : undefined}>
                <Tex tex={`${line.nameTex}=`} />
                <Tex tex={`\\displaystyle ${line.valueTex}`} />
              </li>
            ))}
          </ul>
        </div>
      )
    case 'graph':
      return (
        <div className="calc-body calc-plot">
          <GraphView plot={screen.plot} soft={screen.soft} />
          {screen.message ? <div className="calc-message">{screen.message}</div> : null}
        </div>
      )
  }
}
