import { useState } from 'react'
import type { AiStatus } from '../../../shared/types'
import { api } from '../api'
import { AiConnection, ChatGuides } from '../components/AiSetup'
import { ClaudeButton, ConnectClaudeDialog, isConnected, useClaudeStatus } from '../components/Claude'
import { Icon } from '../components/Icon'
import { SyncDialogs, SyncFirstRun } from '../components/Sync'

type Path = 'claude' | 'chat' | 'ai'

/** Shown once, after the data folder is chosen: sync with another computer, then how to make quizzes. */
export function Onboarding({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState<'sync' | 'ai'>('sync')
  if (step === 'sync') {
    return (
      <>
        <SyncDialogs />
        <div className="onboarding" data-testid="onboarding">
          <div className="onboarding-hero">
            <p className="eyebrow">Step 2 of 3</p>
            <h1 className="welcome-title onboarding-title">
              Pick up where
              <br />
              <span className="hl">you left off.</span>
            </h1>
            <p className="welcome-lede">
              If you study on more than one computer, Tally can keep your modules, quizzes and progress the same on each.
            </p>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={async () => {
                await api('onboarding:done')
                onDone()
              }}
              data-testid="skip-onboarding"
            >
              Skip for now <Icon name="arrowRight" size={16} />
            </button>
          </div>
          <div className="onboarding-options">
            <SyncFirstRun onNext={() => setStep('ai')} />
          </div>
        </div>
      </>
    )
  }
  return <OnboardingAi onDone={onDone} />
}

/**
 * How the user wants to make quizzes. In order of
 * preference: connect Claude, paste a prompt into an AI chat, or add an OpenRouter key.
 */
function OnboardingAi({ onDone }: { onDone: () => void }) {
  const [path, setPath] = useState<Path | null>('claude')
  const [status, setStatus] = useState<AiStatus | null>(null)
  const [connecting, setConnecting] = useState(false)
  const claude = useClaudeStatus(connecting)
  const connected = isConnected(claude.status)
  const finish = async (): Promise<void> => {
    await api('onboarding:done')
    onDone()
  }
  const card = (p: Path, title: string, body: string, tag?: string) => (
    <button
      type="button"
      className={path === p ? 'path-card is-on' : 'path-card'}
      onClick={() => setPath(path === p ? null : p)}
      aria-expanded={path === p}
      data-testid={`path-${p}`}
    >
      {tag ? <span className="path-tag">{tag}</span> : null}
      <span className="path-title">{title}</span>
      <span className="path-body">{body}</span>
    </button>
  )
  return (
    <div className="onboarding" data-testid="onboarding">
      <div className="onboarding-hero">
        <p className="eyebrow">Step 3 of 3</p>
        <h1 className="welcome-title onboarding-title">
          Quizzes from
          <br />
          <span className="hl">your notes.</span>
        </h1>
        <p className="welcome-lede">
          Tally can write a quiz from a topic and your lecture slides, notes or PDFs, and mark written answers against a
          mark scheme. Connect Claude, or use the AI chat you already have.
        </p>
        <button type="button" className="btn btn-ghost" onClick={finish} data-testid="skip-onboarding">
          Skip for now <Icon name="arrowRight" size={16} />
        </button>
      </div>

      <div className="onboarding-options">
        {card(
          'claude',
          'Connect Tally to Claude',
          'Use Claude Desktop or Claude Code with your Claude plan, no key needed. Claude reads your notes, writes quizzes into Tally for you to review, and marks written answers.',
          'Recommended'
        )}
        {path === 'claude' ? (
          <div className="path-panel">
            {connected ? (
              <p className="row-wrap" data-testid="claude-connected">
                <Icon name="check" size={16} /> Claude is connected. Ask it to make a quiz from a module, or press Mark with
                Claude on a result.
              </p>
            ) : (
              <>
                <p className="muted small">
                  Tally adds itself to Claude Desktop, or gives you one command for Claude Code. You choose what Claude may
                  read and change in Settings → Claude.
                </p>
                <ClaudeButton onClick={() => setConnecting(true)} disabled={!claude.status?.available} testId="onboarding-connect-claude">
                  Connect to Claude
                </ClaudeButton>
              </>
            )}
          </div>
        ) : null}

        {card(
          'chat',
          'Paste a prompt into Claude, ChatGPT or Gemini',
          'No key needed. Paste Tally’s prompt into the AI chat you already use, save its answer as a CSV file and import it.'
        )}
        {path === 'chat' ? (
          <div className="path-panel">
            <ChatGuides />
          </div>
        ) : null}

        {card(
          'ai',
          'Use an OpenRouter key',
          'Add a key once, and Tally writes, checks and marks quizzes itself. Free models are available.'
        )}
        {path === 'ai' ? (
          <div className="path-panel">
            <AiConnection onChange={setStatus} />
          </div>
        ) : null}

        <div className="onboarding-foot">
          <button type="button" className="btn btn-primary btn-lg" onClick={finish} data-testid="finish-onboarding">
            {status?.configured || connected ? 'Start using Tally' : 'Continue'} <Icon name="arrowRight" size={18} />
          </button>
          <p className="faint small">You can change this any time in Settings and Help.</p>
        </div>
      </div>
      <ConnectClaudeDialog
        open={connecting}
        onClose={() => {
          setConnecting(false)
          claude.reload()
        }}
        onChanged={claude.reload}
      />
    </div>
  )
}
