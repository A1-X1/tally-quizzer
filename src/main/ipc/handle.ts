import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import type { Channel, IpcEnvelope, Req, Res } from '../../shared/api'
import { UserError } from '../services/rows'
import { isTrustedUrl } from '../window'

export type Handler<C extends Channel> = (req: Req<C>, event: IpcMainInvokeEvent) => Res<C> | Promise<Res<C>>

/** Answer a channel: check the sender, validate the request, and turn errors into messages. */
export function handle<C extends Channel>(channel: C, schema: z.ZodType<Req<C>> | null, fn: Handler<C>): void {
  ipcMain.handle(channel, async (event, payload: unknown): Promise<IpcEnvelope<Res<C>>> => {
    if (!isTrustedUrl(event.senderFrame?.url ?? '')) {
      return { ok: false, error: 'Request rejected.' }
    }
    try {
      const req = (schema ? schema.parse(payload) : undefined) as Req<C>
      const data = await fn(req, event)
      return { ok: true, data }
    } catch (e) {
      if (e instanceof z.ZodError) {
        console.error(`[ipc] invalid payload for ${channel}:`, e.issues)
        return { ok: false, error: 'The request was not valid.' }
      }
      if (!(e instanceof UserError)) console.error(`[ipc] ${channel} failed:`, e)
      const message = e instanceof Error ? e.message : String(e)
      const code = e instanceof UserError ? e.code : 'ERROR'
      return { ok: false, error: `${code}::${message}` }
    }
  })
}
