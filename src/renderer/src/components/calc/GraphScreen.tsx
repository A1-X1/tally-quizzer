// The graphing model's screen: the function list, or a plot drawn as a colour LCD. It fills its box.
// Lines are SVG stretched to the box; words and dots are placed in per cent so they stay round.

import { PLOT_H, PLOT_W } from '../../../../shared/calc/graphing'
import type { GraphData } from '../../../../shared/calc/graphic/state'
import type { GraphProps } from './GraphSlot'
import { calcTex } from './tex'

/** Readable on a white screen; -1 (sketches, found points) is black. */
const COLOURS = ['#1a50d8', '#d0213b', '#0b7a37', '#a9209a', '#b25400', '#06788a', '#10141d']
const colour = (i: number): string => COLOURS[i] ?? '#10141d'

const left = (x: number): string => `${(x / PLOT_W) * 100}%`
const top = (y: number): string => `${(y / PLOT_H) * 100}%`

const pairs = (flat: number[]): string => {
  let out = ''
  for (let i = 0; i < flat.length; i += 2) out += `${flat[i]},${flat[i + 1]} `
  return out
}

function Tex({ tex }: { tex: string }) {
  return <span dangerouslySetInnerHTML={{ __html: calcTex(tex) }} />
}

function List({ data }: { data: Extract<GraphData, { view: 'list' }> }) {
  return (
    <div className="calc-graph calc-funcs" role="group" aria-label={data.aria}>
      <div className="calc-title">{data.title}</div>
      <ul data-scroll>
        {data.rows.map((row) => (
          <li key={row.name} className={row.current ? 'is-current' : undefined} data-at={row.current ? 'true' : undefined}>
            <span className="calc-func-swatch" style={{ background: colour(row.colour) }} />
            {/* A selected function has its equals sign boxed, as on the handheld. */}
            <span className={row.on ? 'calc-func-name is-selected' : 'calc-func-name'}>{row.name}</span>
            <span className="calc-func-tex">{row.tex ? <Tex tex={row.tex} /> : null}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function Plot({ data }: { data: Extract<GraphData, { view: 'plot' }> }) {
  const { axes, ticks, cursor, box } = data
  // Numbers stay inside the edges, and above the coordinate line when there is one.
  const floor = PLOT_H - (data.readout.length ? 32 : 14)
  return (
    <div className="calc-graph calc-plot-area">
      <svg viewBox={`0 0 ${PLOT_W} ${PLOT_H}`} preserveAspectRatio="none" role="img" aria-label={data.aria}>
        {data.grid ? (
          <path className="calc-grid-lines" d={[...ticks.x.map((x) => `M${x} 0V${PLOT_H}`), ...ticks.y.map((y) => `M0 ${y}H${PLOT_W}`)].join('')} />
        ) : null}
        {data.curves.map((c, i) => c.fill?.map((f, j) => <polygon key={`${i}-${j}`} points={pairs(f)} fill={colour(c.colour)} opacity={0.16} />))}
        {data.shade.map((s, i) => (
          <polygon key={i} className="calc-shade" points={pairs(s)} />
        ))}
        <path
          className="calc-axes"
          d={[
            axes.x === null ? '' : `M0 ${axes.x}H${PLOT_W}`,
            axes.y === null ? '' : `M${axes.y} 0V${PLOT_H}`,
            ...(axes.x === null ? [] : ticks.x.map((x) => `M${x} ${axes.x! - 3}v3`)),
            ...(axes.y === null ? [] : ticks.y.map((y) => `M${axes.y} ${y}h4`))
          ].join('')}
        />
        {data.curves.map((c, i) =>
          c.lines.map((line, j) => (
            <polyline key={`${i}-${j}`} className={c.dashed ? 'calc-curve is-dashed' : 'calc-curve'} stroke={colour(c.colour)} points={pairs(line)} />
          ))
        )}
        {box ? <rect className="calc-zoom-box" x={box[0]} y={box[1]} width={box[2]! - box[0]!} height={box[3]! - box[1]!} /> : null}
      </svg>
      {/* Trace and G-Solve results, read out as they change. */}
      <p className="sr-only" aria-live="polite">
        {data.readout.join(', ')}
      </p>
      <div className="calc-plot-words" aria-hidden="true">
        {data.labels.map((l, i) => (
          <span key={i} className="calc-tick-label" style={{ left: left(Math.min(Math.max(l.x, 10), PLOT_W - 12)), top: top(Math.min(l.y, floor)) }}>
            {l.text}
          </span>
        ))}
        {data.points.map((p, i) => (
          <span key={i} className={p.dot ? 'calc-dot is-data' : 'calc-dot'} style={{ left: left(p.x), top: top(p.y), background: colour(p.colour) }} />
        ))}
        {cursor ? <span className="calc-crosshair" style={{ left: left(cursor.x), top: top(cursor.y) }} /> : null}
        {data.heading ? (
          <span className="calc-heading" style={{ color: colour(data.heading.colour) }}>
            <Tex tex={data.heading.tex} />
          </span>
        ) : null}
        {data.readout.length ? (
          <span className="calc-readout">
            {data.readout.map((r) => (
              <span key={r}>{r}</span>
            ))}
          </span>
        ) : null}
      </div>
    </div>
  )
}

export function GraphScreen({ plot }: GraphProps) {
  const data = plot as GraphData | null
  if (!data) return null
  return data.view === 'list' ? <List data={data} /> : <Plot data={data} />
}
