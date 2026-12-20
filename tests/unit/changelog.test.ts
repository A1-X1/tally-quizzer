import { expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = join(__dirname, '..', '..')

// The release workflow publishes this version's CHANGELOG.md section as the notes Tally shows with an update.
it('CHANGELOG.md has notes for the version in package.json', () => {
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }
  const lines = readFileSync(join(root, 'CHANGELOG.md'), 'utf8').split(/\r?\n/)
  const start = lines.indexOf(`## ${version}`)
  expect(start, `CHANGELOG.md needs a section headed "## ${version}"`).toBeGreaterThanOrEqual(0)
  const end = lines.findIndex((l, i) => i > start && l.startsWith('## '))
  const notes = lines.slice(start + 1, end === -1 ? undefined : end).join('\n').trim()
  expect(notes.length).toBeGreaterThan(0)
  // Tally shows the first 4000 characters of a release's notes, and the download table follows them.
  expect(notes.length).toBeLessThan(3000)
})
