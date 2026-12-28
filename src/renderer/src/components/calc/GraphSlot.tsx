import type { ComponentType } from 'react'

export interface GraphProps {
  /** The graphing machine's own data: `Screen.plot`. */
  plot: unknown
  /** The screen's soft-key labels. Display draws them, under the plot. */
  soft?: string[]
}

function Placeholder() {
  return (
    <svg className="calc-graph-empty" viewBox="0 0 300 160" preserveAspectRatio="none" role="img" aria-label="Graph">
      <path d="M0 110H300M90 0V160" />
    </svg>
  )
}

/** The plot area of the graphing screen. It fills its box. */
export const GraphView: ComponentType<GraphProps> = Placeholder
