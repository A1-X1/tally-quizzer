import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// An unclosed brace makes Chromium read every later rule as nested inside the open one, so
// whole screens lose their styles without any error. Check every stylesheet balances.
describe('stylesheets', () => {
  const dir = path.resolve(__dirname, '../../src/renderer/src/styles')
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.css'))) {
    it(`${file} closes every block it opens`, () => {
      const css = fs
        .readFileSync(path.join(dir, file), 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
      let depth = 0
      const open: number[] = []
      css.split('\n').forEach((line, i) => {
        for (const ch of line) {
          if (ch === '{') open.push(i + 1)
          else if (ch === '}') open.pop()
        }
        depth = open.length
      })
      expect(open, `unclosed block opened on line ${open[0]}`).toEqual([])
      expect(depth).toBe(0)
    })
  }
})
