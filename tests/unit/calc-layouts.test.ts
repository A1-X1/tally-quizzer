import { describe, expect, it } from 'vitest'
import { alevelLayout, gcseLayout } from '../../src/shared/calc/layouts'

describe.each([['gcse', gcseLayout], ['alevel', alevelLayout]])('%s layout', (_, layout) => {
  it('has unique ids and no two keys in one place', () => {
    expect(new Set(layout.map((k) => k.id)).size).toBe(layout.length)
    expect(new Set(layout.map((k) => `${k.row},${k.col}`)).size).toBe(layout.length)
  })
  it('fits a grid six wide and nine high', () => {
    for (const k of layout) {
      expect(k.col + (k.w ?? 1)).toBeLessThanOrEqual(6)
      expect(k.row + (k.h ?? 1)).toBeLessThanOrEqual(9)
    }
  })
  it('maps the computer keys, never Escape, each only once', () => {
    const keys = layout.flatMap((k) => k.keys ?? [])
    expect(new Set(keys).size).toBe(keys.length)
    expect(keys).not.toContain('Escape')
    for (const key of ['0', '7', '+', '-', '*', '/', '^', '(', ')', '.', 'Enter', '=', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowUp', 's', 'c', 't', 'x']) expect(keys).toContain(key)
    expect(layout.find((k) => k.keys?.includes('7'))!.name).toBe('7')
  })
  it('names no maker', () => {
    expect(JSON.stringify(layout)).not.toMatch(new RegExp(['cas' + 'io', 'class' + 'wiz', 'f' + 'x-', 'cg-?' + '50'].join('|'), 'i'))
  })
})
