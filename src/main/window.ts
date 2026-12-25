import { isAllowedSyncRequest } from './sync/service'
import { app, BrowserWindow, nativeTheme, net, protocol, screen, session, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { hardenUpdaterSession, isAllowedUpdateRequest } from './updates'
import { REPO_URL } from '../shared/api'
import { isAllowedAiRequest } from './ai/openrouter'

export const APP_SCHEME = 'app'
export const APP_ORIGIN = `${APP_SCHEME}://tally`

export { CSP } from './window-csp'
import { CSP } from './window-csp'

const devServer = (): string | undefined => (!app.isPackaged ? process.env.ELECTRON_RENDERER_URL : undefined)

/** URLs whose frames are allowed to talk to the main process. */
export function isTrustedUrl(url: string): boolean {
  if (url.startsWith(`${APP_ORIGIN}/`)) return true
  const dev = devServer()
  return !!dev && url.startsWith(dev)
}

/** A quiz image from the web: an <img> load over http(s), and nothing else. */
export function isAllowedImageRequest(details: { url: string; resourceType?: string; method?: string }): boolean {
  return details.resourceType === 'image' && (details.method ?? 'GET') === 'GET' && /^https?:\/\//i.test(details.url)
}

/** Every network request the app refused, for diagnostics and tests. */
export const blockedRequests: string[] = []

export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }
  ])
}

export function serveRenderer(): void {
  const root = path.join(__dirname, '../renderer')
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url)
    if (url.host !== 'tally') return new Response('Not found', { status: 404 })
    const rel = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)
    const file = path.normalize(path.join(root, rel))
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {
      return new Response('Not found', { status: 404 })
    }
    const res = await net.fetch(pathToFileURL(file).toString())
    const headers = new Headers(res.headers)
    headers.set('Content-Security-Policy', CSP)
    headers.set('X-Content-Type-Options', 'nosniff')
    return new Response(res.body, { status: res.status, headers })
  })
}

/** Deny permissions, block navigation, new windows and every outbound request. */
export function hardenSession(): void {
  const ses = session.defaultSession
  ses.setPermissionRequestHandler((_wc, _perm, cb) => cb(false))
  ses.setPermissionCheckHandler(() => false)
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, cb) => {
    const dev = devServer()
    if (dev) {
      const origin = new URL(dev).host
      if (new URL(details.url).host === origin) return cb({})
    }
    if (isAllowedUpdateRequest(details.url) || isAllowedAiRequest(details.url) || isAllowedSyncRequest(details.url)) return cb({})
    // A quiz may show an image from a web address. Only image loads, never pages or scripts.
    if (isAllowedImageRequest(details)) return cb({})
    blockedRequests.push(details.url)
    console.warn('[net] blocked', details.url)
    cb({ cancel: true })
  })
  // electron-updater uses its own session; it may only reach this project's releases during an update.
  hardenUpdaterSession((url) => {
    blockedRequests.push(url)
    console.warn('[net] blocked', url)
  })

  app.on('web-contents-created', (_e, contents) => {
    contents.on('will-navigate', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault()
    })
    contents.on('will-redirect', (event, url) => {
      if (!isTrustedUrl(url)) event.preventDefault()
    })
    contents.on('will-attach-webview', (event) => event.preventDefault())
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
  })
}

// ---------------------------------------------------------------------------
// Window state

interface WindowState {
  x?: number
  y?: number
  width: number
  height: number
  maximized: boolean
}

const stateFile = (name: string): string => path.join(app.getPath('userData'), name)
const MAIN_STATE = 'window-state.json'
const VIEWER_STATE = 'viewer-window.json'
export const MIN_WIDTH = 900
export const MIN_HEIGHT = 620

function loadState(name: string, fallback: WindowState, min: { width: number; height: number }): WindowState {
  try {
    const s = JSON.parse(fs.readFileSync(stateFile(name), 'utf8')) as Partial<WindowState>
    const width = Math.max(min.width, Number(s.width) || fallback.width)
    const height = Math.max(min.height, Number(s.height) || fallback.height)
    const state: WindowState = { width, height, maximized: !!s.maximized }
    if (typeof s.x === 'number' && typeof s.y === 'number') {
      // Only restore a position that is still on a connected display.
      const area = screen.getDisplayMatching({ x: s.x, y: s.y, width, height }).workArea
      const visible =
        s.x + 100 > area.x && s.x < area.x + area.width - 100 && s.y >= area.y - 10 && s.y < area.y + area.height - 60
      if (visible) {
        state.x = s.x
        state.y = s.y
      }
    }
    return state
  } catch {
    return fallback
  }
}

function saveState(win: BrowserWindow, name: string): void {
  try {
    const b = win.getNormalBounds()
    const s: WindowState = { x: b.x, y: b.y, width: b.width, height: b.height, maximized: win.isMaximized() }
    fs.mkdirSync(path.dirname(stateFile(name)), { recursive: true })
    fs.writeFileSync(stateFile(name), JSON.stringify(s))
  } catch {
    /* non-essential */
  }
}

// ---------------------------------------------------------------------------
// Title bar

export const TITLE_BAR_HEIGHT = 48
const COLOURS = {
  light: { bg: '#EEF1F3', ink: '#14171F' },
  dark: { bg: '#101318', ink: '#E8EBF0' }
}

export function applyTitleBarTheme(win: BrowserWindow, dark: boolean): void {
  const c = dark ? COLOURS.dark : COLOURS.light
  win.setBackgroundColor(c.bg)
  if (process.platform !== 'darwin') {
    try {
      win.setTitleBarOverlay({ color: c.bg, symbolColor: c.ink, height: TITLE_BAR_HEIGHT })
    } catch {
      /* not supported on this platform */
    }
  }
}

/** What every window that shows the app may do: nothing beyond the preload bridge. */
const webPreferences = (): Electron.WebPreferences => ({
  preload: path.join(__dirname, '../preload/index.js'),
  contextIsolation: true,
  sandbox: true,
  nodeIntegration: false,
  nodeIntegrationInWorker: false,
  webSecurity: true,
  allowRunningInsecureContent: false,
  spellcheck: false,
  devTools: !app.isPackaged || process.env.TALLY_DEVTOOLS === '1'
})

const appUrl = (): string => devServer() ?? `${APP_ORIGIN}/index.html`

/** Hidden windows laying out a PDF. They are never "the app's window". */
const printWindows = new Set<BrowserWindow>()

/** A hidden window showing one screen of the app, to print to PDF. The caller destroys it. */
export function createPrintWindow(hash: string): BrowserWindow {
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    skipTaskbar: true,
    focusable: false,
    backgroundColor: '#ffffff',
    webPreferences: { ...webPreferences(), backgroundThrottling: false }
  })
  printWindows.add(win)
  win.on('closed', () => printWindows.delete(win))
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  void win.loadURL(`${appUrl()}${hash}`).catch(() => undefined)
  return win
}

/** Stop any PDF in progress, so a hidden window never keeps the app running. */
export function closePrintWindows(): void {
  for (const w of printWindows) if (!w.isDestroyed()) w.destroy()
}

let mainWindow: BrowserWindow | null = null
/** The document viewer in a window of its own, to read beside the questions. There is one at most. */
let viewerWindow: BrowserWindow | null = null
const VIEWER_MIN = { width: 460, height: 420 }

const reveal = (win: BrowserWindow): void => {
  if (process.env.TALLY_HIDDEN === '1') return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

/** Show a document (a `#/view/...` address) in the viewer's window, opening it if needed. */
export function openViewerWindow(hash: string): void {
  const url = `${appUrl()}?window=viewer${hash}`
  if (viewerWindow) {
    if (viewerWindow.webContents.getURL() !== url) void viewerWindow.loadURL(url).catch(() => undefined)
    reveal(viewerWindow)
    return
  }
  const state = loadState(VIEWER_STATE, { width: 820, height: 900, maximized: false }, VIEWER_MIN)
  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: VIEWER_MIN.width,
    minHeight: VIEWER_MIN.height,
    show: false,
    title: 'Tally',
    autoHideMenuBar: true,
    backgroundColor: (nativeTheme.shouldUseDarkColors ? COLOURS.dark : COLOURS.light).bg,
    ...(process.platform === 'linux' ? { icon: path.join(__dirname, '../../resources/icon.png') } : {}),
    webPreferences: webPreferences()
  })
  viewerWindow = win
  if (state.maximized) win.maximize()
  win.once('ready-to-show', () => reveal(win))
  win.on('close', () => saveState(win, VIEWER_STATE))
  win.on('closed', () => {
    viewerWindow = null
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  void win.loadURL(url).catch(() => undefined)
}

/** It belongs to the main window and to the data folder that is open, so it closes with either. */
export function closeViewerWindow(): void {
  if (viewerWindow && !viewerWindow.isDestroyed()) viewerWindow.close()
}

/** Follow a link from the viewer's window in the main one. */
export function showInMain(hash: string): void {
  if (!mainWindow) return
  void mainWindow.webContents.executeJavaScript(`location.hash = ${JSON.stringify(hash)}`).catch(() => undefined)
  reveal(mainWindow)
}

export function createMainWindow(): BrowserWindow {
  const state = loadState(MAIN_STATE, { width: 1280, height: 820, maximized: false }, { width: MIN_WIDTH, height: MIN_HEIGHT })
  const dark = nativeTheme.shouldUseDarkColors
  const c = dark ? COLOURS.dark : COLOURS.light
  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    x: state.x,
    y: state.y,
    width: state.width,
    height: state.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    title: 'Tally',
    backgroundColor: c.bg,
    titleBarStyle: 'hidden',
    ...(isMac
      ? { trafficLightPosition: { x: 20, y: 20 } }
      : { titleBarOverlay: { color: c.bg, symbolColor: c.ink, height: TITLE_BAR_HEIGHT } }),
    ...(process.platform === 'linux' ? { icon: path.join(__dirname, '../../resources/icon.png') } : {}),
    webPreferences: webPreferences()
  })
  if (state.maximized) win.maximize()

  win.once('ready-to-show', () => {
    if (process.env.TALLY_HIDDEN !== '1') win.show()
  })
  win.on('close', () => saveState(win, MAIN_STATE))
  mainWindow = win
  win.on('closed', () => {
    mainWindow = null
    closeViewerWindow()
  })

  // External links: only http(s) and only through an explicit user click in the
  // renderer, which calls app:openReleases. Anything else that tries to open is denied.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url === REPO_URL || url.startsWith(`${REPO_URL}/`)) void shell.openExternal(url)
    return { action: 'deny' }
  })

  void win.loadURL(appUrl())
  return win
}
