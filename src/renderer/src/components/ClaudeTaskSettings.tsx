import { useState } from 'react'
import { CLAUDE_MODELS, CLAUDE_TASKS, MAX_INSTRUCTIONS } from '../../../shared/claudeTasks'
import type { ClaudeTaskKind, ClaudeTaskSettings as Settings } from '../../../shared/types'
import { api, errorMessage } from '../api'
import { ErrorNote, useLoad, useToast } from './ui'
import '../styles/claude-tasks.css'

const OTHER = 'other'

/** Settings: which model does each of Claude's tasks, and the student's own instructions for it. */
export function ClaudeTaskSettings() {
  const { data, error } = useLoad(() => api('claude:tasks'), [])
  return (
    <>
      <h3 className="settings-sub">Models and instructions</h3>
      <p className="small muted">
        Choose the model for each thing Claude does in Tally, and add your own instructions to its system prompt. Bigger models such as Opus use
        your Claude limit faster. The “latest” choices follow new models as Claude Code gets them. Models apply when Tally runs Claude Code; in Claude Desktop you choose the model there. Instructions apply to
        both, and to an AI key.
      </p>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {data ? (
        <ul className="claude-tasks" data-testid="claude-tasks">
          {CLAUDE_TASKS.map((t) => (
            <TaskRow key={t.kind} {...t} initial={data[t.kind]} />
          ))}
        </ul>
      ) : null}
    </>
  )
}

function TaskRow({ kind, label, where, example, initial }: { kind: ClaudeTaskKind; label: string; where: string; example: string; initial: Settings }) {
  const [saved, setSaved] = useState(initial)
  const [typing, setTyping] = useState(false)
  const [custom, setCustom] = useState(initial.model)
  const [text, setText] = useState(initial.instructions)
  const [open, setOpen] = useState(false)
  const toast = useToast()

  const save = async (change: Partial<Settings>): Promise<boolean> => {
    try {
      setSaved((await api('claude:setTask', { kind, ...change }))[kind])
      return true
    } catch (e) {
      toast(errorMessage(e), 'bad')
      return false
    }
  }
  const listed = saved.model === '' || CLAUDE_MODELS.some((m) => m.id === saved.model)
  const other = typing || !listed
  const changed = text.trim() !== saved.instructions

  return (
    <li className="claude-task" data-testid={`claude-task-${kind}`}>
      <div className="claude-task-head">
        <div className="claude-task-text">
          <p className="setting-name">{label}</p>
          <p className="muted small">{where}</p>
        </div>
        <select
          className="select"
          aria-label={`Model: ${label}`}
          value={other ? OTHER : saved.model}
          onChange={(e) => {
            const v = e.target.value
            setTyping(v === OTHER)
            if (v !== OTHER) void save({ model: v })
          }}
        >
          <option value="">Claude Code’s default</option>
          {CLAUDE_MODELS.map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
          <option value={OTHER}>Another model…</option>
        </select>
      </div>
      {other ? (
        <form
          className="claude-task-other"
          onSubmit={(e) => {
            e.preventDefault()
            void save({ model: custom }).then((ok) => ok && setTyping(false))
          }}
        >
          <input className="input" aria-label={`Model name: ${label}`} placeholder="A model’s name, or opus for the latest Opus" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <button type="submit" className="btn btn-secondary btn-sm" disabled={custom.trim() === saved.model}>
            Use this model
          </button>
        </form>
      ) : null}
      <button type="button" className="btn btn-ghost btn-sm claude-task-more" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Hide instructions' : saved.instructions ? 'Edit your instructions' : 'Add instructions'}
      </button>
      {!open && saved.instructions ? <p className="small muted claude-task-peek">{saved.instructions}</p> : null}
      {open ? (
        <div className="claude-task-own">
          <textarea
            className="input textarea"
            aria-label={`Instructions: ${label}`}
            rows={4}
            maxLength={MAX_INSTRUCTIONS}
            placeholder={example}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="row-wrap">
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={!changed}
              onClick={() =>
                void save({ instructions: text }).then((ok) => {
                  if (!ok) return
                  setOpen(false)
                  toast(text.trim() ? `Saved. Used the next time: ${label}.` : 'Instructions removed.', 'good')
                })
              }
            >
              Save
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setText(saved.instructions)
                setOpen(false)
              }}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}
    </li>
  )
}
