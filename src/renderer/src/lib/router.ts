import { useEffect, useState } from 'react'
import type { PackPart, ViewerTarget } from '../../../shared/types'

export type Route =
  | { name: 'dashboard' }
  | { name: 'modules' }
  | { name: 'module'; id: number }
  | { name: 'quiz'; id: number }
  | { name: 'attempt'; id: number }
  | { name: 'result'; id: number }
  | { name: 'history'; moduleId: number | null; quizId: number | null }
  | { name: 'help'; section: string | null }
  | { name: 'settings'; section?: string | null }
  /** The document viewer. `page` is 1-based; `find` is text to highlight. */
  | { name: 'view'; target: ViewerTarget; page: number | null; find: string | null }
  /** A study pack laid out for printing to PDF; opened only by a hidden window. */
  | { name: 'print'; id: number; part: PackPart }
  /** A topic pack's slides laid out for printing; opened only by a hidden window. */
  | { name: 'printTopic'; id: number }
  /** Between and after the rounds of a cram session, by any of its attempts. */
  | { name: 'cram'; attemptId: number }
  | { name: 'upload'; moduleId: number | null; materialIds?: number[]; quizId?: number | null; extend?: boolean }

export function parseHash(hash: string): Route {
  const h = hash.replace(/^#\/?/, '')
  const [pathPart, query = ''] = h.split('?')
  const parts = pathPart.split('/').filter(Boolean)
  const q = new URLSearchParams(query)
  const num = (v: string | null | undefined): number | null => {
    const n = Number(v)
    return v && Number.isInteger(n) && n > 0 ? n : null
  }
  switch (parts[0]) {
    case 'modules': {
      const id = num(parts[1])
      return id ? { name: 'module', id } : { name: 'modules' }
    }
    case 'quiz':
      return num(parts[1]) ? { name: 'quiz', id: num(parts[1]) as number } : { name: 'dashboard' }
    case 'attempt':
      return num(parts[1]) ? { name: 'attempt', id: num(parts[1]) as number } : { name: 'dashboard' }
    case 'result':
      return num(parts[1]) ? { name: 'result', id: num(parts[1]) as number } : { name: 'dashboard' }
    case 'history':
      return { name: 'history', moduleId: num(q.get('module')), quizId: num(q.get('quiz')) }
    case 'help':
      return { name: 'help', section: parts[1] ?? null }
    case 'settings':
      return { name: 'settings', section: parts[1] ?? null }
    case 'view': {
      const id = num(parts[2])
      if (!id) return { name: 'dashboard' }
      const target: ViewerTarget =
        parts[1] === 'pack' ? { kind: 'pack', id, part: q.get('part') === 'slides' ? 'slides' : 'report' } : { kind: parts[1] === 'topic' ? 'topic' : 'material', id }
      return { name: 'view', target, page: num(q.get('page')), find: q.get('find') }
    }
    case 'cram':
      return num(parts[1]) ? { name: 'cram', attemptId: num(parts[1]) as number } : { name: 'dashboard' }
    case 'print':
      return num(parts[1]) ? { name: 'print', id: num(parts[1]) as number, part: parts[2] === 'slides' ? 'slides' : 'report' } : { name: 'dashboard' }
    case 'print-topic':
      return num(parts[1]) ? { name: 'printTopic', id: num(parts[1]) as number } : { name: 'dashboard' }
    case 'upload':
      return {
        name: 'upload',
        moduleId: num(q.get('module')),
        materialIds: (q.get('materials') ?? '')
          .split(',')
          .map((x) => num(x))
          .filter((x): x is number => x !== null),
        quizId: num(q.get('quiz')),
        extend: q.get('extend') === '1'
      }
    default:
      return { name: 'dashboard' }
  }
}

export function href(r: Route): string {
  switch (r.name) {
    case 'dashboard':
      return '#/'
    case 'modules':
      return '#/modules'
    case 'module':
      return `#/modules/${r.id}`
    case 'quiz':
      return `#/quiz/${r.id}`
    case 'attempt':
      return `#/attempt/${r.id}`
    case 'result':
      return `#/result/${r.id}`
    case 'history': {
      const q = new URLSearchParams()
      if (r.moduleId) q.set('module', String(r.moduleId))
      if (r.quizId) q.set('quiz', String(r.quizId))
      const s = q.toString()
      return `#/history${s ? `?${s}` : ''}`
    }
    case 'help':
      return r.section ? `#/help/${r.section}` : '#/help'
    case 'settings':
      return r.section ? `#/settings/${r.section}` : '#/settings'
    case 'view': {
      const q = new URLSearchParams()
      if (r.target.kind === 'pack') q.set('part', r.target.part)
      if (r.page) q.set('page', String(r.page))
      if (r.find) q.set('find', r.find)
      const s = q.toString()
      return `#/view/${r.target.kind}/${r.target.id}${s ? `?${s}` : ''}`
    }
    case 'cram':
      return `#/cram/${r.attemptId}`
    case 'print':
      return `#/print/${r.id}/${r.part}`
    case 'printTopic':
      return `#/print-topic/${r.id}`
    case 'upload': {
      const q = new URLSearchParams()
      if (r.moduleId) q.set('module', String(r.moduleId))
      if (r.materialIds?.length) q.set('materials', r.materialIds.join(','))
      if (r.quizId) q.set('quiz', String(r.quizId))
      if (r.extend) q.set('extend', '1')
      const s = q.toString()
      return `#/upload${s ? `?${s}` : ''}`
    }
  }
}

export function go(r: Route, replace = false): void {
  const h = href(r)
  if (replace) history.replaceState(null, '', h)
  else location.hash = h
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'))
}

export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseHash(location.hash))
  useEffect(() => {
    const on = (): void => setRoute(parseHash(location.hash))
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return route
}
