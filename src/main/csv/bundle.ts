import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import { MAX_CSV_BYTES } from '../../shared/api'
import { MAX_ASSET_BYTES, MAX_IMAGE_BYTES, mimeForPath, normaliseAssetPath } from '../../shared/assets'
import type { QuizAssets } from '../../shared/types'
import { UserError } from '../services/rows'
import { validateQuizCsv } from './validate'
import { MAX_SETTINGS_BYTES, settingsFileNames } from './settingsFile'

/** A quiz CSV with the images it refers to, by path relative to the CSV. */
export interface QuizBundle {
  filename: string
  text: string
  assets: QuizAssets
  /** A settings file found next to the CSV (tally.json, or named after the CSV). */
  settings?: { name: string; text: string } | null
}

export const MAX_ZIP_BYTES = MAX_ASSET_BYTES + MAX_CSV_BYTES

const mb = (n: number): string => `${Math.round((n / 1024 / 1024) * 10) / 10} MB`

function dataUrl(mime: string, bytes: Uint8Array): string {
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

function decodeText(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

/**
 * Read a .zip holding one quiz CSV and its images (for example quiz.csv and images/…).
 * Every image under the CSV's folder becomes an asset, keyed by its path relative to the CSV.
 */
export async function unpackQuizZip(bytes: Uint8Array, zipName: string): Promise<QuizBundle> {
  if (bytes.byteLength > MAX_ZIP_BYTES) {
    throw new UserError(`This .zip is ${mb(bytes.byteLength)}; the limit is ${mb(MAX_ZIP_BYTES)}. Make the images smaller or split the quiz.`)
  }
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new UserError(`“${zipName}” is not a .zip file Tally can open. Make a new .zip of the CSV and its images folder.`)
  }
  const entries = Object.values(zip.files).filter((f) => !f.dir && !/(^|\/)(__MACOSX|\.)/.test(f.name))
  const csvs = entries.filter((f) => /\.csv$/i.test(f.name))
  if (csvs.length === 0) throw new UserError(`“${zipName}” has no .csv file in it. Put the quiz CSV in the .zip next to its images folder.`)
  if (csvs.length > 1) {
    throw new UserError(`“${zipName}” has ${csvs.length} CSV files (${csvs.map((c) => c.name).join(', ')}). Put one quiz CSV in each .zip.`)
  }
  const csv = csvs[0]
  // JSZip reads the uncompressed size from the archive, so oversized files are refused before inflating.
  const declared = (f: JSZip.JSZipObject): number => (f as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize ?? 0
  if (declared(csv) > MAX_CSV_BYTES) throw new UserError(`The CSV in this .zip is larger than ${mb(MAX_CSV_BYTES)}. Split it into smaller quizzes.`)
  const text = decodeText(await csv.async('uint8array'))

  const dir = csv.name.includes('/') ? csv.name.slice(0, csv.name.lastIndexOf('/') + 1) : ''
  const assets: QuizAssets = {}
  let total = 0
  for (const f of entries) {
    if (f === csv || !f.name.startsWith(dir)) continue
    const rel = normaliseAssetPath(f.name.slice(dir.length))
    const mime = rel ? mimeForPath(rel) : null
    if (!rel || !mime) continue
    if (declared(f) > MAX_IMAGE_BYTES) throw new UserError(`The image “${rel}” is ${mb(declared(f))}; each image can be at most ${mb(MAX_IMAGE_BYTES)}. Save it smaller.`)
    const data = await f.async('uint8array')
    if (data.byteLength > MAX_IMAGE_BYTES) throw new UserError(`The image “${rel}” is ${mb(data.byteLength)}; each image can be at most ${mb(MAX_IMAGE_BYTES)}. Save it smaller.`)
    total += data.byteLength
    if (total > MAX_ASSET_BYTES) throw new UserError(`The images in this .zip add up to more than ${mb(MAX_ASSET_BYTES)}. Make them smaller or split the quiz.`)
    assets[rel] = dataUrl(mime, data)
  }
  const csvName = path.posix.basename(csv.name)
  let settings: QuizBundle['settings'] = null
  for (const name of settingsFileNames(csvName)) {
    const f = entries.find((e) => e.name === dir + name)
    if (!f) continue
    if (declared(f) > MAX_SETTINGS_BYTES) throw new UserError(`The settings file “${name}” is larger than ${MAX_SETTINGS_BYTES / 1024} KB.`)
    settings = { name, text: decodeText(await f.async('uint8array')) }
    break
  }
  return { filename: csvName, text, assets, settings }
}

/**
 * Read a CSV from disk together with the images it refers to by relative path, from the
 * folder the CSV is in. Images that are missing are left out; the validator reports them.
 */
export function readCsvWithImages(file: string): QuizBundle {
  const stat = fs.statSync(file)
  if (stat.size > MAX_CSV_BYTES) {
    throw new UserError(`This file is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB. Split it into smaller quizzes.`)
  }
  const text = decodeText(fs.readFileSync(file))
  const dir = fs.realpathSync(path.dirname(file))
  const assets: QuizAssets = {}
  let total = 0
  for (const rel of validateQuizCsv(text, { images: 'any' }).imagePaths) {
    const mime = mimeForPath(rel)
    if (!mime) continue
    let real: string
    try {
      real = fs.realpathSync(path.join(dir, ...rel.split('/')))
    } catch {
      continue
    }
    // Never follow a link out of the CSV's folder.
    if (!real.startsWith(dir + path.sep) || !fs.statSync(real).isFile()) continue
    const size = fs.statSync(real).size
    if (size > MAX_IMAGE_BYTES) throw new UserError(`The image “${rel}” is ${mb(size)}; each image can be at most ${mb(MAX_IMAGE_BYTES)}. Save it smaller.`)
    total += size
    if (total > MAX_ASSET_BYTES) throw new UserError(`The images for this quiz add up to more than ${mb(MAX_ASSET_BYTES)}. Make them smaller or split the quiz.`)
    assets[rel] = dataUrl(mime, fs.readFileSync(real))
  }
  let settings: QuizBundle['settings'] = null
  for (const name of settingsFileNames(path.basename(file))) {
    const p = path.join(dir, name)
    try {
      const st = fs.statSync(p)
      if (!st.isFile()) continue
      if (st.size > MAX_SETTINGS_BYTES) throw new UserError(`The settings file “${name}” is larger than ${MAX_SETTINGS_BYTES / 1024} KB.`)
      settings = { name, text: decodeText(fs.readFileSync(p)) }
      break
    } catch (e) {
      if (e instanceof UserError) throw e
    }
  }
  return { filename: path.basename(file), text, assets, settings }
}

/** Decode a data: URL made by this module (or sent back by the renderer) into bytes. */
export function decodeAsset(url: string): { mime: string; data: Buffer } | null {
  const m = /^data:(image\/(?:png|jpeg|gif|webp|svg\+xml));base64,([a-z0-9+/=]+)$/i.exec(url)
  if (!m) return null
  const data = Buffer.from(m[2], 'base64')
  return data.byteLength <= MAX_IMAGE_BYTES ? { mime: m[1].toLowerCase(), data } : null
}
