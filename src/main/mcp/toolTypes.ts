import type { z } from 'zod'
import type { DB } from '../db/connection'
import type { McpPermissions } from '../../shared/types'

export interface ToolContext {
  db: DB
  dataDir: string
  /** Name of the connected Claude app, recorded as the author of drafts. */
  client: string
}

export interface ToolDef {
  name: string
  title: string
  description: string
  input: z.ZodObject
  /** The permission this tool needs, or null when it is always allowed. */
  needs: keyof McpPermissions | null
  readOnly: boolean
  run: (ctx: ToolContext, args: Record<string, unknown>) => unknown
}

export class ToolError extends Error {}
