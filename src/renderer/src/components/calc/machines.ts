// The calculator behind each model.
import { graphic } from '../../../../shared/calc/graphic'
import { alevelMachine, gcseMachine } from '../../../../shared/calc/scientific'
import type { CalcModel, Machine } from '../../../../shared/calc/types'

const machines: Record<CalcModel, Machine<unknown>> = {
  gcse: gcseMachine as Machine<unknown>,
  alevel: alevelMachine as Machine<unknown>,
  graphic: graphic as Machine<unknown>
}

export function machineFor(model: CalcModel): Machine<unknown> {
  return machines[model]
}
