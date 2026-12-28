import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog, stubSaveDialog, type Running } from './harness'
import type { TopicPack } from '../../src/shared/types'

const shots = process.env.TALLY_SHOTS
const shot = async (page: Page, name: string): Promise<void> => {
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`) })
}

const drawing = (w: number, h: number, label: string): { svg: string; alt: string } => ({
  svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"><rect x="8" y="8" width="${w - 16}" height="${h - 16}" rx="18" fill="#eef1ff" stroke="#2447f9" stroke-width="4"/><circle cx="${w * 0.3}" cy="${h / 2}" r="${Math.min(w, h) * 0.16}" fill="#2447f9"/><circle cx="${w * 0.7}" cy="${h / 2}" r="${Math.min(w, h) * 0.1}" fill="#ffd84d"/><path d="M${w * 0.42} ${h / 2}H${w * 0.6}" stroke="#14171f" stroke-width="6"/><text x="${w / 2}" y="${h - 28}" text-anchor="middle" font-family="sans-serif" font-size="24" fill="#14171f">${label}</text></svg>`,
  alt: label
})

const sentence = 'Water moves from the side with more free water molecules to the side with fewer, until the two water potentials match and there is no net movement left.'

/** A topic pack with every kind of slide, and some that can't fit on one. */
const SAMPLE: TopicPack = {
  id: 1,
  moduleId: 1,
  title: 'Osmosis and water potential',
  topic: 'Osmosis',
  source: 'claude',
  createdAt: '2026-12-28T10:00:00.000Z',
  slides: 0,
  examples: 2,
  questions: 2,
  moduleName: 'Cell biology',
  materials: Array.from({ length: 30 }, (_, i) => `Lecture ${i + 1}`),
  content: {
    overview: 'Osmosis is the net movement of water across a partially permeable membrane. It decides whether a cell swells, shrinks or stays as it is, so it sits under most of transport biology.',
    outcomes: ['Define osmosis in terms of water potential', 'Predict which way water will move between two solutions', 'Explain what happens to animal and plant cells in each case', 'Calculate a water potential from its two parts'],
    explain: [
      {
        title: 'Water potential sets the direction',
        body: 'Every solution has a **water potential**, $\\Psi$, measured in kilopascals. Pure water has $\\Psi = 0$, and adding solute makes it more negative.\n\nWater always moves from the higher (less negative) potential to the lower one.',
        terms: [
          { term: 'Water potential', meaning: 'How readily water leaves a solution.' },
          { term: 'Partially permeable', meaning: 'Lets small molecules such as water through, but not large solutes.' }
        ],
        diagram: drawing(500, 440, 'Water crosses the membrane'),
        remember: 'Water moves towards the more negative water potential.',
        source: 'Lecture 3, page 4'
      },
      {
        title: 'Two parts make up a water potential',
        body: 'In a plant cell, the solutes pull water in while the wall pushes back:\n\n$$\\Psi = \\Psi_s + \\Psi_p$$',
        terms: [],
        diagram: drawing(1100, 330, 'Solute potential and pressure potential'),
        remember: null,
        source: null
      },
      {
        title: 'What three kinds of solution do to a cell',
        body: 'Compare the solution outside with the cytoplasm inside.',
        terms: [
          { term: 'Hypotonic', meaning: 'Higher water potential than the cell, so water enters.' },
          { term: 'Isotonic', meaning: 'The same water potential, so there is no net movement.' },
          { term: 'Hypertonic', meaning: 'Lower water potential than the cell, so water leaves.' }
        ],
        diagram: null,
        remember: 'Animal cells burst; plant cells only become turgid.',
        source: 'Lecture 3, page 6'
      },
      {
        title: 'A slide with far more on it than one page can hold, so that it has to carry on',
        body: Array.from({ length: 9 }, (_, i) => `${i + 1}. ${sentence}`).join('\n') + `\n\n${sentence} ${sentence} ${sentence}`,
        terms: Array.from({ length: 5 }, (_, i) => ({ term: `Term ${i + 1}`, meaning: sentence })),
        diagram: drawing(600, 500, 'A tall picture'),
        remember: 'Nothing is cut off.',
        source: 'Lecture 3, pages 7 to 9'
      }
    ],
    examples: [
      {
        title: 'Finding the water potential of a cell',
        question: 'A plant cell has $\\Psi_s = -900$ kPa and $\\Psi_p = 400$ kPa. What is its water potential?',
        steps: ['Write down the relationship: $\\Psi = \\Psi_s + \\Psi_p$.', 'Substitute the values: $\\Psi = -900 + 400$.', 'Add them, keeping the sign: $\\Psi = -500$ kPa.'],
        answer: '$\\Psi = -500$ kPa',
        diagram: null
      },
      {
        title: 'Which way will the water go?',
        question: 'Cell A has $\\Psi = -500$ kPa and cell B, next to it, has $\\Psi = -300$ kPa. Which way does water move?',
        steps: ['The less negative value is the higher water potential: B.', 'Water moves from higher to lower, so from B to A.'],
        answer: 'From cell B into cell A.',
        diagram: drawing(520, 420, 'Cells A and B')
      }
    ],
    questions: [
      { question: 'Define osmosis.', marks: 2, diagram: null, solution: 'It is the net movement of water (1 mark) from a higher to a lower water potential across a partially permeable membrane (1 mark).', answer: 'Net movement of water down a water potential gradient.' },
      { question: 'A red blood cell is placed in pure water. Describe and explain what happens.', marks: 3, diagram: drawing(900, 300, 'A red blood cell in water'), solution: Array.from({ length: 12 }, () => sentence).join('\n\n'), answer: 'It swells and bursts.' }
    ],
    recap: ['Water moves from high to low water potential.', 'Pure water has the highest water potential, zero.', 'Solutes lower it; pressure raises it.', 'Animal cells can burst; plant cells are held by the wall.']
  }
}

/** Serve a pack of our own, so the slides can be laid out from known content. */
async function servePack(app: ElectronApplication, pack: TopicPack): Promise<void> {
  await app.evaluate(({ ipcMain }, p) => {
    ipcMain.removeHandler('topicPacks:get')
    ipcMain.handle('topicPacks:get', () => ({ ok: true, data: p }))
  }, pack)
}

async function openSlides(r: Running, id: number): Promise<void> {
  await r.page.evaluate((i) => (location.hash = `#/print-topic/${i}`), id)
  await r.page.reload()
  await expect(r.page.locator('html')).toHaveAttribute('data-print', 'ready', { timeout: 30_000 })
}

/** Every slide's kind, and anything on any slide that falls outside the room it has. */
async function inspect(page: Page): Promise<{ kinds: string[]; clipped: string[]; titles: string[]; numbers: string[]; smallest: number; orphans: string[]; broken: string[]; sources: string[] }> {
  return page.evaluate(() => {
    const slides = [...document.querySelectorAll<HTMLElement>('.tp')]
    const clipped: string[] = []
    let smallest = 99
    slides.forEach((s, n) => {
      const fit = s.querySelector<HTMLElement>('.tp-fit') as HTMLElement
      const box = fit.getBoundingClientRect()
      const outside = (r: DOMRect): boolean => r.width > 0 && (r.bottom > box.bottom + 2 || r.right > box.right + 2 || r.top < box.top - 2 || r.left < box.left - 2)
      const walker = document.createTreeWalker(fit, NodeFilter.SHOW_TEXT)
      for (let t = walker.nextNode(); t; t = walker.nextNode()) {
        const el = t.parentElement as HTMLElement
        if (!t.textContent?.trim() || el.closest('.katex-mathml, .sr-only')) continue
        if (!el.closest('.katex')) smallest = Math.min(smallest, parseFloat(getComputedStyle(el).fontSize) * (el.currentCSSZoom ?? 1))
        const range = document.createRange()
        range.selectNodeContents(t)
        if ([...range.getClientRects()].some(outside)) clipped.push(`${n + 1}: ${t.textContent.slice(0, 40)}`)
      }
      for (const img of fit.querySelectorAll('img')) {
        const r = img.getBoundingClientRect()
        if (outside(r) || r.height < 150) clipped.push(`${n + 1}: picture ${Math.round(r.width)}x${Math.round(r.height)}`)
      }
      if (s.getBoundingClientRect().height !== 720) clipped.push(`${n + 1}: slide is not 720 tall`)
    })
    // A line that leads into something must be on the same side as it.
    const orphans = [...document.querySelectorAll('.tp-col')]
      .map((c) => [...c.querySelectorAll('p, li, table')].at(-1))
      .filter((last) => last?.matches('p') && last.textContent?.trim().endsWith(':'))
      .map((last) => last?.textContent?.slice(0, 40) ?? '')
    // A formula that would fit on one line stays on one.
    const broken = [...document.querySelectorAll<HTMLElement>('.tp .math:not(.math-display)')]
      .filter((m) => {
        const rects = [...m.querySelectorAll('.base')].map((b) => b.getBoundingClientRect())
        const block = m.closest<HTMLElement>('p, li, dd, dt, div, h1, h2')
        if (!block || m.closest('table') || rects.length < 2) return false
        const whole = rects.reduce((sum, r) => sum + r.width, 0)
        return whole < block.getBoundingClientRect().width - 70 && rects.some((r) => r.top > rects[0].bottom - 4)
      })
      .map((m) => m.closest('.tp')?.querySelector('.tp-page')?.textContent ?? '')
    // Where each source line sits.
    const sources = [...document.querySelectorAll('.tp-source')].map((s) => {
      const r = s.getBoundingClientRect()
      const slide = (s.closest('.tp') as Element).getBoundingClientRect()
      return `${Math.round(r.left - slide.left)},${Math.round(slide.bottom - r.bottom)}`
    })
    return {
      orphans,
      broken,
      sources,
      kinds: slides.map((s) => s.dataset.kind ?? ''),
      titles: slides.map((s) => s.querySelector('h1, h2, .tp-again')?.textContent ?? ''),
      numbers: slides.slice(1).map((s) => s.querySelector('.tp-page')?.textContent ?? ''),
      clipped,
      smallest
    }
  })
}

const collapse = (kinds: string[]): string[] => kinds.filter((k, i) => k !== kinds[i - 1])

test('topic slides: in order, readable, carried on when too long, and nothing cut off', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  await setupDefault(page)
  await servePack(r.app, SAMPLE)
  await openSlides(r, 1)

  const found = await inspect(page)
  expect(found.clipped).toEqual([])
  expect(found.smallest).toBeGreaterThanOrEqual(15)
  expect(found.orphans).toEqual([])
  expect(found.broken).toEqual([])
  expect(new Set(found.sources).size).toBe(1)
  await expect(page.locator('.tp-title-foot')).toContainText('From Lecture 1, Lecture 2, Lecture 3 and 27 more')
  // A long working has no room for the drawing again.
  await expect(page.locator('.tp-solution img')).toHaveCount(0)
  expect(collapse(found.kinds)).toEqual(['title', 'outcomes', 'explain', 'example', 'question', 'solution', 'question', 'solution', 'recap'])
  // The long explanation and the long solution each run on, and say so.
  expect(found.kinds.filter((k) => k === 'explain').length).toBeGreaterThan(SAMPLE.content.explain.length)
  expect(found.titles.filter((t) => t.includes('(continued)')).length).toBeGreaterThanOrEqual(2)
  expect(found.numbers).toEqual(found.numbers.map((_, i) => `${i + 2} of ${found.kinds.length}`))
  // Nothing Claude drew is ever part of the page itself.
  const pictures = page.locator('.tp-figure img')
  await expect(pictures).toHaveCount(5)
  for (const src of await pictures.evaluateAll((all) => all.map((i) => i.getAttribute('src') ?? ''))) expect(src.startsWith('data:image/svg+xml;base64,')).toBe(true)
  await expect(page.locator('.tp-figure svg')).toHaveCount(0)

  if (shots) {
    const all = page.locator('.tp')
    for (let i = 0; i < (await all.count()); i++) await all.nth(i).screenshot({ path: path.join(shots, `slide-${String(i + 1).padStart(2, '0')}.png`) })
  }
  expect(r.consoleErrors).toEqual([])
  await close(r)
})

/** A module with one study material. */
async function newModule(r: Running, root: string): Promise<void> {
  const { page } = r
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Automata')
  await page.getByRole('button', { name: 'Create module' }).click()
  const file = path.join(root, 'Lecture 3.md')
  fs.writeFileSync(file, '# Epsilon-NFAs\n\nAn epsilon move changes state without reading a symbol. The epsilon closure of a state is everything it can reach for free.')
  await stubOpenDialog(r.app, file)
  await page.getByTestId('add-materials').click()
  await expect(page.getByTestId('materials').getByRole('link', { name: 'Lecture 3', exact: true })).toBeVisible()
}

const theme = (page: Page, name: 'light' | 'dark'): Promise<void> => page.evaluate((n) => void (document.documentElement.dataset.theme = n), name)

/** One picture of each theme, for the design review. */
async function both(page: Page, name: string): Promise<void> {
  if (!shots) return
  for (const t of ['light', 'dark'] as const) {
    await theme(page, t)
    // Passing messages would sit over what is being looked at.
    await page.addStyleTag({ content: '.toasts { visibility: hidden }' })
    await page.waitForTimeout(150)
    await shot(page, `${name}-${t}`)
  }
  await theme(page, 'light')
}

test('make a topic explanation from a module, open it, save it and delete it', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env), FAKE_CLAUDE_DELAY: '2000' })
  const { page } = r
  page.setDefaultTimeout(10_000)
  await setupDefault(page)
  await newModule(r, env.root)

  const section = page.getByTestId('topic-packs')
  await expect(section).toContainText('No topic packs yet.')
  await section.scrollIntoViewIfNeeded()
  await both(page, '1-empty')

  await section.getByTestId('topic-choose').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('Claude plan')
  await expect(dialog.getByTestId('topic-start')).toBeDisabled()
  await dialog.getByLabel('Topic').fill('Epsilon-NFAs')
  await expect(dialog.getByTestId('topic-size')).toContainText(/23 to 27 slides/)
  await dialog.getByRole('radio', { name: 'Detailed' }).click()
  await expect(dialog.getByTestId('topic-size')).toContainText(/36 to 42 slides/)
  await dialog.getByRole('radio', { name: 'Standard' }).click()
  await dialog.getByRole('button', { name: 'Select all' }).click()
  await expect(dialog.getByLabel('Lecture 3')).toBeChecked()
  await dialog.getByLabel(/Anything else/).fill('Use the lecture’s own example.')
  await both(page, '2-dialog')
  await dialog.getByTestId('topic-start').click()

  await expect(page.getByTestId('topic-make-busy')).toContainText('Claude is writing your topic explanation')
  await section.scrollIntoViewIfNeeded()
  await both(page, '3-busy')

  // It opens by itself.
  await expect(page).toHaveURL(/#\/view\/topic\/\d+/, { timeout: 45_000 })
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })
  await expect(page.locator('.viewer-head')).toContainText('Topic pack')
  await expect(page.getByTestId('viewer-present')).toBeVisible()
  await expect(page.getByTestId('viewer-window')).toBeVisible()
  await expect(page.getByTestId('viewer-save')).toContainText('Save as PDF')
  await both(page, '4-viewer')
  const id = Number(/topic\/(\d+)/.exec(page.url())?.[1])
  const viewerCount = await page.getByTestId('viewer-count').innerText()

  // What was printed: every slide, in order, with nothing cut off.
  await openSlides(r, id)
  const found = await inspect(page)
  expect(found.clipped).toEqual([])
  expect(collapse(found.kinds)).toEqual(['title', 'outcomes', 'explain', 'example', 'question', 'solution', 'question', 'solution', 'question', 'solution', 'question', 'solution', 'question', 'solution', 'recap'])
  expect(viewerCount).toContain(String(found.kinds.length))
  expect(found.orphans).toEqual([])
  expect(found.broken).toEqual([])
  expect(new Set(found.sources).size).toBe(1)
  // The first question has a drawing, which shows again beside its solution.
  await expect(page.locator('.tp-solution').first().locator('img')).toBeVisible()
  if (shots) {
    const all = page.locator('.tp')
    for (let i = 0; i < found.kinds.length; i++) await all.nth(i).screenshot({ path: path.join(shots, `fake-${String(i + 1).padStart(2, '0')}.png`) })
  }

  await page.evaluate(() => (location.hash = '#/modules'))
  await page.reload()
  await page.getByRole('link', { name: /Automata/ }).first().click()
  const row = section.getByTestId('topic-row')
  await expect(row).toContainText('Epsilon-NFAs')
  await expect(row).toContainText('3 examples')
  await expect(row).toContainText('5 questions')
  await section.scrollIntoViewIfNeeded()
  await both(page, '5-list')

  const out = path.join(env.root, 'saved.pdf')
  await stubSaveDialog(r.app, out)
  await row.getByRole('button', { name: /Save .* as PDF/ }).click()
  await expect.poll(() => fs.existsSync(out) && fs.readFileSync(out).subarray(0, 4).toString()).toBe('%PDF')

  await page.keyboard.press('ControlOrMeta+k')
  await page.keyboard.type('Epsilon')
  await expect(page.getByTestId('search-hit').filter({ hasText: 'Epsilon-NFAs' }).filter({ hasText: 'Topic pack' }).first()).toBeVisible()
  await page.keyboard.press('Escape')

  await row.getByRole('button', { name: 'Delete Epsilon-NFAs' }).click()
  await both(page, '6-delete')
  await page.getByTestId('topic-delete').click()
  await expect(section).toContainText('No topic packs yet.')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})

test('from a finished quiz: the button sits right of Explain with Claude, and the pack opens from there', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env), FAKE_CLAUDE_DELAY: '2500' })
  const { page } = r
  page.setDefaultTimeout(10_000)
  await setupDefault(page)
  await newModule(r, env.root)

  const csv = path.join(env.root, 'automata.csv')
  fs.writeFileSync(
    csv,
    [
      'question,option_a,option_b,option_c,type,correct,marks,explanation,topic,source',
      'What does an epsilon move read?,Nothing,One symbol,The whole word,single,A,1,It is free.,Epsilon-NFAs,Lecture 3',
      '"Which set is the **epsilon closure** of a state $q$? Choose the best description of what it contains in any automaton.",Everything reachable for free,Only $q$,Every state,single,A,1,,,'
    ].join('\n')
  )
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').click()
  for (const n of [1, 2]) {
    await expect(page.locator('.question-n')).toHaveText(`Question ${n} of 2`)
    await page.keyboard.press('b')
    await expect(page.getByTestId('option-B')).toHaveAttribute('aria-checked', 'true')
    await page.keyboard.press('Enter')
  }
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('result-pct')).toBeVisible()

  const rows = page.getByTestId('mistake')
  await expect(rows).toHaveCount(2)
  const beside = async (width: number): Promise<void> => {
    await r.app.evaluate(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0].setContentSize(w, 760), width)
    await page.waitForTimeout(300)
    const explain = (await rows.first().getByTestId('explain-mistake').boundingBox())!
    const make = (await rows.first().getByTestId('topic-from-question').boundingBox())!
    expect(Math.abs(explain.y + explain.height / 2 - (make.y + make.height / 2))).toBeLessThan(3)
    expect(make.x).toBeGreaterThanOrEqual(explain.x + explain.width)
    expect(make.x - (explain.x + explain.width)).toBeLessThan(24)
  }
  await beside(1280)
  await rows.first().scrollIntoViewIfNeeded()
  await both(page, '7-results')
  await beside(900)
  await shot(page, '7-results-narrow')
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setContentSize(1280, 800))

  // With no topic of its own, the question's words stand in.
  await rows.nth(1).getByTestId('topic-from-question').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel('Topic')).toHaveValue(/^Which set is the epsilon closure of a state .{0,60}…$/)
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await rows.first().getByTestId('topic-from-question').click()
  await expect(dialog.getByLabel('Topic')).toHaveValue('Epsilon-NFAs')
  // The lecture the question came from is ticked already, and can be unticked.
  await expect(dialog.getByLabel('Lecture 3')).toBeChecked()
  await expect(dialog).toContainText('Your question came from Lecture 3')
  await both(page, '8-results-dialog')
  await dialog.getByTestId('topic-start').click()
  await expect(rows.first().getByTestId('topic-question-busy')).toBeVisible()
  await rows.first().scrollIntoViewIfNeeded()
  await both(page, '9-results-busy')

  // Leaving doesn't cancel it, and coming back shows it.
  const result = page.url()
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Modules' }).click()
  await page.getByRole('link', { name: /Automata/ }).first().click()
  await expect(page.getByTestId('topic-packs').getByRole('status')).toContainText('writing your topic explanation')
  await page.evaluate((u) => (location.href = u), result)
  const open = rows.first().getByRole('link', { name: 'Open topic pack' })
  await expect(open).toBeVisible({ timeout: 45_000 })
  // The other question has no pack of its own, and both buttons stay.
  await expect(rows.nth(1).getByRole('link', { name: 'Open topic pack' })).toHaveCount(0)
  await expect(rows.first().getByTestId('topic-from-question')).toBeVisible()
  await rows.first().scrollIntoViewIfNeeded()
  await both(page, '10-results-made')
  await open.click()
  await expect(page).toHaveURL(/#\/view\/topic\/\d+/)
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })

  await page.evaluate(() => (location.hash = '#/help'))
  await expect(page.getByRole('main')).toContainText('Create topic explanation')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})

/** The stand-in, but it runs out of usage on its closing words, after the pack is saved. */
function failingLate(env: { root: string }): string {
  const script = path.join(env.root, 'late.mjs')
  fs.writeFileSync(
    script,
    `#!/usr/bin/env node
import { spawn } from 'node:child_process'
const child = spawn(process.execPath, [${JSON.stringify(path.resolve(__dirname, '..', 'fake-claude-code.mjs'))}, ...process.argv.slice(2)], { stdio: ['pipe', 'pipe', 'inherit'] })
process.stdin.pipe(child.stdin)
let out = ''
child.stdout.on('data', (d) => (out += d))
child.on('close', () => {
  process.stdout.write(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'You have hit your usage limit.' }) + '\\n', () => process.exit(1))
})
`
  )
  fs.chmodSync(script, 0o755)
  if (process.platform !== 'win32') return script
  const cmd = path.join(env.root, 'late.cmd')
  fs.writeFileSync(cmd, `@node "${script}" %*\r\n`)
  return cmd
}

test('a pack saved before Claude failed is kept and offered', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: failingLate(env) })
  const { page } = r
  await setupDefault(page)
  await newModule(r, env.root)
  await page.getByTestId('topic-packs').getByTestId('topic-choose').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Topic').fill('Epsilon-NFAs')
  await dialog.getByTestId('topic-start').click()
  await expect(page).toHaveURL(/#\/view\/topic\/\d+/, { timeout: 45_000 })
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true', { timeout: 45_000 })
  await expect(page.getByTestId('sidebar-claude')).toHaveCount(0)
  expect(r.consoleErrors).toEqual([])
  await close(r)
})

test('waiting for Claude Desktop: one request at a time, and only its own pack is claimed', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  await setupDefault(page)
  await newModule(r, env.root)
  // As on a computer with Claude Desktop and no Claude Code. The test plays the part of saving.
  await r.app.evaluate(({ ipcMain }) => {
    const g = globalThis as unknown as { packs: unknown[] }
    g.packs = []
    const stub = (channel: string, data: () => unknown): void => {
      ipcMain.removeHandler(channel)
      ipcMain.handle(channel, () => ({ ok: true, data: data() }))
    }
    stub('claude:status', () => ({ codeInstalled: false, desktopInstalled: true }))
    stub('topicPacks:list', () => g.packs)
  })
  const add = (id: number, topic: string): Promise<void> =>
    r.app.evaluate(
      (_e, p) => {
        ;(globalThis as unknown as { packs: unknown[] }).packs.push(p)
      },
      { id, moduleId: 1, title: topic, topic, source: 'Claude', createdAt: `2026-12-28T10:00:0${id}.000Z`, slides: 9, examples: 1, questions: 2 }
    )
  const section = page.getByTestId('topic-packs')
  await section.getByTestId('topic-choose').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Topic').fill('  Epsilon   closure ')
  await dialog.getByTestId('topic-start').click()
  await expect(dialog).toContainText('The prompt is copied')
  await expect(dialog).toContainText('Epsilon closure')
  await dialog.getByRole('button', { name: 'Close' }).first().click()
  await expect(section.getByTestId('topic-choose')).toBeDisabled()

  // A pack on something else turning up, say from another computer, is not the answer.
  await add(1, 'Pumping lemma')
  await page.waitForTimeout(4500)
  await expect(page.getByTestId('topic-make-busy')).toContainText('Waiting for Claude')
  await expect(page).toHaveURL(/#\/modules\/\d+/)
  await page.getByRole('button', { name: 'Stop waiting' }).click()
  await expect(section.getByTestId('topic-choose')).toBeEnabled()

  await section.getByTestId('topic-choose').click()
  await dialog.getByLabel('Topic').fill('Epsilon closure')
  await dialog.getByTestId('topic-start').click()
  await dialog.getByRole('button', { name: 'Close' }).first().click()
  await add(2, 'Epsilon closure')
  await expect(page).toHaveURL(/#\/view\/topic\/2/, { timeout: 15_000 })
  await close(r)
})
