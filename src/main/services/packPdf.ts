import type { PackPart } from '../../shared/types'
import { UserError } from './rows'

/** STUB: the study pack work replaces this file. The viewer only relies on this signature. */
export async function packPdf(
  _id: number,
  _part: PackPart
): Promise<{ title: string; moduleId: number; moduleName: string; filename: string; pdf: Uint8Array }> {
  throw new UserError('This version of Tally cannot show study packs yet.')
}
