import { app, BrowserWindow, dialog, type IpcMainInvokeEvent } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { requireDb } from '../context'
import { packPdf, topicPdf, type PackPdf } from '../services/packPdf'
import { UserError } from '../services/rows'
import { questionSource } from '../services/sources'
import { materialOriginal, openMaterial } from '../services/viewer'
import { openViewerWindow, showInMain } from '../window'
import { handle } from './handle'

const id = z.number().int().positive()
const target = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('material'), id }).strict(),
  z.object({ kind: z.literal('pack'), id, part: z.enum(['report', 'slides']) }).strict(),
  z.object({ kind: z.literal('topic'), id }).strict()
])

/** The PDF of something Tally lays out itself. */
const laidOut = (req: Exclude<z.infer<typeof target>, { kind: 'material' }>): Promise<PackPdf> => (req.kind === 'pack' ? packPdf(req.id, req.part) : topicPdf(req.id))

async function pickSavePath(e: IpcMainInvokeEvent, filename: string): Promise<string | null> {
  const ext = path.extname(filename).slice(1)
  const opts: Electron.SaveDialogOptions = {
    title: 'Save a copy',
    defaultPath: path.join(app.getPath('downloads'), filename),
    filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : []
  }
  const w = BrowserWindow.fromWebContents(e.sender)
  const res = w ? await dialog.showSaveDialog(w, opts) : await dialog.showSaveDialog(opts)
  return res.canceled || !res.filePath ? null : res.filePath
}

async function save(write: () => Promise<void>): Promise<void> {
  try {
    await write()
  } catch {
    throw new UserError('Tally could not save the copy there. Choose another folder, or close the file if it is open.')
  }
}

export function registerViewerIpc(): void {
  // Addresses inside the app only: a document for the viewer's window, any page for the main one.
  handle('viewer:window', z.object({ hash: z.string().max(20_000).regex(/^#\/view\/(material|pack|topic)\/\d+(\?\S*)?$/) }).strict(), (req) => openViewerWindow(req.hash))
  handle('viewer:showInMain', z.object({ hash: z.string().max(20_000).regex(/^#\/\S*$/) }).strict(), (req) => showInMain(req.hash))

  handle('viewer:open', target, async (req) => {
    const { db, dataDir } = requireDb()
    if (req.kind === 'material') return openMaterial(db, dataDir, req.id)
    const p = await laidOut(req)
    // A Buffer may be a view into a larger pool; send only this document's bytes.
    return { title: p.title, moduleId: p.moduleId, moduleName: p.moduleName, filename: p.filename, pdf: new Uint8Array(p.pdf), pages: [], note: null }
  })

  handle('viewer:save', target, async (req, e) => {
    const { db, dataDir } = requireDb()
    if (req.kind === 'material') {
      const original = materialOriginal(db, dataDir, req.id)
      const to = await pickSavePath(e, original.filename)
      if (!to) return null
      // Saving over the copy Tally keeps would leave nothing to read from.
      if (path.resolve(to) !== path.resolve(original.file)) await save(() => fs.promises.copyFile(original.file, to))
      return { path: to }
    }
    const p = await laidOut(req)
    const to = await pickSavePath(e, p.filename)
    if (!to) return null
    await save(() => fs.promises.writeFile(to, p.pdf))
    return { path: to }
  })

  handle('viewer:source', z.object({ attemptId: id, questionId: id }).strict(), (req) =>
    questionSource(requireDb().db, req.attemptId, req.questionId)
  )
}
