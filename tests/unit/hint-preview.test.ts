import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { QuestionPreview } from '../../src/renderer/src/components/QuestionView'
import type { ParsedQuestion } from '../../src/shared/types'

it('a preview holds back the hint until the setting is known to be on', () => {
  const q = { row: 2, prompt: 'Which?', type: 'single', marks: 1, explanation: 'Because.', topic: null, hint: 'SECRET', options: [] } as unknown as ParsedQuestion
  const html = renderToStaticMarkup(createElement(QuestionPreview, { q }))
  expect(html).toContain('Because.')
  expect(html).not.toContain('SECRET')
})
