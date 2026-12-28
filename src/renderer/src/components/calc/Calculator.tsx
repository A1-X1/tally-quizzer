import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CALC_MODELS, type CalcModel, type Screen } from '../../../../shared/calc/types'
import { Display } from './Display'
import { clampPosition, dockPosition, fitScale, keyFor, roomFor, type Bounds, type Point } from './geometry'
import { Keypad } from './Keypad'
import { machineFor } from './machines'
import { texToSpeech } from './speech'

type SizeName = 'small' | 'normal' | 'large'
const SIZES: [SizeName, string, number][] = [
  ['small', 'S', 0.82],
  ['normal', 'M', 1],
  ['large', 'L', 1.18]
]

/** Unscaled measurements, in pixels. The case is exactly as big as these add up to. */
const METRICS: Record<CalcModel, { grid: number; row: number; screen: number }> = {
  gcse: { grid: 300, row: 42, screen: 128 },
  alevel: { grid: 300, row: 42, screen: 134 },
  graphic: { grid: 312, row: 40, screen: 204 }
}
const PAD = 14
const HEAD = 36
const GAP = 10

// Where it was left, for as long as Tally is open. Null: tucked at the bottom right.
const left: { pos: Point | null; size: SizeName; hidden: boolean } = { pos: null, size: 'normal', hidden: false }

function quizBarHeight(): number {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--take-bar')) || 64
}

const readBounds = (): Bounds => ({ left: 0, top: quizBarHeight(), width: window.innerWidth, height: window.innerHeight })

const isTextBox = (el: Element | null): boolean => el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && !['checkbox', 'radio', 'button'].includes(el.type))

function spoken(screen: Screen): string {
  if (screen.kind === 'calc') return screen.error ?? (screen.resultTex !== null ? texToSpeech(screen.resultTex) : '')
  if (screen.kind === 'results') return screen.lines.map((l) => texToSpeech(`${l.nameTex}=${l.valueTex}`)).join(', ')
  if (screen.kind === 'menu') return [screen.title, ...screen.items.map((i) => `${i.key}: ${i.label}`)].filter(Boolean).join(', ')
  if (screen.kind === 'graph') return screen.message ?? ''
  return ''
}

export function Calculator({
  model,
  paused,
  onRoom
}: {
  model: CalcModel
  /** Put away, with its working kept, while the quiz is paused. */
  paused: boolean
  /** How far the quiz should move over while the calculator is docked, or 0. */
  onRoom?: (width: number) => void
}) {
  const machine = machineFor(model)
  const [state, setState] = useState(() => machine.init())
  const [pos, setPos] = useState(left.pos)
  const [size, setSize] = useState(left.size)
  const [hidden, setHidden] = useState(left.hidden)
  const [bounds, setBounds] = useState(readBounds)
  const [lit, setLit] = useState<string | null>(null)
  const panel = useRef<HTMLDivElement>(null)
  const tab = useRef<HTMLButtonElement>(null)
  const cameFrom = useRef<HTMLElement | null>(null)
  const grab = useRef<Point | null>(null)

  useEffect(() => {
    Object.assign(left, { pos, size, hidden })
  }, [pos, size, hidden])
  useEffect(() => {
    const resize = (): void => setBounds(readBounds())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  useEffect(() => {
    if (lit === null) return
    const t = setTimeout(() => setLit(null), 120)
    return () => clearTimeout(t)
  }, [lit])

  const m = METRICS[model]
  const natural = useMemo(
    () => ({ width: m.grid + PAD * 2, height: HEAD + m.screen + GAP + machine.grid.rows * m.row + PAD }),
    [m, machine]
  )
  const scale = fitScale(SIZES.find(([name]) => name === size)![2], natural, { width: bounds.width, height: bounds.height - bounds.top })
  const box = { width: natural.width * scale, height: natural.height * scale }
  const at = pos ? clampPosition(pos, box, bounds) : dockPosition(box, bounds)
  const room = !paused && !hidden && !pos ? roomFor(Math.ceil(bounds.width - at.x), bounds.width) : 0
  useLayoutEffect(() => {
    onRoom?.(room)
  }, [room, onRoom])

  const press = useCallback((id: string) => setState((s: unknown) => machine.press(s, id)), [machine])
  // The quiz redraws every second for its clock; the display only needs to when a key is pressed.
  const screen = useMemo(() => machine.screen(state), [machine, state])

  const takeFocus = (): void => panel.current?.focus({ preventScroll: true })
  /**
   * Focus follows the calculator away and back, but never leaves an answer box. Hidden with the
   * mouse, it goes to the quiz instead, so that Enter is the next question and not the calculator.
   */
  const show = (next: boolean, byMouse: boolean): void => {
    const follow = !isTextBox(document.activeElement)
    setHidden(!next)
    if (!follow) return
    requestAnimationFrame(() => {
      if (next) takeFocus()
      else if (byMouse) (document.activeElement as HTMLElement | null)?.blur()
      else tab.current?.focus({ preventScroll: true })
    })
  }

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === 'Tab') return
    e.stopPropagation()
    if (e.key === 'Escape') {
      e.preventDefault()
      const back = cameFrom.current
      if (back?.isConnected) back.focus()
      else (document.activeElement as HTMLElement | null)?.blur()
      return
    }
    const target = e.target as HTMLElement
    // A button reached with Tab is pressed by Enter and Space, as any button is.
    if (target.tagName === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return
    const id = keyFor(machine.layout, e.key)
    if (id !== null) {
      e.preventDefault()
      press(id)
      setLit(id)
    } else if (e.key === ' ' || e.key.startsWith('Arrow')) e.preventDefault()
  }

  const moveBy = (e: React.KeyboardEvent): void => {
    const step = e.shiftKey ? 48 : 12
    const by: Record<string, Point> = { ArrowLeft: { x: -step, y: 0 }, ArrowRight: { x: step, y: 0 }, ArrowUp: { x: 0, y: -step }, ArrowDown: { x: 0, y: step } }
    const d = by[e.key]
    if (!d) return
    e.preventDefault()
    e.stopPropagation()
    setPos(clampPosition({ x: at.x + d.x, y: at.y + d.y }, box, bounds))
  }

  const info = CALC_MODELS.find((c) => c.id === model)!
  return (
    <div className="calc-layer" hidden={paused}>
      <div
        className={hidden ? 'calc is-away' : 'calc'}
        role="group"
        aria-label="Calculator"
        data-calculator
        data-testid="calculator"
        tabIndex={-1}
        ref={panel}
        style={{ left: at.x, top: at.y, '--calc-away': `${bounds.width - at.x + 40}px` } as React.CSSProperties}
        onKeyDown={onKeyDown}
        onFocus={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) cameFrom.current = e.relatedTarget as HTMLElement | null
        }}
        onMouseDown={(e) => {
          // Pressing keys leaves the cursor in an answer box; anything else gives the calculator the keyboard.
          e.preventDefault()
          const target = e.target as Element
          if (isTextBox(document.activeElement) && target.closest('.calc-keys, .calc-head')) return
          if (!panel.current?.contains(document.activeElement)) takeFocus()
        }}
      >
        <div className={`calc-case calc-case-${model}`} style={{ width: natural.width, height: natural.height, zoom: scale }}>
          <div
            className="calc-head"
            data-testid="calc-head"
            onPointerDown={(e) => {
              const button = (e.target as Element).closest('button')
              if (e.button !== 0 || (button && !button.classList.contains('calc-handle'))) return
              grab.current = { x: e.clientX - at.x, y: e.clientY - at.y }
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (grab.current) setPos(clampPosition({ x: e.clientX - grab.current.x, y: e.clientY - grab.current.y }, box, bounds))
            }}
            onLostPointerCapture={() => {
              grab.current = null
            }}
          >
            <button type="button" className="calc-handle" aria-label="Move calculator with the arrow keys" title="Drag to move" onKeyDown={moveBy}>
              <span className="calc-grip" aria-hidden="true" />
              <span className="calc-model">{info.label}</span>
            </button>
            <div className="calc-sizes" role="group" aria-label="Calculator size">
              {SIZES.map(([name, letter]) => (
                <button key={name} type="button" aria-label={`${name[0].toUpperCase()}${name.slice(1)} size`} aria-pressed={size === name} onClick={() => setSize(name)}>
                  {letter}
                </button>
              ))}
            </div>
            <button type="button" className="calc-hide" onClick={(e) => show(false, e.detail > 0)}>
              Hide
            </button>
          </div>
          <div className="calc-bezel" style={{ height: m.screen }}>
            <Display screen={screen} />
          </div>
          <div className={screen.kind !== 'off' && screen.indicators.includes('S') ? 'calc-pads is-shifted' : screen.kind !== 'off' && screen.indicators.includes('A') ? 'calc-pads is-alphaed' : 'calc-pads'} style={{ marginTop: GAP }}>
            <Keypad layout={machine.layout} cols={machine.grid.cols} rows={machine.grid.rows} width={m.grid} rowHeight={m.row} lit={lit} onPress={press} />
          </div>
        </div>
      </div>
      {hidden ? (
        <button
          type="button"
          className="calc-tab"
          ref={tab}
          style={{ top: Math.min(at.y + 48, bounds.height - 148) }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => show(true, e.detail > 0)}
          data-testid="calc-tab"
        >
          Calculator
        </button>
      ) : null}
      <p className="sr-only" aria-live="polite" data-testid="calc-spoken">
        {spoken(screen)}
      </p>
    </div>
  )
}
