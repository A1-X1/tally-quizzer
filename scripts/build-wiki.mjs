// Builds the GitHub wiki from README.md and docs/wiki/, so the wiki never drifts from the README.
//   node scripts/build-wiki.mjs <output folder>
// The README's sections are split into pages (PAGES below), links between sections are pointed at
// the right page, and links to files in the repository are pointed at github.com. Hand-written pages
// in docs/wiki/ are copied as they are. .github/workflows/wiki.yml publishes the result.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_URL = 'https://github.com/A1-X1/tally-quizzer'

/** Wiki pages made from the README, in sidebar order, each with the README sections ("## …") it holds. */
export const PAGES = [
  { name: 'Installing', blurb: 'Download, install and update Tally, and choose where your data lives.', sections: ['Installing', 'First launch: choosing where your data lives', 'Updating'] },
  { name: 'Quiz CSV format', blurb: 'Every column, question type, scoring mode and check.', sections: ['Quiz CSV format'] },
  { name: 'Quiz settings', blurb: 'Scoring, time limits and warnings, and settings files beside a CSV.', sections: ['Quiz settings'] },
  { name: 'Studying a module', blurb: 'Practice sets, redoing mistakes, spaced review, pace and exporting answers.', sections: ['Studying a module'] },
  { name: 'Making quizzes with AI', blurb: 'OpenRouter, Connect to Claude, study materials and written answers.', sections: ['Creating quizzes with AI', 'Connect to Claude', 'Study materials', 'Written answers'] },
  { name: 'Sync and backups', blurb: 'Using Tally on more than one computer, and keeping your data safe.', sections: ['Using Tally on more than one computer', 'Backups'] },
  { name: 'Building from source', blurb: 'Building, testing and how Tally is made.', sections: ['Building from source'] },
]

const GENERATED = '<!-- Made from README.md by scripts/build-wiki.mjs. Edit the README, not this page: the next update replaces it. -->'

/** A wiki page's file name: GitHub shows hyphens as spaces. */
export const pageFile = (name) => name.replace(/ /g, '-')

/** GitHub's heading anchor. */
export function slug(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')
}

/** Splits markdown into lines, marking those inside fenced code blocks (which are never rewritten). */
function scan(markdown) {
  const out = []
  let fence = null
  for (const line of markdown.split(/\r?\n/)) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fence === null && m) {
      fence = m[1]
      out.push({ line, code: true })
    } else if (fence !== null) {
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null
      out.push({ line, code: true })
    } else out.push({ line, code: false })
  }
  return out
}

/** Applies fn to the parts of a line outside `code spans`. */
function outsideCode(line, fn) {
  return line
    .split(/(`+[^`]*`+)/)
    .map((part, i) => (i % 2 ? part : fn(part)))
    .join('')
}

/** The README as its intro (before the first "## ") and its "## " sections, in order. */
export function splitReadme(readme) {
  const intro = []
  const sections = []
  for (const l of scan(readme)) {
    const h = !l.code && /^## (.+)$/.exec(l.line)
    if (h) sections.push({ title: h[1].trim(), lines: [l] })
    else if (sections.length) sections[sections.length - 1].lines.push(l)
    else intro.push(l)
  }
  return { intro, sections }
}

/**
 * @param {string} readme the README's text
 * @param {Record<string, string>} handwritten docs/wiki/*.md, by file name
 * @returns {{ files: Record<string, string>, problems: string[] }} wiki files by name, and anything
 *   that would make a broken page (a README section no page takes, a link to an anchor that isn't there)
 */
export function buildWiki(readme, handwritten = {}) {
  const problems = []
  const { intro, sections } = splitReadme(readme)
  const byTitle = new Map(sections.map((s) => [s.title, s]))

  for (const s of sections) {
    if (!PAGES.some((p) => p.sections.includes(s.title))) problems.push(`README section "${s.title}" is on no wiki page: add it to PAGES in scripts/build-wiki.mjs`)
  }
  for (const p of PAGES) for (const t of p.sections) if (!byTitle.has(t)) problems.push(`Wiki page "${p.name}" wants README section "${t}", which isn't there`)

  // Which page each heading's anchor ends up on.
  const anchorPage = new Map()
  for (const p of PAGES) {
    for (const t of p.sections) {
      for (const l of byTitle.get(t)?.lines ?? []) {
        const h = !l.code && /^#{2,6} (.+)$/.exec(l.line)
        if (h) anchorPage.set(slug(h[1]), p.name)
      }
    }
  }

  const rewrite = (lines, page) =>
    lines
      .map((l) =>
        l.code
          ? l.line
          : outsideCode(l.line, (text) => text.replace(/\]\(([^)\s]+)\)/g, (all, target) => {
              if (/^[a-z][a-z0-9+.-]*:/i.test(target)) return all
              if (target.startsWith('#')) {
                const where = anchorPage.get(target.slice(1))
                if (!where) {
                  problems.push(`${page}: link to ${target}, which is no heading in the README`)
                  return all
                }
                return where === page ? all : `](${pageFile(where)}${target})`
              }
              return `](${REPO_URL}/blob/main/${target.replace(/^\.\//, '')})`
            })),
      )
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

  const files = {}
  for (const p of PAGES) {
    const body = p.sections.map((t) => rewrite(byTitle.get(t)?.lines ?? [], p.name)).join('\n\n')
    files[`${pageFile(p.name)}.md`] = `${GENERATED}\n\n${body}\n`
  }

  const extra = Object.keys(handwritten)
    .filter((f) => f.endsWith('.md') && !f.startsWith('_') && f !== 'Home.md')
    .sort()
  const extraName = (f) => f.replace(/\.md$/, '').replace(/-/g, ' ')
  const firstLine = (f) => handwritten[f].split('\n').find((l) => l.trim() && !l.startsWith('#') && !l.startsWith('<!--'))?.trim() ?? ''

  // Home: the README's intro (without its title, which the wiki shows already) and a guide to the pages.
  const introText = rewrite(intro.filter((l) => !/^# /.test(l.line)), 'Home').replace(/^---\n+/m, '')
  const guide = [...PAGES.map((p) => `- **[${p.name}](${pageFile(p.name)})**: ${p.blurb}`), ...extra.map((f) => `- **[${extraName(f)}](${f.replace(/\.md$/, '')})**: ${firstLine(f)}`)]
  files['Home.md'] = `${GENERATED}\n\n${introText}\n\n## Guides\n\n${guide.join('\n')}\n`

  files['_Sidebar.md'] = [
    `${GENERATED}`,
    '',
    '**[Home](Home)**',
    '',
    ...PAGES.map((p) => `- [${p.name}](${pageFile(p.name)})`),
    ...extra.map((f) => `- [${extraName(f)}](${f.replace(/\.md$/, '')})`),
    '',
    `[Download Tally](${REPO_URL}/releases/latest)`,
    '',
  ].join('\n')

  for (const f of Object.keys(handwritten)) if (f.endsWith('.md')) files[f] = handwritten[f]
  return { files, problems }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
  const outDir = process.argv[2]
  if (!outDir) {
    console.error('Usage: node scripts/build-wiki.mjs <output folder>')
    process.exit(2)
  }
  const wikiSrc = join(root, 'docs', 'wiki')
  const handwritten = Object.fromEntries(readdirSync(wikiSrc).filter((f) => f.endsWith('.md')).map((f) => [f, readFileSync(join(wikiSrc, f), 'utf8')]))
  const { files, problems } = buildWiki(readFileSync(join(root, 'README.md'), 'utf8'), handwritten)
  if (problems.length) {
    for (const p of problems) console.error(p)
    process.exit(1)
  }
  mkdirSync(outDir, { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(outDir, name), text)
  console.log(`Wrote ${Object.keys(files).length} wiki pages to ${outDir}`)
}
