import type { ComponentType } from 'react'
import { GraphScreen } from './GraphScreen'

export interface GraphProps {
  /** The graphing machine's own data: `Screen.plot`. */
  plot: unknown
  /** The screen's soft-key labels. Display draws them, under the plot. */
  soft?: string[]
}

/** The plot area of the graphing screen. It fills its box. */
export const GraphView: ComponentType<GraphProps> = GraphScreen
