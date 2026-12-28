import { memo } from 'react'
import type { KeyDef } from '../../../../shared/calc/types'
import { padDirection } from './geometry'
import { calcTex } from './tex'

function Label({ text, tex, className }: { text: string; tex?: boolean; className: string }) {
  return tex ? <span className={className} dangerouslySetInnerHTML={{ __html: calcTex(text) }} /> : <span className={className}>{text}</span>
}

export const Keypad = memo(function Keypad({
  layout,
  cols,
  width,
  rowHeight,
  rows,
  lit,
  onPress
}: {
  layout: KeyDef[]
  cols: number
  rows: number
  width: number
  rowHeight: number
  /** The key a computer key has just pressed. */
  lit: string | null
  onPress: (id: string) => void
}) {
  const unit = width / cols
  const pads = layout.filter((k) => k.look === 'pad')
  return (
    <div className="calc-keys" style={{ width, height: rows * rowHeight }}>
      {pads.length ? <Pad pads={pads} unit={unit} rowHeight={rowHeight} lit={lit} onPress={onPress} /> : null}
      {layout
        .filter((k) => k.look !== 'pad')
        .map((k) => (
          <div
            key={k.id}
            className={`calc-cell calc-cell-${k.look}`}
            style={{ left: k.col * unit, top: k.row * rowHeight, width: (k.w ?? 1) * unit, height: (k.h ?? 1) * rowHeight }}
          >
            {k.shift || k.alpha ? (
              <span className="calc-legends" aria-hidden="true">
                {k.shift ? <Label className="calc-legend-shift" text={k.shift} tex={k.shiftTex} /> : null}
                {k.alpha ? <span className="calc-legend-alpha">{k.alpha}</span> : null}
              </span>
            ) : null}
            <button
              type="button"
              className={`calc-key calc-key-${k.look}${lit === k.id ? ' is-down' : ''}`}
              aria-label={k.name}
              data-key={k.id}
              onClick={() => onPress(k.id)}
            >
              <Label className="calc-label" text={k.label} tex={k.tex} />
            </button>
          </div>
        ))}
    </div>
  )
})

/** The round D-pad, sized to the space the pad keys take up on the grid. */
function Pad({ pads, unit, rowHeight, lit, onPress }: { pads: KeyDef[]; unit: number; rowHeight: number; lit: string | null; onPress: (id: string) => void }) {
  const left = Math.min(...pads.map((k) => k.col)) * unit
  const right = Math.max(...pads.map((k) => k.col + (k.w ?? 1))) * unit
  const top = Math.min(...pads.map((k) => k.row)) * rowHeight
  const bottom = Math.max(...pads.map((k) => k.row + (k.h ?? 1))) * rowHeight
  const size = Math.min(right - left, bottom - top) - 2
  return (
    <div className="calc-pad" style={{ left: (left + right - size) / 2, top: (top + bottom - size) / 2, width: size, height: size }}>
      {pads.map((k) => (
        <button
          key={k.id}
          type="button"
          className={`calc-arrow calc-arrow-${padDirection(k, pads)}${lit === k.id ? ' is-down' : ''}`}
          aria-label={k.name}
          data-key={k.id}
          onClick={() => onPress(k.id)}
        >
          <svg viewBox="0 0 10 10" aria-hidden="true">
            <path d="M5 2.5 8.5 7h-7z" />
          </svg>
        </button>
      ))}
    </div>
  )
}
