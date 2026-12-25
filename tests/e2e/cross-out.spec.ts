import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

test('crossing out options is only a visual aid: it stays put, and never changes an answer or a score', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  page.setDefaultTimeout(8000)
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Biology')
  await page.getByRole('button', { name: 'Create module' }).click()
  const csv = path.join(env.root, 'cells.csv')
  fs.writeFileSync(
    csv,
    [
      'question,option_a,option_b,option_c,option_d,type,correct,marks',
      'What is osmosis the movement of?,Water,Salt,Sugar,Protein,single,A,2',
      'Which of these are organelles?,Nucleus,Mitochondrion,Glucose,Water,multi,A;B,2'
    ].join('\n')
  )
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').click()

  const option = (l: string) => page.getByTestId(`option-${l}`)
  const cross = (l: string) => page.getByTestId(`cross-${l}`)
  const letterOf = async (text: string): Promise<string> => {
    for (const l of 'ABCD') if ((await option(l).innerText()).includes(text)) return l
    throw new Error(`No option says ${text}`)
  }
  const water = await letterOf('Water')
  const salt = await letterOf('Salt')
  const sugar = await letterOf('Sugar')

  // The button crosses an option out without choosing it, and brings it back.
  await cross(salt).click()
  await expect(cross(salt)).toHaveAttribute('aria-pressed', 'true')
  await expect(option(salt)).toHaveAccessibleName(/crossed out/)
  await expect(option(salt)).toHaveAttribute('aria-checked', 'false')
  await cross(salt).click()
  await expect(cross(salt)).toHaveAttribute('aria-pressed', 'false')
  await cross(salt).click()

  // Shift and the option's number do the same; the number alone still chooses.
  await page.keyboard.press(`Shift+Digit${'ABCD'.indexOf(sugar) + 1}`)
  await expect(cross(sugar)).toHaveAttribute('aria-pressed', 'true')
  await expect(option(sugar)).toHaveAttribute('aria-checked', 'false')

  // Choosing a crossed-out option brings it back. A chosen one can't be crossed out.
  await option(sugar).click()
  await expect(option(sugar)).toHaveAttribute('aria-checked', 'true')
  await expect(cross(sugar)).toHaveAttribute('aria-pressed', 'false')
  await expect(cross(sugar)).toBeDisabled()
  await option(water).click()
  await cross(sugar).click()

  // Kept between questions, and after leaving the attempt and coming back.
  await page.keyboard.press('ArrowRight')
  await expect(page.locator('.question-n')).toHaveText(/^Question 2 of 2$/)
  for (const l of 'ABCD') await expect(cross(l)).toHaveAttribute('aria-pressed', 'false')
  await page.reload()
  await expect(page.locator('.question-n')).toBeVisible()
  while (!/^Question 1 /.test(await page.locator('.question-n').innerText())) await page.keyboard.press('ArrowLeft')
  await expect(cross(salt)).toHaveAttribute('aria-pressed', 'true')
  await expect(cross(sugar)).toHaveAttribute('aria-pressed', 'true')
  await expect(option(water)).toHaveAttribute('aria-checked', 'true')

  // Crossing out right answers costs nothing: only what was ticked counts.
  await page.keyboard.press('ArrowRight')
  const nucleus = await letterOf('Nucleus')
  await cross(nucleus).click()
  await option(await letterOf('Mitochondrion')).click()
  await option(nucleus).click()
  await page.keyboard.press('ArrowRight')
  await page.getByTestId('submit').click()
  await expect(page.getByTestId('result-pct')).toContainText('100')
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
