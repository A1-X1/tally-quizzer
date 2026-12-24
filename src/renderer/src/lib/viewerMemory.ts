/** Where the reader was in each document, and how they like the viewer set up. Kept on this computer. */

export interface Place {
  page: number
  /** A PDF.js zoom value: a number, or 'auto', 'page-width' or 'page-fit'. */
  zoom: string
}

const PLACES = 'tally.viewer.places'
const PREFS = 'tally.viewer.prefs'
const MAX_PLACES = 200

function read<T>(key: string): Record<string, T> {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '{}') as unknown
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, T>) : {}
  } catch {
    return {}
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* remembering is a convenience */
  }
}

const ZOOMS = ['auto', 'page-width', 'page-fit']

export function placeIn(doc: string): Place | null {
  const p = read<Place>(PLACES)[doc]
  if (!p || !Number.isInteger(p.page) || p.page < 1) return null
  const zoom = String(p.zoom)
  return { page: p.page, zoom: ZOOMS.includes(zoom) || (Number(zoom) >= 0.1 && Number(zoom) <= 10) ? zoom : 'auto' }
}

export function rememberPlace(doc: string, place: Place): void {
  const { [doc]: _old, ...rest } = read<Place>(PLACES)
  // Newest last, so the ones dropped are those opened longest ago.
  write(PLACES, Object.fromEntries([...Object.entries(rest), [doc, place]].slice(-MAX_PLACES)))
}

export interface ViewerPrefs {
  side: boolean
  darkPages: boolean
  textSize: number
  panelWidth: number
}

const DEFAULTS: ViewerPrefs = { side: true, darkPages: false, textSize: 1, panelWidth: 520 }

export function viewerPrefs(): ViewerPrefs {
  const p = read<unknown>(PREFS)
  const num = (v: unknown, d: number, lo: number, hi: number): number => (typeof v === 'number' && v >= lo && v <= hi ? v : d)
  return {
    side: typeof p.side === 'boolean' ? p.side : DEFAULTS.side,
    darkPages: p.darkPages === true,
    textSize: num(p.textSize, DEFAULTS.textSize, 0.7, 2.5),
    panelWidth: num(p.panelWidth, DEFAULTS.panelWidth, 320, 2000)
  }
}

export function saveViewerPrefs(change: Partial<ViewerPrefs>): void {
  write(PREFS, { ...viewerPrefs(), ...change })
}
