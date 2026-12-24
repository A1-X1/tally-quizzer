import { app, type BrowserWindow } from 'electron'
import type { PackPart } from '../../shared/types'
import { requireDb } from '../context'
import { createPrintWindow } from '../window'
import * as packs from './packs'
import { UserError } from './rows'

export interface PackPdf {
  title: string
  moduleId: number
  moduleName: string
  filename: string
  pdf: Uint8Array
}

/** How long the page may take to lay itself out before it is given up on. */
const READY_MS = 30_000
/** PDFs kept in memory. A pack never changes, so its PDF doesn't either. */
const KEEP = 8

const made = new Map<string, Uint8Array>()
const making = new Map<string, Promise<Uint8Array>>()

/** Wait until the page says its fonts, maths and graphs are in place. */
async function whenReady(win: BrowserWindow): Promise<void> {
  const until = Date.now() + READY_MS
  while (Date.now() < until) {
    if (win.isDestroyed()) throw new Error('The window closed.')
    // Fails while the page is still loading; then it isn't ready either.
    const state = (await win.webContents.executeJavaScript(`document.documentElement.dataset.print ?? ''`).catch(() => '')) as string
    if (state === 'ready') return
    if (state === 'failed') throw new Error('The page could not show the pack.')
    await new Promise((r) => setTimeout(r, 60))
  }
  throw new Error('The page took too long.')
}

async function render(id: number, part: PackPart): Promise<Uint8Array> {
  const win = createPrintWindow(`#/print/${id}/${part}`)
  try {
    await whenReady(win)
    const bytes = await win.webContents.printToPDF({
      printBackground: true,
      preferCSSPageSize: true,
      generateTaggedPDF: true,
      generateDocumentOutline: true
    })
    return new Uint8Array(bytes)
  } catch (e) {
    console.error('[packs] PDF failed:', e)
    throw new UserError('Tally could not lay out this study pack. Try opening it again.', 'PDF_FAILED')
  } finally {
    if (!win.isDestroyed()) win.destroy()
  }
}

const fileName = (title: string, part: PackPart): string =>
  `${title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '').slice(0, 100) || 'Study pack'} (${part}).pdf`

/** A study pack's report or slides as a PDF, made on first use. */
export async function packPdf(id: number, part: PackPart): Promise<PackPdf> {
  const { db } = requireDb()
  const pack = packs.get(db, id)
  // By the pack's own id: row ids are reused after a delete, and differ between data folders.
  const key = `${packs.packUid(db, id)}/${part}/${app.getVersion()}`
  let pdf = made.get(key)
  if (!pdf) {
    let job = making.get(key)
    if (!job) {
      job = render(id, part).finally(() => making.delete(key))
      making.set(key, job)
    }
    pdf = await job
  }
  // Most recently used last, so the oldest goes first.
  made.delete(key)
  made.set(key, pdf)
  for (const k of made.keys()) {
    if (made.size <= KEEP) break
    made.delete(k)
  }
  return { title: pack.title, moduleId: pack.moduleId, moduleName: pack.moduleName, filename: fileName(pack.title, part), pdf }
}
