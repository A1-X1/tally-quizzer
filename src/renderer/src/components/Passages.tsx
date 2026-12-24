import type { DocMark, DocSelection, PassageQuizRequest } from '../../../shared/types'

/** Ask Claude about selected text, beside the page. `onSaved` gets the mark holding the answer. */
export function AskPanel(_p: { selection: DocSelection; label: string; onSaved: (m: DocMark) => void; onClose: () => void }) {
  return null
}

/** Make a draft quiz from selected text, a page or highlights. */
export function PassageQuizDialog(_p: { request: Omit<PassageQuizRequest, 'count'>; label: string; moduleId: number; onClose: () => void }) {
  return null
}
