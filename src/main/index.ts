import { app, BrowserWindow, nativeTheme } from 'electron'
import path from 'node:path'
import { cancelClaudeRun } from './claudeRun'
import { afterOpen, closeDb, getTheme, tryOpenConfigured } from './context'
import { registerIpc } from './ipc'
import { sync } from './sync/service'
import { THEME_EVENT } from '../shared/api'
import { blockedRequests, closePrintWindows, createMainWindow, hardenSession, registerSchemes, serveRenderer } from './window'

// Tests (and power users) can isolate Tally's settings directory.
if (process.env.TALLY_USER_DATA) app.setPath('userData', path.resolve(process.env.TALLY_USER_DATA))

// Exposed for the end-to-end tests, which read it through Playwright's main-process evaluate.
;(globalThis as unknown as { __tallyBlockedRequests: string[] }).__tallyBlockedRequests = blockedRequests

let mainWindow: BrowserWindow | null = null

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
  })

  registerSchemes()

  app.whenReady().then(() => {
    app.setAppUserModelId('com.a1x1.tally')
    hardenSession()
    serveRenderer()
    registerIpc()

    // Open the configured data folder (if any) before the window so the theme is known.
    const state = tryOpenConfigured()
    nativeTheme.themeSource = state.kind === 'ready' ? getTheme() : 'system'
    if (state.kind === 'ready') void afterOpen().then(() => sync.start())

    const openMain = (): void => {
      mainWindow = createMainWindow()
      mainWindow.on('closed', () => {
        mainWindow = null
        closePrintWindows()
      })
    }
    openMain()
    nativeTheme.on('updated', () => {
      for (const w of BrowserWindow.getAllWindows()) w.webContents.send(THEME_EVENT, nativeTheme.shouldUseDarkColors)
    })

    // A hidden window laying out a PDF doesn't count as an open window.
    app.on('activate', () => {
      if (!mainWindow) openMain()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // Save to the sync folder before quitting, if there is anything new.
  let savedForQuit = false
  app.on('before-quit', (e) => {
    if (savedForQuit || !sync.configured) return
    e.preventDefault()
    savedForQuit = true
    void sync.beforeQuit().finally(() => app.quit())
  })

  app.on('will-quit', () => {
    // Claude would otherwise carry on by itself, using the student's limit for an answer nobody sees.
    cancelClaudeRun()
    closeDb()
  })
}
