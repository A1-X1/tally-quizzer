import { useEffect, useState } from 'react'
import type { FolderInspection, RestoreCheck, UpdateInfo, UpdateProgress } from '../../../shared/types'
import { Toggle } from '../components/ui'
import { AiConnection } from '../components/AiSetup'
import { ClaudeSettings } from '../components/Claude'
import { SyncSettings } from '../components/Sync'
import { api, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { Dialog, ErrorNote, Loading, Segmented, useLoad, useToast } from '../components/ui'
import { fmtBytes, fmtDate, fmtDateTime, plural } from '../lib/format'
import { useTheme } from '../lib/theme'

const REASONS: Record<string, string> = {
  startup: 'At startup',
  manual: 'Manual',
  'pre-delete': 'Before deleting',
  'pre-restore': 'Before restoring',
  'pre-move': 'Before moving',
  'pre-upgrade': 'Before updating',
  'pre-sync': 'Before syncing'
}

/** Whether attempts offer hints, unless the student chooses otherwise when starting one. */
function HintsSetting() {
  const { data, error } = useLoad(() => api('settings:getHints'), [])
  const [picked, setPicked] = useState<boolean | null>(null)
  const toast = useToast()
  if (error) return <ErrorNote>{error}</ErrorNote>
  if (data === null) return null
  const on = picked ?? data
  return (
    <Toggle
      checked={on}
      onChange={(next) => {
        setPicked(next)
        api('settings:setHints', { on: next }).catch((e: unknown) => {
          setPicked(on)
          toast(errorMessage(e), 'bad')
        })
      }}
      label="Show hints"
      description="Adds a “Show a hint” button to questions that have a hint. Your mark stays the same, but a right answer with a hint doesn’t move the question towards Secure. You can also choose each time you start a quiz."
    />
  )
}

export function SettingsPage({ onDataChanged, section = null }: { onDataChanged: () => void; section?: string | null }) {
  useEffect(() => {
    if (section) document.getElementById(`settings-${section}`)?.scrollIntoView({ block: 'start' })
  }, [section])
  const { pref, setPref } = useTheme()
  const { data: info, error, reload } = useLoad(() => api('data:info'), [])
  const { data: version } = useLoad(() => api('app:version'), [])
  const [restore, setRestore] = useState<RestoreCheck | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [moveOpen, setMoveOpen] = useState(false)
  const [switchTo, setSwitchTo] = useState<FolderInspection | null>(null)
  const toast = useToast()

  const run = async (key: string, fn: () => Promise<void>): Promise<void> => {
    setBusy(key)
    try {
      await fn()
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="page settings">
      <header className="page-head">
        <div>
          <h1 className="page-title">Settings</h1>
        </div>
      </header>

      <section className="settings-section" aria-labelledby="s-look">
        <h2 id="s-look" className="settings-h">Appearance</h2>
        <div className="settings-body">
          <div className="setting">
            <div>
              <p className="setting-name">Theme</p>
              <p className="muted small">System follows your computer’s light or dark setting.</p>
            </div>
            <Segmented
              label="Theme"
              value={pref}
              onChange={setPref}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' }
              ]}
            />
          </div>
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-answering" id="settings-answering">
        <h2 id="s-answering" className="settings-h">Answering questions</h2>
        <div className="settings-body">
          <HintsSetting />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-sync" id="settings-sync">
        <h2 id="s-sync" className="settings-h">Sync</h2>
        <div>
          <SyncSettings />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-claude" id="settings-claude">
        <h2 id="s-claude" className="settings-h">Claude</h2>
        <div className="settings-body">
          <ClaudeSettings />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-ai" id="settings-ai">
        <h2 id="s-ai" className="settings-h">AI key</h2>
        <div className="settings-body">
          <p className="muted small settings-intro">
            If you'd rather not connect Claude, Tally can generate quizzes and mark written answers itself with an OpenRouter
            key, which gives one key for many models, including free ones.
          </p>
          <AiConnection />
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-data">
        <h2 id="s-data" className="settings-h">Data</h2>
        <div className="settings-body">
          {error ? <ErrorNote>{error}</ErrorNote> : null}
          {!info ? (
            <Loading />
          ) : (
            <>
              <div className="setting setting-path">
                <div>
                  <p className="setting-name">Data folder</p>
                  <p className="mono path" data-testid="settings-path">{info.dataDir}</p>
                  <p className="muted small">
                    <span className="mono">userdata.sqlite</span> · {fmtBytes(info.dbBytes)} ·{' '}
                    {plural(info.summary.modules, 'module')}, {plural(info.summary.quizzes, 'quiz', 'quizzes')},{' '}
                    {plural(info.summary.attempts, 'attempt')}
                  </p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => void api('data:showInFolder')}>
                  <Icon name="folder" size={16} /> Show in folder
                </button>
              </div>

              <div className="warning-line" role="note">
                <Icon name="warning" size={18} />
                <p>
                  <strong>Run Tally on one computer at a time.</strong> If this folder is synced (Dropbox, OneDrive,
                  iCloud Drive), close Tally here and let syncing finish before opening it on another device.
                </p>
              </div>

              <div className="setting">
                <div>
                  <p className="setting-name">Change data folder</p>
                  <p className="muted small">
                    Switch to another Tally data folder, such as one synced from your other computer, or start a new one.
                    Your current data stays where it is.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  data-testid="change-folder"
                  disabled={!!busy}
                  onClick={() =>
                    run('switch-pick', async () => {
                      const picked = await api('data:pickSwitch')
                      if (picked) setSwitchTo(picked)
                    })
                  }
                >
                  Change…
                </button>
              </div>

              <div className="setting">
                <div>
                  <p className="setting-name">Move data folder</p>
                  <p className="muted small">
                    Copies everything to a new folder, checks the copy, switches over, then removes the old copy.
                  </p>
                </div>
                <button type="button" className="btn btn-secondary" onClick={() => setMoveOpen(true)} disabled={!!busy}>
                  Move…
                </button>
              </div>

              <div className="setting">
                <div>
                  <p className="setting-name">Export my data</p>
                  <p className="muted small">Saves a complete, consistent copy of userdata.sqlite wherever you choose.</p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!!busy}
                  onClick={() =>
                    run('export', async () => {
                      const r = await api('data:export')
                      if (r.saved) toast('Export saved and verified.', 'good')
                    })
                  }
                >
                  <Icon name="download" size={16} /> Export…
                </button>
              </div>

              <div className="setting">
                <div>
                  <p className="setting-name">Restore from file</p>
                  <p className="muted small">
                    Replaces your current data with an exported or backed-up file. Your current data is backed up first.
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={!!busy}
                  onClick={() =>
                    run('pick', async () => {
                      const r = await api('data:pickRestore')
                      if (r) setRestore(r)
                    })
                  }
                >
                  Restore…
                </button>
              </div>

              <div className="setting setting-stack">
                <div className="setting-row">
                  <div>
                    <p className="setting-name">Backups</p>
                    <p className="muted small">
                      Taken at every startup and before anything destructive. The latest ten are kept in{' '}
                      <span className="mono">backups</span>.
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn btn-ghost"
                    disabled={!!busy}
                    onClick={() =>
                      run('backup', async () => {
                        await api('data:backupNow')
                        toast('Backup saved.', 'good')
                        reload()
                      })
                    }
                  >
                    Back up now
                  </button>
                </div>
                {info.backups.length ? (
                  <table className="table table-dense backups-table">
                    <caption className="sr-only">Backups</caption>
                    <thead>
                      <tr>
                        <th scope="col">Taken</th>
                        <th scope="col">Why</th>
                        <th scope="col" className="num-col">Size</th>
                      </tr>
                    </thead>
                    <tbody>
                      {info.backups.map((b) => (
                        <tr key={b.filename} title={b.filename}>
                          <td>{fmtDateTime(b.createdAt)}</td>
                          <td className="muted">{REASONS[b.reason] ?? b.reason}</td>
                          <td className="num-col num">{fmtBytes(b.bytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="muted small">No backups yet. One is taken next time Tally starts.</p>
                )}
              </div>
            </>
          )}
        </div>
      </section>

      <section className="settings-section" aria-labelledby="s-about">
        <h2 id="s-about" className="settings-h">About</h2>
        <div className="settings-body">
          <UpdatePanel version={version ?? ''} />
          <p className="muted small">
            Tally connects to nothing unless you check for updates. Fonts: Bricolage Grotesque, Instrument Sans and
            Spline Sans Mono (SIL Open Font License). Maths by KaTeX (MIT).
          </p>
        </div>
      </section>

      <Dialog
        open={moveOpen}
        onClose={() => setMoveOpen(false)}
        title="Move your data folder"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setMoveOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!!busy}
              onClick={() =>
                run('move', async () => {
                  const r = await api('data:move')
                  if (r.moved) {
                    setMoveOpen(false)
                    toast('Data moved. The old copy was removed.', 'good')
                    reload()
                    onDataChanged()
                  }
                })
              }
            >
              Choose new folder…
            </button>
          </>
        }
      >
        <p>
          Pick the folder that should contain <span className="mono">Tally Data</span>. Tally copies your data there,
          verifies the copy, switches to it, and only then deletes the old folder. If anything fails, your data stays
          where it is.
        </p>
      </Dialog>

      <Dialog
        open={switchTo !== null}
        onClose={() => setSwitchTo(null)}
        title={
          switchTo?.status === 'existing'
            ? 'Use the data in this folder?'
            : switchTo?.status === 'new'
              ? 'Start with new, empty data here?'
              : 'Tally can’t use this folder'
        }
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setSwitchTo(null)}>
              Cancel
            </button>
            {switchTo && (switchTo.status === 'existing' || switchTo.status === 'new') && switchTo.dataDir !== info?.dataDir ? (
              <button
                type="button"
                className="btn btn-primary"
                data-testid="confirm-switch"
                disabled={!!busy}
                onClick={() =>
                  run('switch', async () => {
                    const r = await api('data:switch', { token: switchTo.token })
                    setSwitchTo(null)
                    toast(`Tally now uses ${r.dataDir}.`, 'good')
                    onDataChanged()
                    location.hash = '#/'
                  })
                }
              >
                {switchTo.status === 'existing' ? 'Use this data' : 'Start new data here'}
              </button>
            ) : null}
          </>
        }
      >
        {switchTo ? (
          <div className="switch-folder" data-testid="switch-folder">
            <p className="mono path">{switchTo.dataDir}</p>
            {switchTo.dataDir === info?.dataDir ? (
              <p>This is the data folder Tally is using now.</p>
            ) : switchTo.status === 'existing' ? (
              <>
                {switchTo.summary ? (
                  <p>
                    It has {plural(switchTo.summary.modules, 'module')},{' '}
                    {plural(switchTo.summary.quizzes, 'quiz', 'quizzes')} and {plural(switchTo.summary.attempts, 'attempt')}.
                  </p>
                ) : null}
                <p className="muted">
                  Tally switches to it. Your current data stays in <span className="mono">{info?.dataDir}</span>, untouched,
                  and you can switch back with <strong>Change…</strong> at any time.
                </p>
              </>
            ) : switchTo.status === 'new' ? (
              <p className="muted">
                This folder has no Tally data. Tally creates a new, empty data folder here and switches to it. Your current
                data stays in <span className="mono">{info?.dataDir}</span>. To take your data with you instead, use{' '}
                <strong>Move…</strong>.
              </p>
            ) : (
              <ErrorNote>{switchTo.detail ?? 'Tally cannot use this folder.'}</ErrorNote>
            )}
          </div>
        ) : null}
      </Dialog>

      <Dialog
        open={restore !== null}
        onClose={() => setRestore(null)}
        title="Restore from this file?"
        footer={
          <>
            <button type="button" className="btn btn-ghost" onClick={() => setRestore(null)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-danger-solid"
              disabled={!!busy}
              data-testid="confirm-restore"
              onClick={() =>
                run('restore', async () => {
                  if (!restore) return
                  await api('data:restore', { token: restore.token })
                  setRestore(null)
                  toast('Restored. Your previous data was backed up first.', 'good')
                  onDataChanged()
                  location.hash = '#/'
                })
              }
            >
              Replace my data
            </button>
          </>
        }
      >
        {restore ? (
          <>
            <p>
              <span className="mono">{restore.filename}</span> is a valid Tally file with{' '}
              {plural(restore.summary.modules, 'module')}, {plural(restore.summary.quizzes, 'quiz', 'quizzes')} and{' '}
              {plural(restore.summary.attempts, 'attempt')}
              {restore.summary.lastActivity ? `, last used ${fmtDate(restore.summary.lastActivity)}` : ''}.
            </p>
            <p className="muted">
              Your current data will be backed up to the backups folder, then replaced by this file.
            </p>
          </>
        ) : null}
      </Dialog>
    </div>
  )
}

function InAppUpdate({
  progress,
  onStart,
  onInstall
}: {
  progress: UpdateProgress | null
  onStart: () => void
  onInstall: () => void
}) {
  const state = progress?.state ?? 'idle'
  if (state === 'ready') {
    return (
      <div className="update-inapp" role="status">
        <p>
          Tally <span className="num">{progress?.version}</span> is downloaded and checked. Restart to finish: Tally closes, installs it
          and opens again. Your data is backed up first. If you just close Tally, it installs then instead.
        </p>
        <button type="button" className="btn btn-primary" onClick={onInstall} data-testid="install-update">
          <Icon name="retry" size={16} /> Restart and update
        </button>
      </div>
    )
  }
  if (state === 'downloading') {
    const pct = Math.round(progress?.percent ?? 0)
    return (
      <div className="update-inapp" role="status" aria-live="polite">
        <p>Downloading the update{progress?.version ? <> (<span className="num">{progress.version}</span>)</> : null}…</p>
        <div className="update-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
          <span style={{ width: `${pct}%` }} />
        </div>
        <p className="faint small num">{pct}%</p>
      </div>
    )
  }
  return (
    <div className="update-inapp">
      {state === 'error' && progress?.error ? <ErrorNote>{progress.error}</ErrorNote> : null}
      {state === 'idle' && progress?.error ? <p className="muted small">{progress.error}</p> : null}
      <p className="muted small">Tally downloads the update, checks it, and installs it when you restart. No installer to run.</p>
      <button type="button" className="btn btn-primary" onClick={onStart} data-testid="update-now">
        <Icon name="download" size={16} /> {state === 'error' ? 'Try again' : 'Update now'}
      </button>
    </div>
  )
}

export function UpdatePanel({ version }: { version: string }) {
  const [info, setInfo] = useState<UpdateInfo | null>(null)
  const [checking, setChecking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const { data: auto, reload } = useLoad(() => api('updates:getAutoCheck'), [])
  const [progress, setProgress] = useState<UpdateProgress | null>(null)
  const toast = useToast()

  // While an update downloads, ask the main process how far it has got.
  useEffect(() => {
    if (progress?.state !== 'downloading') return
    const t = window.setInterval(() => {
      api('updates:progress')
        .then(setProgress)
        .catch(() => undefined)
    }, 400)
    return () => window.clearInterval(t)
  }, [progress?.state])

  // Coming back to Settings mid-download picks up where it was.
  useEffect(() => {
    api('updates:progress')
      .then((p) => (p.state === 'idle' ? null : setProgress(p)))
      .catch(() => undefined)
  }, [])

  const updateNow = async (): Promise<void> => {
    try {
      setProgress(await api('updates:download'))
    } catch (e) {
      toast(errorMessage(e), 'bad')
    }
  }

  const check = async (): Promise<void> => {
    setChecking(true)
    setError(null)
    try {
      setInfo(await api('updates:check'))
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setChecking(false)
    }
  }

  return (
    <>
      <div className="setting">
        <div>
          <p className="setting-name">
            Tally <span className="num">{version}</span>
          </p>
          <p className="muted small">Checking contacts GitHub only when you ask. Nothing is sent about you or your data.</p>
        </div>
        <button type="button" className="btn btn-secondary" onClick={check} disabled={checking} data-testid="check-updates">
          <Icon name="retry" size={16} /> {checking ? 'Checking…' : 'Check for updates'}
        </button>
      </div>
      {error ? <ErrorNote>{error}</ErrorNote> : null}
      {info ? (
        info.newer && info.latest ? (
          <div className="update-card" role="status">
            <p className="update-title">
              Tally <span className="num">{info.latest}</span> is available
              {info.publishedAt ? <span className="faint small"> · released {fmtDate(info.publishedAt)}</span> : null}
            </p>
            {info.notes ? <pre className="update-notes">{info.notes}</pre> : null}
            {info.inApp ? (
              <InAppUpdate progress={progress} onStart={updateNow} onInstall={() => void api('updates:install').catch((e: unknown) => toast(errorMessage(e), 'bad'))} />
            ) : null}
            {info.inApp && progress?.state !== 'error' ? null : (
            <ol className="update-steps">
              <li>Download the new version and close Tally.</li>
              <li>Install it over this one: run the installer on Windows, or replace the app in Applications on a Mac.</li>
              <li>Open Tally. It backs up your data, updates it for the new version if needed, and carries on where you left off.</li>
            </ol>
            )}
            <div className="row-actions">
              {info.download ? (
                <button
                  type="button"
                  className={info.inApp ? 'btn btn-ghost' : 'btn btn-primary'}
                  onClick={() => void api('updates:open', { url: info.download!.url }).catch((e: unknown) => toast(errorMessage(e), 'bad'))}
                >
                  <Icon name="download" size={16} /> Download {info.download.name}{' '}
                  <span className="faint-on">({fmtBytes(info.download.bytes)})</span>
                </button>
              ) : null}
              {info.pageUrl ? (
                <button type="button" className="btn btn-ghost" onClick={() => void api('updates:open', { url: info.pageUrl! })}>
                  <Icon name="external" size={16} /> Release page
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <p className="update-ok" role="status">
            <Icon name="check" size={16} /> {info.latest ? `You have the latest version (${info.current}).` : 'No releases have been published yet.'}
          </p>
        )
      ) : null}
      <div className="setting">
        <Toggle
          checked={auto === true}
          onChange={async (v) => {
            await api('updates:setAutoCheck', { enabled: v })
            reload()
          }}
          label="Check for updates when Tally starts"
          description="Off by default. When on, Tally asks GitHub for the latest version once at startup."
        />
      </div>
    </>
  )
}
