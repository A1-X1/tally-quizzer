import { normaliseAssetPath } from '../../shared/assets'

/**
 * Checking SVG drawings that Claude sends through the MCP server before they become quiz
 * images. Tally shows images with <img>, which never runs scripts or loads anything, but a
 * drawing that relies on scripts, links or outside files would show up broken or blank, so
 * such drawings are refused with a reason Claude can act on.
 */

export const MAX_SVG_BYTES = 200 * 1024
export const MAX_SVG_IMAGES = 40

const SVG_NS = 'http://www.w3.org/2000/svg'

/** Why an SVG drawing can't be used, or null if it can. */
export function svgProblem(svg: string): string | null {
  const text = svg.trim()
  if (!text) return 'is empty.'
  if (Buffer.byteLength(text, 'utf8') > MAX_SVG_BYTES) return `is larger than ${MAX_SVG_BYTES / 1024} KB. Simplify the drawing.`
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) return 'has a DOCTYPE or ENTITY declaration. Remove it.'
  const body = text.replace(/^<\?xml[^>]*\?>\s*/i, '').replace(/^(<!--[\s\S]*?-->\s*)+/, '')
  if (!/^<svg[\s>]/i.test(body) || !/<\/svg>$/i.test(body)) return 'is not one <svg> element. Start it with <svg and end it with </svg>.'
  if (/<script[\s>/]/i.test(text)) return 'has a script. Drawings must not use scripts.'
  if (/<foreignObject[\s>/]/i.test(text)) return 'uses <foreignObject>. Draw with SVG shapes and <text> instead.'
  if (/\son[a-z]+\s*=/i.test(text)) return 'has an event attribute (such as onclick). Remove it.'
  if (/javascript:/i.test(text)) return 'has a javascript: link. Remove it.'
  if (/@import/i.test(text)) return 'imports a stylesheet. Put every style in the drawing itself.'
  for (const m of text.matchAll(/(?:xlink:)?href\s*=\s*(["'])(.*?)\1/gi)) {
    if (!m[2].trim().startsWith('#')) return `links to "${m[2].slice(0, 80)}". A drawing can only refer to its own parts (href="#id"), never to other files or web addresses.`
  }
  for (const m of text.matchAll(/url\(\s*(["']?)(.*?)\1\s*\)/gi)) {
    if (!m[2].trim().startsWith('#')) return `uses url(${m[2].slice(0, 80)}). Only url(#id) for the drawing's own gradients, patterns and markers is allowed.`
  }
  return null
}

/**
 * The drawing ready to store: given the SVG namespace if it was left out (an <img> shows
 * nothing without it).
 */
export function normaliseSvg(svg: string): string {
  const text = svg.trim()
  return /<svg\b[^>]*\sxmlns\s*=/i.test(text) ? text : text.replace(/<svg\b/i, `<svg xmlns="${SVG_NS}"`)
}

export function svgDataUrl(svg: string): string {
  return `data:image/svg+xml;base64,${Buffer.from(normaliseSvg(svg), 'utf8').toString('base64')}`
}

/**
 * Turn drawings sent with a quiz into its images, by path. Throws a list of every problem so
 * Claude can fix them all at once.
 */
export function svgAssets(images: { path: string; svg: string }[]): { assets: Record<string, string>; problems: string[] } {
  const assets: Record<string, string> = {}
  const problems: string[] = []
  if (images.length > MAX_SVG_IMAGES) problems.push(`A quiz can have at most ${MAX_SVG_IMAGES} images; this one has ${images.length}.`)
  for (const img of images.slice(0, MAX_SVG_IMAGES)) {
    const path = normaliseAssetPath(img.path)
    if (!path || !/\.svg$/i.test(path)) {
      problems.push(`Image path "${img.path}" must be a relative path ending in .svg, such as images/graph.svg.`)
      continue
    }
    if (path in assets) {
      problems.push(`Two images have the path "${path}". Give each its own name.`)
      continue
    }
    const why = svgProblem(img.svg)
    if (why) {
      problems.push(`The image "${path}" ${why}`)
      continue
    }
    assets[path] = svgDataUrl(img.svg)
  }
  return { assets, problems }
}
