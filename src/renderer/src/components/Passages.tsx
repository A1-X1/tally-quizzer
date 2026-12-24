import type { DocMark, DocSelection } from '../../../shared/types'

/** Ask Claude about selected text, beside the page. `onSaved` gets the mark holding the answer. */
export function AskPanel(_p: { selection: DocSelection; label: string; onSaved: (m: DocMark) => void; onClose: () => void }) {
  return null
}

export { PassageQuizDialog } from './PassageQuizDialog'
