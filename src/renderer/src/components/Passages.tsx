import type { PassageQuizRequest } from '../../../shared/types'

export { AskPanel } from './AskPanel'

/** Make a draft quiz from selected text, a page or highlights. */
export function PassageQuizDialog(_p: { request: Omit<PassageQuizRequest, 'count'>; label: string; moduleId: number; onClose: () => void }) {
  return null
}
