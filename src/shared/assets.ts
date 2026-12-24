import type { ParsedQuestion } from './types'
// Images in quiz text: the `image` column and Markdown images, ![alt](src).
// Shared by the CSV validator (main) and the renderer, so both resolve paths the same way.

export type ImageSource =
  | { kind: 'url'; src: string }
  | { kind: 'data'; src: string }
  | { kind: 'path'; src: string; path: string }
  | { kind: 'invalid'; src: string; reason: string }

/** Image types Tally accepts, by file extension. */
export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml'
}

export const MAX_IMAGE_BYTES = 5 * 1024 * 1024
export const MAX_ASSET_BYTES = 40 * 1024 * 1024

const DATA_IMAGE = /^data:image\/(png|jpeg|gif|webp|svg\+xml);base64,[a-z0-9+/=\s]+$/i

export function mimeForPath(p: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(p)?.[1]?.toLowerCase()
  return ext ? (IMAGE_TYPES[ext] ?? null) : null
}

/**
 * A relative path in the form images are stored under: forward slashes, no "./" segments,
 * "%20"-style escapes decoded. Returns null for a path that climbs out of its folder.
 */
export function normaliseAssetPath(raw: string): string | null {
  let p = raw.trim().replace(/\\/g, '/')
  try {
    p = decodeURI(p)
  } catch {
    // Keep it as written.
  }
  const out: string[] = []
  for (const part of p.split('/')) {
    if (part === '' || part === '.') continue
    if (part === '..') {
      if (out.length === 0) return null
      out.pop()
      continue
    }
    out.push(part)
  }
  return out.length ? out.join('/') : null
}

/** Classify what an image reference points at. */
export function classifyImage(raw: string): ImageSource {
  const src = raw.trim()
  if (/^https?:\/\/[^\s]+$/i.test(src)) return { kind: 'url', src }
  if (/^data:/i.test(src)) {
    return DATA_IMAGE.test(src)
      ? { kind: 'data', src }
      : { kind: 'invalid', src, reason: 'is a data: link that is not a base64 PNG, JPEG, GIF, WebP or SVG image' }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith('//')) {
    return { kind: 'invalid', src, reason: 'is not an http(s) web address or a path relative to the CSV' }
  }
  if (src.startsWith('/')) {
    return { kind: 'invalid', src, reason: 'is an absolute path; Tally needs a path relative to the CSV' }
  }
  const path = normaliseAssetPath(src)
  if (!path) return { kind: 'invalid', src, reason: 'points outside the folder the CSV is in' }
  if (!mimeForPath(path)) {
    return { kind: 'invalid', src, reason: `is not a supported image type (use ${Object.keys(IMAGE_TYPES).join(', ')})` }
  }
  return { kind: 'path', src, path }
}

/** Every Markdown image source in a piece of text, in order. */
export function markdownImageSources(text: string): string[] {
  const out: string[] = []
  // ![alt](src) or ![alt](<src with spaces>) with an optional "title".
  const re = /!\[[^\]\n]*\]\(\s*(?:<([^>\n]+)>|([^)\s]+))(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\s*\)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) out.push((m[1] ?? m[2]).trim())
  return out
}

/**
 * Whether text Claude wrote could hold a picture, however Markdown lets one be written (its address
 * may be on another line). A picture from the web would send whatever is in its address when shown.
 */
export const mayHavePicture = (text: string): boolean => /!\[/.test(text) && /\]\s*[(:]/.test(text)

/** The same for a question, in any of its columns. */
export const questionHasPicture = (q: ParsedQuestion): boolean => !!q.image || mayHavePicture(JSON.stringify(q))

/** The address an image should load from: a web or data URL as written, or a bundled image. */
export function resolveImage(raw: string, assets: Record<string, string> | undefined): string | null {
  const c = classifyImage(raw)
  if (c.kind === 'url' || c.kind === 'data') return c.src
  if (c.kind === 'path') return assets?.[c.path] ?? null
  return null
}

/**
 * The same text with every bundled image path put under a folder, so questions drawn from
 * several quizzes (a practice set) keep their own images when two quizzes use the same name.
 */
export function prefixImagePaths(text: string, prefix: string): string {
  return text.replace(
    /(!\[[^\]\n]*\]\(\s*)(?:<([^>\n]+)>|([^)\s]+))/g,
    (whole, start: string, angled: string | undefined, bare: string | undefined) => {
      const c = classifyImage(angled ?? bare ?? '')
      return c.kind === 'path' ? `${start}<${prefix}/${c.path}>` : whole
    }
  )
}

/** One image reference (the `image` column) put under a folder, as prefixImagePaths does. */
export function prefixImagePath(src: string, prefix: string): string {
  const c = classifyImage(src)
  return c.kind === 'path' ? `${prefix}/${c.path}` : src
}
