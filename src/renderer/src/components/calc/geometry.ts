import type { KeyDef } from '../../../../shared/calc/types'

export interface Point {
  x: number
  y: number
}
export interface Size {
  width: number
  height: number
}
/** The part of the window the calculator may occupy: below the quiz bar. */
export interface Bounds extends Size {
  left: number
  top: number
}

const MARGIN = 12

const within = (v: number, min: number, max: number): number => Math.max(min, Math.min(v, max))

/** Wholly on screen; when it can't fit, its top-left corner stays reachable. */
export function clampPosition(p: Point, size: Size, b: Bounds): Point {
  return { x: within(p.x, b.left, b.width - size.width), y: within(p.y, b.top, b.height - size.height) }
}

export function dockPosition(size: Size, b: Bounds): Point {
  return clampPosition({ x: b.width - size.width - MARGIN, y: b.height - size.height - MARGIN }, size, b)
}

/** The widest a question gets, and the narrowest it can be squeezed to. */
const COLUMN = 860
const NARROWEST = 560

/** How far the quiz should move over for a calculator taking `need` pixels on the right. */
export function roomFor(need: number, width: number): number {
  return need > (width - COLUMN) / 2 && width - need >= NARROWEST ? need : 0
}

/** The chosen size, made smaller if that is what it takes to fit the height. */
export function fitScale(preset: number, natural: Size, room: Size): number {
  return Math.min(preset, (room.height - MARGIN * 2) / natural.height, (room.width - MARGIN * 2) / natural.width)
}

export function keyFor(layout: KeyDef[], key: string): string | null {
  return layout.find((k) => k.keys?.includes(key))?.id ?? null
}

export type Direction = 'up' | 'down' | 'left' | 'right'

/** Which way a D-pad key points, from where it sits among the others. */
export function padDirection(key: KeyDef, pads: KeyDef[]): Direction {
  const cx = (k: KeyDef): number => k.col + (k.w ?? 1) / 2
  const cy = (k: KeyDef): number => k.row + (k.h ?? 1) / 2
  const mid = (values: number[]): number => (Math.min(...values) + Math.max(...values)) / 2
  const dx = cx(key) - mid(pads.map(cx))
  const dy = cy(key) - mid(pads.map(cy))
  if (Math.abs(dx) > Math.abs(dy)) return dx < 0 ? 'left' : 'right'
  return dy < 0 ? 'up' : 'down'
}
