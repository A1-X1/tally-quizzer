import { expect, test } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, launch, newEnv, setupDefault, stubOpenDialog } from './harness'

const CSV =
  "question,option_a,option_b,option_c,type,correct,items,hint\nMatch each formula to what it simplifies to in Quine's method.,$\\neg A$,$1$,$A$,match,1:C;2:A;3:B,$1 \\to A$;$A \\to 0$;$0 \\to A$,Try both values."

test('a matching question draws maths in its menus, by mouse and by keyboard', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  page.setDefaultTimeout(10_000)
  const shots = process.env.TALLY_SHOTS
  if (shots) {
    const cdp = await page.context().newCDPSession(page)
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 860, deviceScaleFactor: 2, mobile: false })
    await page.emulateMedia({ colorScheme: 'dark' })
  }
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Logic')
  await page.getByRole('button', { name: 'Create module' }).click()
  await page.getByRole('link', { name: 'New quiz' }).last().click()
  await page.getByTestId('method-file').click()
  const file = path.join(env.root, 'Quine.csv')
  fs.writeFileSync(file, CSV)
  await stubOpenDialog(r.app, file)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').click()

  const menu = (n: number) => page.getByTestId(`match-${n}`)
  const options = page.getByRole('option')
  await menu(1).click()
  await expect(options).toHaveCount(4)
  await expect(options.nth(1).locator('.katex')).toBeVisible()
  if (shots) await page.screenshot({ path: path.join(shots, 'mt-1-open.png') })
  await options.nth(3).click()
  await expect(options).toHaveCount(0)
  await expect(menu(1).locator('.katex')).toBeVisible()
  await expect(menu(1).locator('strong')).toHaveText('C')

  // Arrows and Enter work the menu without moving to the next question.
  await menu(2).focus()
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(menu(2).locator('strong')).toHaveText('A')
  // A letter picks straight away, Escape closes, and clicking elsewhere does too.
  await menu(3).focus()
  await page.keyboard.press('b')
  await expect(menu(3).locator('strong')).toHaveText('B')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(options).toHaveCount(0)
  await menu(3).click()
  await expect(options.first()).toBeInViewport()
  await expect(options.last()).toBeInViewport()
  await page.locator('.question-n').click()
  await expect(options).toHaveCount(0)
  await expect(page.locator('.question-n')).toContainText('Question 1 of 1')
  await expect(page.locator('.take-save')).toHaveText('Saved')
  if (shots) await page.screenshot({ path: path.join(shots, 'mt-2-chosen.png') })
  // Clearing one again.
  await menu(3).click()
  await options.first().click()
  await expect(menu(3)).toHaveText('Choose…')
  expect(r.consoleErrors).toEqual([])
  await close(r)
})
