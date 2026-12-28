// The GCSE and A Level calculators.

import { alevelLayout, gcseLayout, GRID } from './layouts'
import { press } from './scientific/press'
import { screen } from './scientific/screen'
import { initialState, type Model, type State } from './scientific/state'
import type { Machine } from './types'

export type { State as ScientificState } from './scientific/state'

const machine = (model: Model, layout: Machine<State>['layout']): Machine<State> => ({
  model,
  layout,
  grid: GRID,
  init: initialState,
  press: (s, key) => press(s, model, key),
  screen: (s) => screen(s, model)
})

export const gcseMachine = machine('gcse', gcseLayout)
export const alevelMachine = machine('alevel', alevelLayout)
