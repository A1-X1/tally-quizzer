import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// The night before an exam: read and mark a lecture, ask about it, have a quiz made from it, find
// things with search, cram with "I don't know" and hints, and see what is left. A stand-in plays Claude.
test('last-minute revision: notes, questions to Claude, a page quiz, search, cram, hints, topic map and exam date', async () => {
  const env = newEnv()
  const cli = fakeClaude(env)
  const r = await launch(env, { TALLY_CLAUDE_CLI: cli })
  const { page } = r
  page.setDefaultTimeout(8000)
  const shots = process.env.TALLY_SHOTS
  const shot = async (name: string): Promise<void> => {
    if (shots) await page.screenshot({ path: path.join(shots, `lm-${name}.png`) })
  }
  await setupDefault(page)

  const pdf = await r.app.evaluate(async ({ BrowserWindow }) => {
    const w = new BrowserWindow({ show: false })
    const body = ['Membranes keep a cell apart from its surroundings.', 'Osmosis is the net movement of water.']
      .map((t, i) => `<section style="break-after:page"><h1>Slide ${i + 1}</h1><p>${t}</p></section>`)
      .join('')
    await w.loadURL(`data:text/html,${encodeURIComponent(body)}`)
    const b = await w.webContents.printToPDF({})
    w.destroy()
    return b.toString('base64')
  })
  const file = path.join(env.root, 'Lecture 3.pdf')
  fs.writeFileSync(file, Buffer.from(pdf, 'base64'))

  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  await stubOpenDialog(r.app, file)
  await page.getByTestId('add-materials').click()
  await page.getByTestId('materials').getByRole('link', { name: 'Lecture 3', exact: true }).click()
  await expect(page.getByTestId('pdf-viewer')).toHaveAttribute('data-ready', 'true')
  const line = page.locator('.textLayer span').filter({ hasText: 'Membranes keep a cell apart' }).first()
  await expect(line).toBeVisible()

  // Highlight a sentence, with a note.
  const select = async (): Promise<void> => {
    await line.click({ clickCount: 3 })
    await expect(page.getByTestId('mark-menu')).toBeVisible()
  }
  await select()
  await shot('1-menu')
  await page.getByTestId('mark-note').click()
  await page.getByTestId('hl-editor').getByRole('textbox').fill('Ask in the seminar')
  await page.getByTestId('mark-done').click()

  // Ask Claude about it; the answer is kept with the notes.
  await select()
  await page.getByTestId('mark-ask').click()
  await page.getByTestId('ask-panel').getByRole('button', { name: /^Explain this/ }).click()
  await expect(page.getByTestId('ask-answer')).toContainText('In short', { timeout: 30_000 })
  await shot('2-ask')
  await page.getByTestId('ask-close').click()
  await page.getByRole('radio', { name: 'Notes' }).click()
  await expect(page.getByTestId('notes-list')).toContainText('Ask in the seminar')
  await expect(page.getByTestId('notes-list')).toContainText('Membranes keep a cell apart')
  await shot('3-notes')

  // A quiz on this page, waiting in the module as a draft.
  await page.getByTestId('quiz-page').click()
  await page.getByTestId('page-quiz-count').fill('10')
  await page.getByRole('dialog').getByRole('button', { name: 'Write the quiz' }).click()
  await page.getByTestId('page-quiz-open').click({ timeout: 45_000 })
  await expect(page.getByRole('heading', { level: 1, name: 'Biology' })).toBeVisible()
  await expect(page.getByTestId('drafts')).toContainText('Lecture 3, page 1')
  await page.getByTestId('draft-review').click()
  await page.getByTestId('draft-add').click()
  await page.locator('.quiz-card').filter({ hasText: 'Lecture 3, page 1' }).click()

  // Hints are chosen where a quiz starts, and stay out of sight until then.
  const hints = page.getByRole('switch', { name: 'Show hints' })
  await expect(hints).not.toBeChecked()
  await shot('0-quiz-page')
  await page.getByTestId('start-quiz').click()
  await expect(page.getByTestId('unsure')).toBeVisible()
  await expect(page.getByTestId('show-hint')).toHaveCount(0)

  // Search is off during a quiz, and works everywhere else.
  await page.keyboard.press('ControlOrMeta+k')
  await expect(page.getByTestId('search')).toHaveCount(0)
  await page.evaluate(() => (location.hash = '#/settings'))
  await expect(page.getByTestId('claude-settings')).toBeVisible()
  await expect(hints).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByTestId('search-input').fill('seminar')
  await expect(page.getByTestId('search-hit').first()).toContainText('Ask in the seminar')
  await page.getByTestId('search-input').fill('biology')
  await expect(page.getByTestId('search-hit').first()).toContainText('Biology')
  await shot('4-search')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1, name: 'Biology' })).toBeVisible()

  // An exam date.
  const soon = new Date()
  soon.setDate(soon.getDate() + 3)
  const iso = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, '0')}-${String(soon.getDate()).padStart(2, '0')}`
  await page.getByTestId('edit-exam').click()
  await page.getByTestId('exam-panel').locator('input[type=date]').fill(iso)
  await page.getByTestId('exam-panel').getByRole('button', { name: 'Save' }).click()
  await expect(page.getByTestId('exam-days')).toHaveText('3 days left')
  await expect(page.getByTestId('exam-to-go')).toContainText('10')

  // Cram: not knowing one brings it back, first thing next round.
  await page.getByTestId('cram').click()
  const cramHints = page.getByRole('dialog').getByRole('switch', { name: 'Show hints' })
  await expect(cramHints).not.toBeChecked()
  await page.getByRole('dialog').getByText('Show hints').click()
  await expect(cramHints).toBeChecked()
  await shot('0-cram-dialog')
  await page.getByTestId('cram-15').click()
  await expect(page.getByTestId('show-hint')).toBeVisible()
  await page.getByTestId('show-hint').click()
  await expect(page.getByTestId('hint')).toContainText('Think back')
  const unknown = (await page.locator('#q-prompt').first().innerText()).trim()
  await page.keyboard.press('?')
  await expect(page.getByTestId('unsure')).toHaveCount(0)
  await shot('5-cram')
  for (let i = 0; i < 7; i++) {
    await page.getByTestId('next').click()
    await expect(page.locator('.question-n')).toHaveText(new RegExp(`Question ${i + 2} of 8`))
    await page.keyboard.press('a')
    await page.getByRole('button', { name: 'Check answer' }).click()
    await expect(page.getByTestId('unsure')).toHaveCount(0)
  }
  await page.getByRole('button', { name: 'Finish round' }).click()
  await expect(page.getByTestId('cram-page')).toHaveAttribute('data-state', 'between')
  await expect(page.getByTestId('cram-weak')).toContainText(unknown)
  await shot('6-between')
  await page.getByTestId('cram-next').click()
  await expect(page.locator('.question-n')).toContainText('Question 1 of')
  await expect(page.locator('#q-prompt').first()).toContainText(unknown)

  // What is left to learn, topic by topic, and on the dashboard.
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('link', { name: /Biology/ }).first().click()
  const tile = page.getByTestId('topic-tile')
  await expect(tile).toHaveCount(1)
  await expect(tile).toContainText('Reading')
  await expect(tile).toContainText('0 of 10 secure')
  await tile.scrollIntoViewIfNeeded()
  await shot('7-module')
  await page.evaluate(() => (location.hash = '#/'))
  await expect(page.getByTestId('exam-list')).toContainText('Biology')
  await shot('8-dashboard')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
