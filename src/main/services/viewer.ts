import fs from 'node:fs'
import path from 'node:path'
import type { DB } from '../db/connection'
import type { ViewerDocument } from '../../shared/types'
import { getMaterial, materialCopyPath } from './materials'
import { getModule } from './modules'
import { UserError } from './rows'

/** One page of a material's text. `page` is null when the file has no pages of its own. */
export interface TextPage {
  label: string
  page: number | null
  text: string
}

/** Longest part shown at once for files without pages (Word, notes). */
const PART_CHARS = 3500

/** Split extracted text at the [Page n] and [Slide n] markers Tally puts in when it reads a file. */
export function splitPages(text: string): TextPage[] {
  const marks = [...text.matchAll(/^\[(Page|Slide) (\d{1,5})\][ \t]*$/gm)]
  // A real file counts up from 1; anything else is just text that happens to look like a marker.
  if (marks.length && marks.every((m, i) => Number(m[2]) === i + 1)) {
    return marks.map((m, i) => ({
      label: `${m[1]} ${m[2]}`,
      page: Number(m[2]),
      text: text.slice(m.index + m[0].length, marks[i + 1]?.index ?? text.length).trim()
    }))
  }
  return splitParts(text)
}

/** Text without pages, in parts that start at a paragraph, so a long file can still be stepped through. */
function splitParts(text: string): TextPage[] {
  const parts: string[] = []
  let rest = text.trim()
  while (rest.length > PART_CHARS * 1.3) {
    const at = Math.max(rest.lastIndexOf('\n\n', PART_CHARS), rest.lastIndexOf('\n#', PART_CHARS))
    const line = rest.lastIndexOf('\n', PART_CHARS)
    const space = rest.lastIndexOf(' ', PART_CHARS)
    const cut = at > PART_CHARS / 3 ? at : line > PART_CHARS / 3 ? line : space > 0 ? space : PART_CHARS
    parts.push(rest.slice(0, cut).trim())
    rest = rest.slice(cut).trim()
  }
  if (rest) parts.push(rest)
  return parts.map((t, i) => ({ label: parts.length === 1 ? 'Text' : `Part ${i + 1}`, page: null, text: t }))
}

/** PDF readers accept a little junk before the header; so does Tally. */
export function looksLikePdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.buffer, bytes.byteOffset, Math.min(bytes.byteLength, 1024)).includes('%PDF-')
}

const NOT_HERE =
  'The original PDF isn’t on this computer, so this is the text Tally read from it. If you added it on another computer, turn on “Include study material files” there, in Settings under Sync, to see its pages here too.'

/** What the viewer shows for a material: its PDF when there is one here, and always its text. */
export async function openMaterial(db: DB, dataDir: string, id: number): Promise<ViewerDocument> {
  const m = getMaterial(db, id)
  const mod = getModule(db, m.module_id)
  const text = db.prepare('SELECT text FROM materials WHERE id = ?').pluck().get(id) as string
  const pages = splitPages(text).map(({ label, text: t }) => ({ label, text: t }))
  let pdf: Uint8Array | null = null
  let note: string | null = null
  if (m.kind === 'pdf') {
    const file = materialCopyPath(db, dataDir, id)
    if (!file) note = NOT_HERE
    else {
      try {
        const bytes = await fs.promises.readFile(file)
        if (looksLikePdf(bytes)) pdf = new Uint8Array(bytes)
        else note = 'The saved copy of this PDF is damaged, so this is the text Tally read from it. To see its pages, open the original file.'
      } catch {
        note = 'Tally could not read the saved copy of this PDF, so this is its text. Check the file is not open in another app, then try again.'
      }
    }
  }
  return { title: m.label, moduleId: mod.id, moduleName: mod.name, filename: m.filename, pdf, pages, note }
}

/** The original file behind a material, for "Save a copy". */
export function materialOriginal(db: DB, dataDir: string, id: number): { file: string; filename: string } {
  const m = getMaterial(db, id)
  const file = materialCopyPath(db, dataDir, id)
  if (!file) {
    throw new UserError('The original file isn’t on this computer, so there is nothing to save. Save it from the computer where you added it.')
  }
  return { file, filename: path.basename(m.filename) || path.basename(file) }
}
