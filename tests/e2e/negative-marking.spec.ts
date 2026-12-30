import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { blockedRequests, close, fakeClaude, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

// Make with Claude with negative marking and reused questions: chosen in the form, written by a
// stand-in for Claude, taken, and scored by the rules the form shows.
test('negative marking and reused questions, from the form to the results', async () => {
  const env = newEnv()
  const r = await launch(env, { TALLY_CLAUDE_CLI: fakeClaude(env) })
  const { page } = r
  page.setDefaultTimeout(10_000)
  const shots = process.env.TALLY_SHOTS
  const shot = async (name: string): Promise<void> => {
    if (!shots) return
    await page.waitForTimeout(350)
    await page.screenshot({ path: path.join(shots, `nm-${name}.png`) })
  }
  const dark = (on: boolean): Promise<void> => page.evaluate((d) => void (document.documentElement.dataset.theme = d ? 'dark' : 'light'), on)
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Science')
  await page.getByRole('button', { name: 'Create module' }).click()

  // With nothing in the module there is nothing to reuse.
  await page.getByTestId('make-quiz').click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('reuse-percent')).toBeDisabled()
  await expect(dialog.getByTestId('reuse-split')).toContainText('no question in this module to reuse yet')
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  // An older quiz to reuse from.
  await page.getByRole('link', { name: 'New quiz' }).last().click()
  await page.getByTestId('method-file').click()
  const csv = path.join(env.root, 'cells.csv')
  fs.writeFileSync(
    csv,
    [
      'question,option_a,option_b,option_c,type,correct,hint,topic',
      'Which of these are found in plant cells?,Cell wall,Chloroplast,Centriole,multi,A;B,Think of leaves.,Cells',
      'Which of these are found in animal cells?,Mitochondrion,Cell wall,Nucleus,multi,A;C,Think of your own cells.,Cells',
      'Which organelle makes proteins?,Ribosome,Nucleus,Vacuole,single,A,It is very small.,Cells'
    ].join('\n')
  )
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await expect(page.getByTestId('start-quiz')).toBeVisible()

  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('link', { name: /Science/ }).first().click()
  await page.getByTestId('make-quiz').click()
  await dialog.getByLabel('What should it cover?').fill('Primes and osmosis')
  await dialog.getByTestId('make-count').fill('4')
  await dialog.getByText('Multiple choice', { exact: true }).click()
  await expect(dialog.getByTestId('negative-rules')).toHaveCount(0)
  await expect(dialog.getByTestId('reuse-split')).toContainText('Every question is new.')
  await dialog.getByTestId('negative-marking').scrollIntoViewIfNeeded()
  await shot('1-off')
  await dialog.getByTestId('reuse-percent').fill('100')
  await expect(dialog.getByTestId('reuse-split')).toContainText('3 reused and 1 new.')
  await expect(dialog.getByTestId('reuse-split')).toContainText('only 3 multiple-choice questions')
  await dialog.getByTestId('reuse-percent').fill('40')
  await expect(dialog.getByTestId('reuse-split')).toContainText('2 reused and 2 new.')
  await dialog.getByTestId('negative-marking').click()
  await expect(dialog.getByTestId('negative-rules')).toContainText('never below 0')
  await dialog.getByTestId('negative-rules').scrollIntoViewIfNeeded()
  await shot('2-on')
  await dark(true)
  await shot('2-on-dark')
  await dark(false)
  // Written questions have no options to lose marks on, and the choice comes back afterwards.
  await dialog.getByText('Written', { exact: true }).click()
  await expect(dialog.getByTestId('negative-rules')).toHaveCount(0)
  await dialog.getByText('Multiple choice', { exact: true }).click()
  // Both are remembered for the next quiz.
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await page.getByTestId('make-quiz').click()
  await expect(dialog.getByTestId('reuse-percent')).toHaveValue('40')
  await expect(dialog.getByRole('switch', { name: 'Negative marking' })).toBeChecked()
  await dialog.getByLabel('What should it cover?').fill('Primes and osmosis')
  await dialog.getByTestId('make-count').fill('4')
  await dialog.getByText('Multiple choice', { exact: true }).click()
  await dialog.getByTestId('make-quiz-start').click()
  await expect(dialog).toContainText('has 4 questions', { timeout: 30_000 })
  await dialog.getByRole('link', { name: 'Go to the draft' }).click()
  const drafts = page.getByTestId('drafts')
  await expect(drafts).toContainText('4 questions')
  await drafts.getByTestId('draft-review').click()
  // Looking a draft over doesn't give the answers or marks away until asked.
  const sample = dialog.locator('.qpreview').first()
  await expect(sample).toContainText('Which of these are prime numbers?')
  await expect(sample).not.toContainText('+5')
  await expect(sample).not.toContainText('9 is 3 × 3')
  await expect(sample).not.toContainText('Primes have exactly two factors')
  await expect(sample.locator('.is-correct')).toHaveCount(0)
  await shot('3-draft')
  await dialog.getByRole('button', { name: 'Show answers' }).click()
  await expect(sample).toContainText('+5')
  await expect(sample.locator('.is-correct')).toHaveCount(2)
  await shot('3-draft-shown')
  await dialog.getByTestId('draft-add').click()
  await page.getByRole('link', { name: /Primes and osmosis/ }).first().click()
  await page.getByTestId('start-quiz').click()

  // Taking it: nothing gives the marks away. Two right ticks and a wrong one: 5 + 5 − 5.
  await expect(page.locator('.question-n')).toContainText('Question 1 of 4')
  for (const o of ['A', 'C', 'B']) await page.getByTestId(`option-${o}`).click()
  await expect(page.locator('main')).not.toContainText(/[−-](5|10)\b/)
  await shot('4-taking')
  await page.keyboard.press('Enter')
  // The right three and the trap: 10 − 10 is 0. Then one right tick, and only a wrong one.
  await expect(page.locator('.question-n')).toContainText('Question 2 of 4')
  for (const o of ['A', 'B', 'C', 'D']) await page.getByTestId(`option-${o}`).click()
  await page.keyboard.press('Enter')
  await expect(page.locator('.question-n')).toContainText('Question 3 of 4')
  await expect(page.locator('#q-prompt')).toContainText('found in plant cells')
  await page.getByTestId('option-A').click()
  await page.keyboard.press('Enter')
  await expect(page.locator('.question-n')).toContainText('Question 4 of 4')
  await page.getByTestId('option-B').click()
  await page.keyboard.press('Enter')
  await page.getByTestId('submit').click()

  // 5 + 0 + 5 + 0 of 40: a bad question takes nothing from the others.
  await expect(page.getByTestId('result-pct')).toContainText('25')
  const first = page.locator('.review-options').first()
  await expect(first).toContainText('+5')
  await expect(first).toContainText('−5')
  await expect(first).toContainText('−10 if ticked')
  await expect(first).toContainText('9 is 3 × 3')
  await expect(first).toContainText('a prime needs exactly two')
  await first.scrollIntoViewIfNeeded()
  await shot('5-results')
  await page.locator('.review-options').nth(1).scrollIntoViewIfNeeded()
  await shot('6-results-trap')

  expect(await blockedRequests(r.app)).toEqual([])
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
