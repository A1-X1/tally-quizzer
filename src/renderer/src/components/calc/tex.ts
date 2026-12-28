import katex from 'katex'

const cache = new Map<string, string>()

/** The calculator's own TeX. \htmlClass, which marks the cursor, is the only command trusted. */
export function calcTex(tex: string): string {
  const hit = cache.get(tex)
  if (hit !== undefined) return hit
  const html = katex.renderToString(tex, {
    throwOnError: false,
    trust: (c) => c.command === '\\htmlClass',
    strict: 'ignore',
    maxSize: 20,
    maxExpand: 200
  })
  if (cache.size > 500) cache.clear()
  cache.set(tex, html)
  return html
}
