import { expect, test, type Page } from '@playwright/test'
import fs from 'node:fs'
import path from 'node:path'
import { close, launch, newEnv, setupDefault, stubOpenDialog, type Running } from './harness'

async function quizWithSums(r: Running, root: string): Promise<void> {
  const { page } = r
  await setupDefault(page)
  await page.evaluate(() => (location.hash = '#/modules'))
  await page.getByRole('button', { name: 'New module' }).first().click()
  await page.getByLabel('Name').fill('Maths')
  await page.getByRole('button', { name: 'Create module' }).click()
  const csv = path.join(root, 'sums.csv')
  fs.writeFileSync(
    csv,
    [
      'question,option_a,option_b,option_c,option_d,type,correct,marks,model_answer,mark_scheme',
      'What is $2 + 3$?,4,5,6,7,single,B,1,,',
      'Explain why $0$ is even.,,,,,written,,2,It is twice zero.,[1] Defines even; [1] Shows that 0 fits'
    ].join('\n')
  )
  await page.getByRole('link', { name: 'New quiz' }).first().click()
  await page.getByTestId('method-file').click()
  await stubOpenDialog(r.app, csv)
  await page.getByTestId('choose-csv').click()
  await page.getByTestId('save-import').click()
  await page.getByTestId('start-quiz').waitFor()
}

const viewport = (page: Page) => page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }))

async function expectOnScreen(page: Page): Promise<void> {
  const calc = page.getByTestId('calculator')
  await expect
    .poll(async () => {
      const box = (await calc.boundingBox())!
      const view = await viewport(page)
      return box.x >= -1 && box.y >= 63 && box.x + box.width <= view.width + 1 && box.y + box.height <= view.height + 1
    })
    .toBe(true)
}

test('the calculator is chosen on the setup page, floats over the quiz and keeps its keys to itself', async () => {
  const env = newEnv()
  const r = await launch(env)
  const { page } = r
  page.setDefaultTimeout(8000)
  await quizWithSums(r, env.root)

  // Off by default; the choice and the model are remembered.
  const toggle = page.getByTestId('calculator-toggle')
  await expect(toggle.getByRole('switch')).not.toBeChecked()
  await expect(page.getByTestId('calculator-model')).toHaveCount(0)
  await toggle.getByText('Calculator', { exact: true }).click()
  await page.getByTestId('calculator-model').selectOption('alevel')
  await page.getByTestId('calculator-model').selectOption('gcse')
  await page.getByRole('link', { name: 'Maths' }).first().click()
  await page.goBack()
  await expect(toggle.getByRole('switch')).toBeChecked()
  await expect(page.getByTestId('calculator-model')).toHaveValue('gcse')
  await page.getByTestId('start-quiz').click()

  const calc = page.getByTestId('calculator')
  const spoken = page.getByTestId('calc-spoken')
  const number = page.locator('.question-n')
  await expect(calc).toBeVisible()
  await expectOnScreen(page)

  // It opens at the bottom right, beside the question rather than on it.
  const opened = (await calc.boundingBox())!
  const view = await viewport(page)
  expect(view.width - (opened.x + opened.width)).toBeLessThan(20)
  expect(view.height - (opened.y + opened.height)).toBeLessThan(20)
  const option = (await page.getByTestId('option-D').boundingBox())!
  expect(option.x + option.width).toBeLessThanOrEqual(opened.x)

  // Typing in it works the calculator, and never answers, flags or moves the quiz.
  await calc.getByTestId('calc-screen').click()
  await page.keyboard.type('2+3')
  await page.keyboard.press('Enter')
  await expect(spoken).toHaveText('5')
  for (const key of ['b', 'f', '?', 'ArrowRight']) await page.keyboard.press(key)
  // The arrow has reopened the working, as it does on a real one.
  await page.keyboard.press('Enter')
  await expect(spoken).toHaveText('5')
  await expect(number).toHaveText('Question 1 of 2')
  for (const l of 'ABCD') await expect(page.getByTestId(`option-${l}`)).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByRole('button', { name: 'Flag to review' })).toHaveAttribute('aria-pressed', 'false')

  // Escape gives the keys back to the quiz.
  await page.keyboard.press('Escape')
  await expect(calc).not.toBeFocused()
  await page.keyboard.press('1')
  await expect(page.locator('.opt[aria-checked="true"]')).toHaveCount(1)

  // Dragged by its top edge, and never off the screen.
  const head = page.getByTestId('calc-head')
  const dragTo = async (x: number, y: number): Promise<void> => {
    const box = (await head.boundingBox())!
    await page.mouse.move(box.x + 60, box.y + box.height / 2)
    await page.mouse.down()
    await page.mouse.move(x, y, { steps: 5 })
    await page.mouse.up()
  }
  await dragTo(360, 140)
  const moved = (await calc.boundingBox())!
  expect(Math.abs(moved.x - 300)).toBeLessThan(3)
  await dragTo(-400, -400)
  await expectOnScreen(page)
  await dragTo(4000, 4000)
  await expectOnScreen(page)
  await head.getByRole('button', { name: /Move calculator/ }).focus()
  const before = (await calc.boundingBox())!
  await page.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await calc.boundingBox())!.x).toBeLessThan(before.x)
  await expect(number).toHaveText('Question 1 of 2')
  await calc.getByRole('button', { name: 'Large size' }).click()
  await expectOnScreen(page)
  await r.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(900, 620))
  await expect.poll(async () => (await viewport(page)).width).toBeLessThan(950)
  await expectOnScreen(page)
  await calc.getByRole('button', { name: 'Normal size' }).click()

  // Hidden to the side and brought back to where it was, with its working.
  const at = (await calc.boundingBox())!
  await calc.getByRole('button', { name: 'Hide' }).click()
  // The keyboard is the quiz's again: Enter mustn't bring the calculator back.
  await expect(page.getByTestId('calc-tab')).toBeVisible()
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('BODY')
  await expect(calc).toBeHidden()
  await page.getByTestId('next').click()
  await expect(number).toHaveText('Question 2 of 2')
  await page.getByTestId('calc-tab').click()
  await expect(calc).toBeVisible()
  await expect.poll(async () => Math.round((await calc.boundingBox())!.x)).toBe(Math.round(at.x))
  await expect(spoken).toHaveText('5')

  // A written answer keeps its typing, also while the keys are clicked.
  const box = page.getByTestId('written-input')
  await box.click()
  await page.keyboard.type('7+1=')
  await expect(box).toHaveValue('7+1=')
  await expect(spoken).toHaveText('5')
  await calc.getByRole('button', { name: '7', exact: true }).click()
  await expect(box).toBeFocused()

  // Put away while paused, and there on the review page. (Moved off the Next button first.)
  await dragTo(0, 0)
  await page.getByTestId('pause').click()
  await expect(calc).toBeHidden()
  await page.getByTestId('resume').click()
  await expect(calc).toBeVisible()
  await page.getByTestId('next').click()
  await expect(page.getByTestId('submit')).toBeVisible()
  await expect(calc).toBeVisible()

  expect(r.consoleErrors).toEqual([])
  await close(r)
})
