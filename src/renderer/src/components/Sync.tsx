import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { SyncCopy, SyncSide, SyncStatus } from '../../../shared/types'
import { api, errorMessage, platform } from '../api'
import { fmtAgo, fmtSize, plural } from '../lib/format'
import { go, useRoute } from '../lib/router'
import { GoogleLogo } from './Brand'
import { Icon } from './Icon'
import { Dialog, ErrorNote, Toggle, useToast } from './ui'

// ---------------------------------------------------------------------------
// Status, shared by the sidebar, Settings and the dialogs

const SyncCtx = createContext<{
  status: SyncStatus | null
  set: (s: SyncStatus) => void
  ask: () => void
  asking: boolean
  dismiss: () => void
}>({
  status: null,
  set: () => undefined,
  ask: () => undefined,
  asking: false,
  dismiss: () => undefined
})

export const useSync = () => useContext(SyncCtx)

export function SyncProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [dismissed, setDismissed] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    api('sync:status')
      .then((s) => live && setStatus(s))
      .catch(() => undefined)
    const off = window.tally.onSync((s) => setStatus(s))
    return () => {
      live = false
      off()
    }
  }, [])
  // A choice dialog opens by itself once per question; closing it leaves the sidebar to reopen it.
  const key = status && (status.state === 'conflict' || status.state === 'join') ? `${status.state}-${status.there?.savedAt}` : null
  const asking = !!key && dismissed !== key
  const ask = useCallback(() => setDismissed(null), [])
  const dismiss = useCallback(() => setDismissed(key), [key])
  return <SyncCtx.Provider value={{ status, set: setStatus, ask, asking, dismiss }}>{children}</SyncCtx.Provider>
}

const where = (s: SyncStatus): string => (s.mode === 'drive' ? 'Google Drive' : (s.folderApp ?? 'your sync folder'))

const capital = (t: string): string => t.charAt(0).toUpperCase() + t.slice(1)

// ---------------------------------------------------------------------------
// Sidebar

type Tone = 'good' | 'busy' | 'accent' | 'quiet' | 'warn'

function sidebarText(s: SyncStatus): {
  title: string
  sub: string
  tone: Tone
} {
  switch (s.state) {
    case 'syncing': {
      const sub =
        s.activity === 'saving'
          ? 'Saving your changes'
          : s.activity === 'getting'
            ? 'Getting the latest'
            : s.activity === 'combining'
              ? 'Combining progress'
              : 'Checking for changes'
      return { title: 'Syncing…', sub, tone: 'busy' }
    }
    case 'synced':
      return {
        title: `Synced to ${where(s)}`,
        sub: capital(fmtAgo(s.lastSyncAt)),
        tone: 'good'
      }
    case 'behind':
      return {
        title: s.mode === 'drive' ? 'Newer progress on Drive' : 'Newer progress in your folder',
        sub: `From ${s.newestOther?.name ?? 'another computer'}. Get it now`,
        tone: 'accent'
      }
    case 'conflict':
      return {
        title: 'Both computers have new progress',
        sub: 'Choose what to keep',
        tone: 'accent'
      }
    case 'join':
      return {
        title: 'Progress found',
        sub: 'Choose what to keep',
        tone: 'accent'
      }
    case 'offline':
      return s.mode === 'folder'
        ? {
            title: 'Sync folder not found',
            sub: 'Will sync when it’s back',
            tone: 'quiet'
          }
        : {
            title: 'Offline',
            sub: 'Will sync when you reconnect',
            tone: 'quiet'
          }
    case 'signin':
      return {
        title: 'Sync paused',
        sub: 'Sign in to Google again',
        tone: 'warn'
      }
    case 'error':
      return { title: 'Sync stopped', sub: 'See Settings', tone: 'warn' }
    default:
      return {
        title: `Sync with ${where(s)}`,
        sub: 'Not synced yet',
        tone: 'quiet'
      }
  }
}

export function SyncSidebar() {
  const { status, set, ask } = useSync()
  const toast = useToast()
  const [, tick] = useState(0)
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])
  if (!status || status.mode === 'off') return null
  const t = sidebarText(status)
  const onClick = async (): Promise<void> => {
    if (status.state === 'behind') {
      try {
        set(await api('sync:now'))
      } catch (e) {
        toast(errorMessage(e), 'bad')
      }
    } else if (status.state === 'conflict' || status.state === 'join') ask()
    else go({ name: 'settings', section: 'sync' })
  }
  return (
    <button type="button" className={`sync-chip tone-${t.tone}`} onClick={onClick} data-testid="sync-sidebar">
      <span className="sync-dot" aria-hidden="true" />
      <span className="sync-chip-text">
        <span className="sync-chip-title">{t.title}</span>
        <span className="sync-chip-sub">{t.sub}</span>
      </span>
    </button>
  )
}

// ---------------------------------------------------------------------------
// Choices: both computers changed, or a folder that already has progress

function sideList(side: SyncSide, testId: string) {
  return (
    <div className="sync-side" data-testid={testId}>
      <p className="sync-side-name">{side.device}</p>
      {side.quizzes.length ? (
        <ul className="sync-side-list">
          {side.quizzes.slice(0, 4).map((q, i) => (
            <li key={`${q.title}-${i}`}>
              <span>{q.title}</span>
              <span className="faint">{fmtAgo(q.at)}</span>
            </li>
          ))}
          {side.quizzes.length > 4 ? <li className="faint">and {plural(side.quizzes.length - 4, 'more quiz', 'more quizzes')}</li> : null}
        </ul>
      ) : (
        <p className="faint small">Changes to modules or quizzes, no finished quizzes.</p>
      )}
    </div>
  )
}

export function SyncDialogs() {
  const { status, set, asking, dismiss } = useSync()
  const toast = useToast()
  const route = useRoute()
  const [busy, setBusy] = useState(false)
  const lastGeneration = useRef<number | null>(null)

  // When this computer's data is replaced, screens showing old records go back to the dashboard.
  useEffect(() => {
    if (!status) return
    if (lastGeneration.current !== null && status.generation > lastGeneration.current) {
      if (status.combined) {
        const c = status.combined
        toast(
          c.attempts || c.quizzes || c.modules
            ? `Combined. Added ${plural(c.attempts, 'attempt')} and ${plural(c.quizzes, 'quiz', 'quizzes')} from ${status.newestOther?.name ?? 'your other computer'}.`
            : 'Combined. Everything was already here.',
          'good'
        )
        void api('sync:ackCombined')
      } else if (status.newestOther) {
        toast(`Updated with progress from ${status.newestOther.name}.`, 'good')
      }
      const keep = ['dashboard', 'modules', 'history', 'help', 'settings', 'attempt']
      if (!keep.includes(route.name)) go({ name: 'dashboard' })
      else window.dispatchEvent(new Event('tally:data-replaced'))
    }
    lastGeneration.current = status.generation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status?.generation])

  if (!status || !asking || !status.here || !status.there) return null
  const here = status.here
  const there = status.there
  const choose = async (choice: 'combine' | 'keep-local' | 'replace'): Promise<void> => {
    setBusy(true)
    try {
      set(await api('sync:resolve', { choice }))
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setBusy(false)
    }
  }

  if (status.state === 'join') {
    const c = there.counts
    const mine = here.counts
    return (
      <Dialog
        open
        onClose={dismiss}
        title="Found your Tally progress"
        footer={
          <div className="sync-choice-foot">
            <p className="faint small">What’s on this computer is backed up first either way.</p>
            <div className="row-wrap">
              <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => choose('replace')} data-testid="sync-replace">
                Replace what’s here
              </button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={() => choose('combine')} data-testid="sync-combine">
                Combine them
              </button>
            </div>
          </div>
        }
      >
        <p>
          Last saved from {there.device}, {fmtAgo(there.savedAt)}.
        </p>
        {c ? (
          <dl className="sync-counts">
            <div>
              <dt>Modules</dt>
              <dd className="num">{c.modules}</dd>
            </div>
            <div>
              <dt>Quizzes</dt>
              <dd className="num">{c.quizzes}</dd>
            </div>
            <div>
              <dt>Attempts</dt>
              <dd className="num">{c.attempts}</dd>
            </div>
          </dl>
        ) : null}
        {mine ? (
          <p className="muted">
            This computer already has {plural(mine.modules, 'module')}, {plural(mine.quizzes, 'quiz', 'quizzes')} and{' '}
            {plural(mine.attempts, 'attempt')}.
          </p>
        ) : null}
      </Dialog>
    )
  }

  const n = (side: SyncSide): string => (side.quizzes.length ? `finished ${plural(side.quizzes.length, 'quiz', 'quizzes')}` : 'made changes')
  return (
    <Dialog
      open
      wide
      onClose={dismiss}
      title="Both computers have new progress"
      footer={
        <div className="sync-choice-foot">
          <p className="faint small">A backup is saved before anything changes.</p>
          <div className="row-wrap">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => choose('keep-local')} data-testid="sync-keep-local">
              Keep only this computer’s
            </button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={() => choose('combine')} data-testid="sync-combine">
              Combine both
            </button>
          </div>
        </div>
      }
    >
      <p>
        Since they last synced, {there.device} {n(there)} and this computer {n(here)}. Combining keeps every attempt from both.
      </p>
      <div className="sync-sides">
        {sideList({ ...here, device: 'This computer' }, 'sync-here')}
        {sideList(there, 'sync-there')}
      </div>
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// Setting up

function GoogleButton({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button type="button" className="btn btn-brand" onClick={onClick} disabled={disabled} data-testid="sync-google">
      <GoogleLogo size={18} />
      {children}
    </button>
  )
}

/** Sign in with Google, or choose a folder. Used in Settings and on first launch. */
function useSetup() {
  const { set } = useSync()
  const toast = useToast()
  const [waiting, setWaiting] = useState(false)
  const google = async (again = false): Promise<boolean> => {
    setWaiting(true)
    try {
      set(await api(again ? 'sync:signInAgain' : 'sync:setupDrive'))
      return true
    } catch (e) {
      const m = errorMessage(e)
      if (!/cancelled/.test(m)) toast(m, 'bad')
      return false
    } finally {
      setWaiting(false)
    }
  }
  const cancel = (): void => {
    void api('sync:cancelSignIn')
    setWaiting(false)
  }
  const folder = async (): Promise<boolean> => {
    try {
      const s = await api('sync:pickFolder')
      if (!s) return false
      set(s)
      return true
    } catch (e) {
      toast(errorMessage(e), 'bad')
      return false
    }
  }
  return { waiting, google, cancel, folder }
}

function Waiting({ onCancel }: { onCancel: () => void }) {
  return (
    <p className="sync-waiting" role="status" data-testid="sync-waiting">
      <span className="spinner" aria-hidden="true" />
      Finish signing in in your browser, then come back here.
      <button type="button" className="btn btn-ghost btn-sm" onClick={onCancel}>
        Cancel
      </button>
    </p>
  )
}

function SetupChoice({ status }: { status: SyncStatus }) {
  const [method, setMethod] = useState<'drive' | 'folder'>(status.googleAvailable ? 'drive' : 'folder')
  const setup = useSetup()
  return (
    <div className="sync-setup" data-testid="sync-setup">
      <p className="settings-lede">
        Keep your modules, quizzes and progress the same on every computer you study on. Tally keeps working offline and catches up when you
        reconnect.
      </p>
      <h3 className="settings-sub">How do you want to sync?</h3>
      <div className="method-cards" role="radiogroup" aria-label="How to sync">
        {status.googleAvailable ? (
          <button
            type="button"
            role="radio"
            aria-checked={method === 'drive'}
            className={method === 'drive' ? 'method-card is-on' : 'method-card'}
            onClick={() => setMethod('drive')}
            data-testid="sync-method-drive"
          >
            <span className="path-tag">Recommended</span>
            <span className="method-title method-title-brand">
              <GoogleLogo size={20} />
              Google Drive
            </span>
            <span className="method-body">Sign in once and Tally does the rest. Nothing else to install.</span>
          </button>
        ) : null}
        <button
          type="button"
          role="radio"
          aria-checked={method === 'folder'}
          className={method === 'folder' ? 'method-card is-on' : 'method-card'}
          onClick={() => setMethod('folder')}
          data-testid="sync-method-folder"
        >
          <span className="method-title method-title-brand">
            <Icon name="folder" size={20} />A folder you already sync
          </span>
          <span className="method-body">
            Pick a folder kept in sync by Dropbox, OneDrive, iCloud Drive or Google Drive for desktop. That app must be installed and running.
          </span>
        </button>
      </div>

      {method === 'drive' ? (
        <div className="sync-how">
          <h3 className="settings-sub">What happens when you sign in</h3>
          <ol className="sync-steps">
            <li>Your browser opens Google’s sign-in page. Choose your account and allow access.</li>
            <li>Tally makes a folder called “Tally sync” in your Drive. It can only see that folder, never your other files.</li>
            <li>A copy of your progress is uploaded. On your other computer, sign in with the same account to pick it up.</li>
          </ol>
          {setup.waiting ? (
            <Waiting onCancel={setup.cancel} />
          ) : (
            <div className="row-wrap">
              <GoogleButton onClick={() => void setup.google()}>Sign in with Google</GoogleButton>
              <span className="faint small">Uses about 2 MB of Drive space, more if you include study files.</span>
            </div>
          )}
        </div>
      ) : (
        <div className="sync-how">
          <p className="muted">
            Tally saves a complete copy of your progress into a “Tally sync” folder inside the one you choose, and your sync app carries it to your
            other computers. Choose the same folder on each computer.
          </p>
          <div className="row-wrap">
            <button type="button" className="btn btn-primary" onClick={() => void setup.folder()} data-testid="sync-choose-folder">
              <Icon name="folder" size={18} />
              Choose folder…
            </button>
          </div>
        </div>
      )}
      {!status.googleAvailable ? <p className="faint small">Signing in to Google Drive isn’t available in this copy of Tally.</p> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Settings

function pill(s: SyncStatus): { text: string; good: boolean } {
  switch (s.state) {
    case 'synced':
      return { text: 'Up to date', good: true }
    case 'syncing':
      return { text: 'Syncing…', good: false }
    case 'behind':
      return { text: 'Newer progress available', good: false }
    case 'conflict':
    case 'join':
      return { text: 'Needs your choice', good: false }
    case 'offline':
      return {
        text: s.mode === 'folder' ? 'Folder not found' : 'Offline',
        good: false
      }
    case 'signin':
      return { text: 'Signed out', good: false }
    case 'error':
      return { text: 'Stopped', good: false }
    default:
      return { text: 'Not synced yet', good: false }
  }
}

const showInLabel = (): string => (platform() === 'darwin' ? 'Show in Finder' : platform() === 'win32' ? 'Show in File Explorer' : 'Show folder')

export function SyncSettings() {
  const { status, set, ask } = useSync()
  const toast = useToast()
  const setup = useSetup()
  const [restoring, setRestoring] = useState(false)
  const [switching, setSwitching] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!status) return null
  if (status.mode === 'off') return <SetupChoice status={status} />

  const run = async (fn: () => Promise<SyncStatus>): Promise<void> => {
    setBusy(true)
    try {
      set(await fn())
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const p = pill(status)
  const drive = status.mode === 'drive'
  const place = drive ? 'Drive' : 'the folder'
  const staleDays = status.newestOther ? Math.floor((Date.now() - Date.parse(status.newestOther.at)) / 86_400_000) : 0

  return (
    <div className="sync-settings" data-testid="sync-settings">
      <div className="sync-head">
        <h3 className="sync-title">{drive ? 'Sync with Google Drive' : 'Sync using a folder'}</h3>
        <span className={p.good ? 'status-pill is-good' : 'status-pill'} data-testid="sync-pill">
          <span className="status-dot" aria-hidden="true" />
          {p.text}
        </span>
      </div>
      {drive ? (
        <p className="settings-lede">
          Your modules, quizzes and progress are copied to a Tally folder in your Drive, so you can pick up on another computer where you left off.
          Tally can only see the folder it made, not the rest of your Drive.
        </p>
      ) : null}

      {status.state === 'signin' ? (
        <div className="sync-alert" role="alert">
          <p>Google needs you to sign in again before Tally can sync. Nothing here has changed.</p>
          {setup.waiting ? <Waiting onCancel={setup.cancel} /> : <GoogleButton onClick={() => void setup.google(true)}>Sign in again</GoogleButton>}
        </div>
      ) : null}
      {(status.state === 'conflict' || status.state === 'join') && status.there ? (
        <div className="sync-alert" role="alert">
          <p>
            {status.state === 'join'
              ? `There is already progress here from ${status.there.device}.`
              : `Both computers have new progress since they last synced.`}
          </p>
          <button type="button" className="btn btn-primary btn-sm" onClick={ask}>
            Choose what to keep
          </button>
        </div>
      ) : null}
      {(status.state === 'error' || status.state === 'offline') && status.error ? <ErrorNote>{status.error}</ErrorNote> : null}
      {!drive && staleDays >= 3 && status.newestOther ? (
        <div className="sync-alert sync-warn" role="note" data-testid="sync-stale">
          <Icon name="warning" size={18} />
          <p>
            Nothing new has reached this folder from {status.newestOther.name} for {staleDays} days. Check that {status.folderApp ?? 'your sync app'}{' '}
            is open and signed in on both computers.
          </p>
        </div>
      ) : null}

      <dl className="sync-facts">
        {drive ? (
          <>
            <dt>Google account</dt>
            <dd className="sync-account">
              <GoogleLogo size={16} />
              {status.email ?? 'Signed in'}
            </dd>
            <dt>Folder</dt>
            <dd>
              My Drive / Tally sync{' '}
              <button type="button" className="link-btn" onClick={() => void api('sync:open')}>
                Open in Drive
              </button>
            </dd>
            <dt>Last synced</dt>
            <dd data-testid="sync-last">
              {status.lastSyncAt ? capital(fmtAgo(status.lastSyncAt)) : 'Not yet'}
              {status.lastNote ? `, ${status.lastNote}` : ''}
            </dd>
          </>
        ) : (
          <>
            <dt>Folder</dt>
            <dd>
              <span className="mono path" data-testid="sync-folder">
                {status.folder}
              </span>
              {status.folderApp ? <span className="faint small sync-app">Kept in sync by {status.folderApp}</span> : null}
            </dd>
            <dt>Last saved here</dt>
            <dd data-testid="sync-last">
              {status.lastSyncAt ? capital(fmtAgo(status.lastSyncAt)) : 'Not yet'}
              {status.lastNote ? `, ${status.lastNote}` : ''}
            </dd>
            {status.newestOther ? (
              <>
                <dt>Newest from others</dt>
                <dd>
                  {status.newestOther.name}, {fmtAgo(status.newestOther.at)}
                </dd>
              </>
            ) : null}
          </>
        )}
      </dl>

      <div className="row-wrap">
        <button
          type="button"
          className="btn btn-ink"
          disabled={busy || status.state === 'syncing'}
          onClick={() => run(() => api('sync:now'))}
          data-testid="sync-now"
        >
          <Icon name="retry" size={16} />
          Sync now
        </button>
        {!drive ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={() => void setup.folder()}>
              Change folder
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void api('sync:open')}>
              {showInLabel()}
            </button>
          </>
        ) : null}
        <button type="button" className="btn btn-secondary" onClick={() => setRestoring(true)} data-testid="sync-restore">
          Restore an earlier copy
        </button>
      </div>

      {status.devices.length ? (
        <>
          <h3 className="settings-sub">Computers using this {drive ? 'Drive folder' : 'folder'}</h3>
          <ul className="sync-devices" data-testid="sync-devices">
            {status.devices.map((d) => (
              <li key={`${d.name}-${d.lastSyncAt}`}>
                <span>
                  <strong>{d.name}</strong> {d.isThis ? <span className="faint">(this computer)</span> : null}
                </span>
                <span className="faint">Synced {fmtAgo(d.lastSyncAt)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <h3 className="settings-sub">When to sync</h3>
      <div className="toggle-list">
        <Toggle
          checked={status.auto}
          onChange={(v) => run(async () => api('sync:setOptions', { auto: v }))}
          label="Automatically"
          description="Gets the latest when Tally opens and before a quiz starts. Saves when you finish or leave a quiz, and when you quit."
        />
        <Toggle
          checked={status.includeMaterials}
          onChange={(v) => run(async () => api('sync:setOptions', { includeMaterials: v }))}
          label="Include study material files"
          description={`Copies your PDFs and slides too.${status.materialBytes ? ` Uses ${fmtSize(status.materialBytes)} of ${drive ? 'Drive' : 'folder'} space.` : ''}`}
        />
        <Toggle
          checked={status.keepCopies}
          onChange={(v) => run(async () => api('sync:setOptions', { keepCopies: v }))}
          label={`Keep 10 earlier copies in ${place}`}
          description="Lets you go back if something goes wrong. Off saves space."
        />
      </div>

      {!drive ? (
        <details className="sync-explain">
          <summary>How folder sync works</summary>
          <p>
            Tally saves a complete copy of your progress into this folder after each quiz, and your sync app carries it to your other computers. Tally
            never puts its live database here, so a file that is still half-copied can’t damage your progress. Changes take as long as your sync app
            needs, usually under a minute.
          </p>
        </details>
      ) : null}

      {!drive && status.googleAvailable ? (
        switching ? (
          <div className="sync-how">
            {setup.waiting ? (
              <Waiting onCancel={setup.cancel} />
            ) : (
              <div className="row-wrap">
                <GoogleButton onClick={() => void setup.google()}>Sign in with Google</GoogleButton>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setSwitching(false)}>
                  Cancel
                </button>
              </div>
            )}
          </div>
        ) : (
          <button type="button" className="link-btn" onClick={() => setSwitching(true)}>
            Switch to Google Drive sign-in
          </button>
        )
      ) : null}

      <div className="sync-stop">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => run(() => api('sync:stop'))} data-testid="sync-stop">
          Stop syncing
        </button>
        <p className="faint small">Your data stays on this computer and in {drive ? 'Drive' : 'the folder'}. Nothing is deleted.</p>
      </div>

      {restoring ? <RestoreCopy onClose={() => setRestoring(false)} /> : null}
    </div>
  )
}

function RestoreCopy({ onClose }: { onClose: () => void }) {
  const { set } = useSync()
  const toast = useToast()
  const [copies, setCopies] = useState<SyncCopy[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    api('sync:copies')
      .then(setCopies)
      .catch((e: unknown) => setError(errorMessage(e)))
  }, [])
  const restore = async (): Promise<void> => {
    if (!chosen) return
    setBusy(true)
    try {
      set(await api('sync:restoreCopy', { rev: chosen }))
      toast('Restored. Your other computers get this copy when they next sync.', 'good')
      onClose()
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setBusy(false)
    }
  }
  const earlier = copies?.filter((c) => !c.current) ?? []
  return (
    <Dialog
      open
      onClose={onClose}
      title="Restore an earlier copy"
      footer={
        <div className="row-wrap">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!chosen || busy} onClick={restore} data-testid="sync-restore-go">
            Use this copy
          </button>
        </div>
      }
    >
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {copies && earlier.length === 0 ? <p className="muted">There are no earlier copies yet. Tally keeps one each time it syncs.</p> : null}
      {earlier.length ? (
        <>
          <p className="muted">Your data now is backed up first. Other computers get the copy you choose when they next sync.</p>
          <fieldset className="sync-copies">
            <legend className="sr-only">Earlier copies</legend>
            {earlier.map((c) => (
              <label key={c.rev} className={chosen === c.rev ? 'choice is-on' : 'choice'}>
                <input type="radio" name="copy" checked={chosen === c.rev} onChange={() => setChosen(c.rev)} />
                <span>
                  <strong>{capital(fmtAgo(c.savedAt))}</strong>, from {c.device}
                  <span className="faint small sync-copy-meta">
                    {plural(c.counts.quizzes, 'quiz', 'quizzes')}, {plural(c.counts.attempts, 'attempt')}
                    {c.note ? `, ${c.note}` : ''}
                  </span>
                </span>
              </label>
            ))}
          </fieldset>
        </>
      ) : null}
    </Dialog>
  )
}

// ---------------------------------------------------------------------------
// First launch

/** "Already use Tally on another computer?" Shown once, before the AI step. */
export function SyncFirstRun({ onNext }: { onNext: () => void }) {
  const { status } = useSync()
  const setup = useSetup()
  const [done, setDone] = useState(false)
  useEffect(() => {
    // Once the progress has arrived, or the person chose what to keep, move on.
    if (done && status && (status.state === 'synced' || status.state === 'error' || status.state === 'offline')) onNext()
  }, [done, status, onNext])
  return (
    <div className="sync-first" data-testid="sync-first">
      <h2 className="sync-first-h">Already use Tally on another computer?</h2>
      <p className="muted">Bring your modules, quizzes and progress over. You can set this up later in Settings too.</p>
      {setup.waiting ? (
        <Waiting onCancel={setup.cancel} />
      ) : (
        <div className="sync-first-actions">
          {status?.googleAvailable ? (
            <GoogleButton
              onClick={async () => {
                if (await setup.google()) setDone(true)
              }}
            >
              Sign in with Google
            </GoogleButton>
          ) : null}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={async () => {
              if (await setup.folder()) setDone(true)
            }}
            data-testid="sync-first-folder"
          >
            <Icon name="folder" size={18} />
            Choose my sync folder
          </button>
          <button type="button" className="btn btn-ghost" onClick={onNext} data-testid="sync-first-skip">
            No, start fresh
          </button>
        </div>
      )}
      {status && status.mode !== 'off' && status.state === 'syncing' ? (
        <p className="sync-waiting" role="status">
          <span className="spinner" aria-hidden="true" />
          Bringing your progress over…
        </p>
      ) : null}
    </div>
  )
}
