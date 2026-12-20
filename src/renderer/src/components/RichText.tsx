import { createContext, memo, useContext, useMemo, type ReactNode } from 'react'
import { resolveImage } from '../../../shared/assets'
import type { QuizAssets } from '../../../shared/types'
import { renderRich } from '../lib/markdown'

/** The images that came with the quiz being shown, so relative paths in its text resolve. */
const AssetsContext = createContext<QuizAssets | undefined>(undefined)

export function QuizAssetsProvider({ assets, children }: { assets: QuizAssets | undefined; children: ReactNode }) {
  return <AssetsContext.Provider value={assets}>{children}</AssetsContext.Provider>
}

/**
 * Renders untrusted quiz text: Markdown (with raw HTML shown as text) and LaTeX through KaTeX.
 * `large` sets inline maths at full size (\\displaystyle), so fractions, sums and integrals in
 * questions and options are as readable as the text around them.
 *
 * Text that is a single paragraph renders inline in a span; text with tables, lists, code
 * blocks or several paragraphs renders as a block.
 */
export const RichText = memo(function RichText({ text, className, large = false }: { text: string; className?: string; large?: boolean }) {
  const assets = useContext(AssetsContext)
  const out = useMemo(() => renderRich(text, { assets, large }), [text, assets, large])
  const cls = ['rich', large ? 'rich-large' : '', out.block ? 'rich-block' : '', className ?? ''].filter(Boolean).join(' ')
  return out.block ? <div className={cls} dangerouslySetInnerHTML={{ __html: out.html }} /> : <span className={cls} dangerouslySetInnerHTML={{ __html: out.html }} />
})

/** A question's image (the image column), shown above its text. */
export function QuestionImage({ src, alt = '' }: { src: string | null | undefined; alt?: string }) {
  const assets = useContext(AssetsContext)
  if (!src) return null
  const url = resolveImage(src, assets)
  return (
    <figure className="question-image">
      {url ? <img src={url} alt={alt} loading="lazy" decoding="async" /> : <span className="rich-img-missing">[image not available]</span>}
    </figure>
  )
}
