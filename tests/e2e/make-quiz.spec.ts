import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// A whole quiz made to order from a module's page, then from New quiz. A stand-in plays Claude.
test('Make with Claude: choose the questions, materials and specifics, and the quiz arrives as a draft', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env), FAKE_CLAUDE_DELAY: '2500' })
  const { page } = r
  page.setDefaultTimeout(10_000)
  const shots = process.env.TALLY_SHOTS
  const shot = async (name: string): Promise<void> => {
    if (shots) await page.screenshot({ path: path.join(shots, `mq-${name}.png`) })
  }
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  const file = path.join(env.root, 'Lecture 3.md')
  fs.writeFileSync(file, '# Membranes\n\nOsmosis is the net movement of water across a partially permeable membrane, from high to low water potential.')
  const second = path.join(env.root, 'Lecture 4.md')
  fs.writeFileSync(second, 'Active transport uses ATP to move solutes across a membrane against their gradient.')
  await stubOpenDialog(r.app, second)
  await page.getByTestId('add-materials').click()
  await expect(page.getByTestId('materials').getByRole('link', { name: 'Lecture 4', exact: true })).toBeVisible()
  await stubOpenDialog(r.app, file)
  await page.getByTestId('add-materials').click()
  await expect(page.getByTestId('materials').getByRole('link', { name: 'Lecture 3', exact: true })).toBeVisible()

  // The button is there before the module has any quizzes.
  await page.getByTestId('make-quiz').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('make-quiz-start')).toBeDisabled()
  await dialog.getByLabel('What should it cover?').fill('Osmosis')
  // All of them can be ticked at once, even after ticking one.
  await dialog.getByLabel('Lecture 3').check()
  await dialog.getByRole('button', { name: 'Select all' }).click()
  await expect(dialog.getByLabel('Lecture 4')).toBeChecked()
  await expect(dialog.getByRole('button', { name: 'Select all' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Select none' }).click()
  await expect(dialog.getByLabel('Lecture 3')).not.toBeChecked()
  await dialog.getByRole('button', { name: 'Select all' }).click()
  await dialog.getByTestId('make-count').fill('7')
  await dialog.getByLabel(/Anything specific/).fill('Include a table to read from.')
  await shot('1-form')
  await dialog.getByTestId('make-quiz-start').click()
  await expect(dialog.getByTestId('make-quiz-start-busy')).toContainText('Claude is writing your quiz')
  await shot('2-writing')

  // Closing the form doesn't stop Claude, and opening it again shows the same run.
  await dialog.getByRole('button', { name: 'Close' }).last().click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.getByTestId('make-quiz').click()
  await expect(page.getByRole('dialog')).toContainText('Claude is still writing')
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).last().click()
  const drafts = page.getByTestId('drafts')
  await expect(drafts).toContainText('Osmosis', { timeout: 30_000 })
  await expect(drafts).toContainText('7 questions')
  await expect(drafts).toContainText('Lecture 3')
  await expect(drafts).toContainText('Lecture 4')
  await shot('3-draft')

  // The table and the drawing both show properly.
  await drafts.getByTestId('draft-review').click()
  const review = page.getByRole('dialog')
  await expect(review.locator('table').filter({ hasText: 'Water potential' })).toBeVisible()
  const img = review.locator('.question-image img').first()
  await img.scrollIntoViewIfNeeded()
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0)
  await shot('4-review')
  await page.keyboard.press('Escape')

  // The same form on New quiz, from a topic alone, stopped and then finished.
  await page.getByRole('link', { name: 'New quiz' }).last().click()
  await page.getByTestId('method-claude').click()
  const panel = page.getByTestId('make-with-claude')
  await panel.getByLabel('What should it cover?').fill('Enzymes')
  await panel.getByTestId('make-count').fill('99')
  await panel.getByTestId('make-count').blur()
  await expect(panel.getByTestId('make-count')).toHaveValue('40')
  await panel.getByTestId('make-count').fill('3')
  await panel.getByTestId('make-quiz-start').click()
  await panel.getByRole('button', { name: 'Stop' }).click()
  await expect(panel.getByTestId('make-quiz-start')).toBeEnabled()
  await expect(panel.getByLabel('What should it cover?')).toHaveValue('Enzymes')
  await panel.getByTestId('make-quiz-start').click()
  await expect(panel).toContainText('has 3 questions', { timeout: 30_000 })
  await shot('5-new-quiz')
  await panel.getByRole('link', { name: 'Go to the draft' }).click()
  await expect(page.getByTestId('drafts')).toContainText('Enzymes')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
