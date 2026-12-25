import { api } from '../api'
import { dismissActivity, useClaudeActivity, useElapsed } from '../lib/claudeActivity'
import { Icon } from './Icon'
import '../styles/claude-progress.css'

/** How long the task in progress has taken. Not read out: it changes every second. */
export function ClaudeElapsed() {
  const a = useClaudeActivity()
  const time = useElapsed(a?.state === 'running' ? a.since : null)
  return time ? (
    <span className="claude-elapsed num" aria-hidden="true">
      {time}
    </span>
  ) : null
}

/** At the foot of the sidebar on every page: what Claude is working on, or why it couldn't. */
export function SidebarClaude() {
  const a = useClaudeActivity()
  if (!a) return null
  if (a.state === 'running') {
    return (
      <div className="sidebar-claude" role="status" data-testid="sidebar-claude">
        <span className="spinner" aria-hidden="true" />
        <a href={a.from} title="Go to where you started this">
          {a.label}
        </a>
        <ClaudeElapsed />
        <button type="button" className="icon-btn" onClick={() => void api('claude:cancelMark')} aria-label="Stop Claude" title="Stop">
          <Icon name="close" size={14} />
        </button>
      </div>
    )
  }
  return (
    <div className="sidebar-claude is-failed" role="status" data-testid="sidebar-claude">
      <Icon name="warning" size={16} />
      <a href={a.from}>{a.label} failed</a>
      <button type="button" className="icon-btn" onClick={dismissActivity} aria-label="Dismiss" title="Dismiss">
        <Icon name="close" size={14} />
      </button>
      <p>{a.message}</p>
    </div>
  )
}
