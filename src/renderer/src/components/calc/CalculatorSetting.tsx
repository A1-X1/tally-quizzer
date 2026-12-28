import { useEffect, useId, useState } from 'react'
import { CALC_MODELS, type CalcModel } from '../../../../shared/calc/types'
import { api, errorMessage } from '../../api'
import { Toggle, useToast } from '../ui'

type Choice = { on: boolean; model: CalcModel }

/** The calculator as last chosen, and how to change it. Null until it is known. */
export function useCalculatorChoice(): [Choice | null, (next: Choice) => void] {
  const [choice, setChoice] = useState<Choice | null>(null)
  const toast = useToast()
  useEffect(() => {
    api('settings:getCalculator')
      .then(setChoice)
      .catch(() => undefined)
  }, [])
  const change = (next: Choice): void => {
    setChoice(next)
    api('settings:setCalculator', next).catch((e: unknown) => toast(errorMessage(e), 'bad'))
  }
  return [choice, change]
}

export function CalculatorSetting({ choice, onChange }: { choice: Choice | null; onChange: (next: Choice) => void }) {
  const id = useId()
  const now = choice ?? { on: false, model: 'gcse' as const }
  return (
    <div className="calc-setting">
      <div data-testid="calculator-toggle">
        <Toggle checked={now.on} onChange={(on) => onChange({ ...now, on })} label="Calculator" description="On screen while you take the quiz. Drag it anywhere, or hide it to the side." />
      </div>
      {now.on ? (
        <div className="calc-setting-model">
          <label className="field-label" htmlFor={id}>
            Calculator model
          </label>
          <select id={id} className="input" value={now.model} onChange={(e) => onChange({ ...now, model: e.target.value as CalcModel })} data-testid="calculator-model">
            {CALC_MODELS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <p className="muted small">{CALC_MODELS.find((c) => c.id === now.model)?.description}</p>
        </div>
      ) : null}
    </div>
  )
}
