import { useEffect, useMemo, useRef, useState } from 'react'
import { MAX_CSV_BYTES } from '../../../shared/api'
import type { CsvIssue, GenerateResult, ImportPreview, MarkingMode, ModuleRow, QuizAssets, QuizSettings } from '../../../shared/types'
import { GenerateForm, type GenerateBase } from '../components/GenerateForm'
import { ClaudeLogo } from '../components/Brand'
import { MakeWithClaude } from '../components/Claude'
import { api, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { ModuleDialog, nextColour } from '../components/ModuleForm'
import { QuestionPreview, SCORING_HINT, SCORING_LABEL } from '../components/QuestionView'
import { QuizAssetsProvider } from '../components/RichText'
import { Empty, ErrorNote, Field, Loading, Swatch, Toggle, useLoad, useToast } from '../components/ui'
import { fmtMarks, plural } from '../lib/format'
import { quizTitled, titleFor } from '../lib/importTitle'
import { go, href } from '../lib/router'

type Loaded = { filename: string; text: string; assets?: QuizAssets; settings?: { name: string; text: string } | null }

export function UploadPage({
  initialModule,
  materialIds = [],
  quizId = null,
  extend = false
}: {
  initialModule: number | null
  materialIds?: number[]
  quizId?: number | null
  extend?: boolean
}) {
  const [base, setBase] = useState<GenerateBase | null>(null)
  useEffect(() => {
    if (!quizId) return
    api('quizzes:detail', { id: quizId })
      .then((d) => setBase({ quizId: d.quiz.id, title: d.quiz.title, extend, generation: d.generation }))
      .catch(() => setBase(null))
  }, [quizId, extend])
  const { data: modules, reload } = useLoad(() => api('modules:list', { includeArchived: false }), [])
  const [moduleId, setModuleId] = useState<number | null>(initialModule)
  const [file, setFile] = useState<Loaded | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState<'version' | 'separate'>('version')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [creating, setCreating] = useState(false)
  const [method, setMethod] = useState<'ai' | 'file' | 'claude' | null>(materialIds.length || quizId ? 'ai' : null)
  const [aiInfo, setAiInfo] = useState<GenerateResult | null>(null)
  // Quiz settings chosen at import; only the ones touched are sent, so a new version keeps the rest.
  const [importSettings, setImportSettings] = useState<Partial<QuizSettings>>({})
  const toast = useToast()
  const dropRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (modules && moduleId === null && modules.length === 1) setModuleId(modules[0].id)
  }, [modules, moduleId])

  // Re-validate whenever the file or the target module changes. Nothing is saved here.
  useEffect(() => {
    if (!file || !moduleId) {
      setPreview(null)
      return
    }
    let live = true
    setBusy(true)
    setError(null)
    api('import:preview', { moduleId, filename: file.filename, text: file.text, assets: file.assets, settings: file.settings ?? null })
      .then((p) => {
        if (!live) return
        setPreview(p)
        setTitle(titleFor(file, p.suggestedTitle, aiInfo && { filename: aiInfo.filename, title: aiInfo.preview.suggestedTitle }, base))
        setMode('version')
      })
      .catch((e: unknown) => live && setError(errorMessage(e)))
      .finally(() => live && setBusy(false))
    return () => {
      live = false
    }
  }, [file, moduleId])

  const titleMatch = useMemo(() => {
    if (!preview) return null
    return quizTitled(preview.moduleQuizzes, title, base?.quizId ?? null)
  }, [preview, title, base])

  const accept = async (f: File): Promise<void> => {
    setError(null)
    if (/\.zip$/i.test(f.name)) {
      try {
        setFile(await api('import:openZip', { filename: f.name, bytes: new Uint8Array(await f.arrayBuffer()) }))
      } catch (e) {
        setError(errorMessage(e))
      }
      return
    }
    if (!/\.(csv|txt)$/i.test(f.name)) {
      setError(`“${f.name}” is not a CSV or .zip file. Export your spreadsheet as CSV (UTF-8) and try again.`)
      return
    }
    if (f.size > MAX_CSV_BYTES) {
      setError(`“${f.name}” is larger than ${MAX_CSV_BYTES / 1024 / 1024} MB. Split it into smaller quizzes.`)
      return
    }
    setFile({ filename: f.name, text: await f.text() })
  }

  const choose = async (): Promise<void> => {
    setError(null)
    try {
      const r = await api('import:pickFile')
      if (r) setFile(r)
    } catch (e) {
      setError(errorMessage(e))
    }
  }

  const save = async (): Promise<void> => {
    if (!preview || !file || !moduleId) return
    setBusy(true)
    setError(null)
    try {
      const asVersion = titleMatch !== null && mode === 'version'
      const res = await api('import:commit', {
        moduleId,
        filename: file.filename,
        text: file.text,
        assets: file.assets,
        title,
        mode: asVersion ? 'version' : 'new',
        targetQuizId: asVersion ? titleMatch.quizId : null,
        // The settings file's choices, then anything set here.
        settings: { ...(preview.fileSettings ?? {}), ...importSettings },
        generation: aiInfo && file.filename === aiInfo.filename && file.text === aiInfo.csv ? aiInfo.generation : null
      })
      toast(
        res.versionNo > 1 ? `Saved “${res.title}” as version ${res.versionNo}.` : `Imported “${res.title}”.`,
        'good'
      )
      go({ name: 'quiz', id: res.quizId })
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  const saveDraft = async (): Promise<void> => {
    if (!preview || !file || !moduleId) return
    setBusy(true)
    setError(null)
    try {
      const d = await api('drafts:save', {
        moduleId,
        text: file.text,
        assets: file.assets,
        title,
        settings: { ...(preview.fileSettings ?? {}), ...importSettings },
        generation: aiInfo && file.filename === aiInfo.filename && file.text === aiInfo.csv ? aiInfo.generation : null
      })
      toast(`Saved “${d.title}” to Drafts.`, 'good')
      go({ name: 'module', id: moduleId })
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
    }
  }

  if (!modules) return <Loading />
  const mod: ModuleRow | undefined = modules.find((m) => m.id === moduleId)
  const separateClash = titleMatch !== null && mode === 'separate'

  return (
    <div className="page upload">
      <header className="page-head">
        <div>
          <h1 className="page-title">New quiz</h1>
          <p className="lede">
            Generate one from a topic and your notes, or import a CSV file. Nothing is saved until you have checked it.
          </p>
        </div>
      </header>

      <ol className="upload-steps">
        <li className="upload-step">
          <div className="upload-step-n num">1</div>
          <div className="upload-step-body">
            <h2 className="h-step">Module</h2>
            {modules.length === 0 ? (
              <Empty
                title="You need a module first."
                action={
                  <button type="button" className="btn btn-primary" onClick={() => setCreating(true)}>
                    <Icon name="plus" size={16} /> Create a module
                  </button>
                }
              >
                Quizzes live inside modules, one per subject.
              </Empty>
            ) : (
              <div className="module-picker" role="radiogroup" aria-label="Module">
                {modules.map((m) => (
                  <label key={m.id} className={m.id === moduleId ? 'module-pick is-on' : 'module-pick'}>
                    <input type="radio" name="module" checked={m.id === moduleId} onChange={() => setModuleId(m.id)} />
                    <Swatch colour={m.colour} size={10} />
                    <span>{m.name}</span>
                    {m.code ? <span className="mono faint">{m.code}</span> : null}
                  </label>
                ))}
                <button type="button" className="module-pick module-pick-new" onClick={() => setCreating(true)}>
                  <Icon name="plus" size={14} /> New module
                </button>
              </div>
            )}
          </div>
        </li>

        <li className={moduleId ? 'upload-step' : 'upload-step is-disabled'}>
          <div className="upload-step-n num">2</div>
          <div className="upload-step-body">
            <h2 className="h-step">How</h2>
            <div className="method-cards" role="radiogroup" aria-label="How to create the quiz">
              <button
                type="button"
                role="radio"
                aria-checked={method === 'ai'}
                className={method === 'ai' ? 'method-card is-on' : 'method-card'}
                onClick={() => setMethod('ai')}
                data-testid="method-ai"
              >
                <span className="method-title">Generate with AI</span>
                <span className="method-body">Describe the topic, add notes or slides, choose multiple choice, written or mixed.</span>
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={method === 'file'}
                className={method === 'file' ? 'method-card is-on' : 'method-card'}
                onClick={() => setMethod('file')}
                data-testid="method-file"
              >
                <span className="method-title">Import a file</span>
                <span className="method-body">
                  A CSV in Tally’s format, from a spreadsheet or an AI chat. <a href={href({ name: 'help', section: 'csv' })} onClick={(e) => e.stopPropagation()}>Format</a>
                </span>
              </button>
              {!quizId ? (
                <button
                  type="button"
                  role="radio"
                  aria-checked={method === 'claude'}
                  className={method === 'claude' ? 'method-card is-on' : 'method-card'}
                  onClick={() => setMethod('claude')}
                  data-testid="method-claude"
                >
                  <span className="method-title method-title-brand">
                    <ClaudeLogo size={16} /> Make it with Claude
                  </span>
                  <span className="method-body">Ask Claude to write it from this module’s materials. It comes back here for you to check.</span>
                </button>
              ) : null}
            </div>
            {method === 'claude' && moduleId && mod ? <MakeWithClaude moduleId={moduleId} moduleName={mod.name} /> : null}
            {method === 'ai' && moduleId && (!quizId || base) ? (
              <GenerateForm
                moduleId={moduleId}
                preselected={materialIds}
                base={base}
                onGenerated={(r) => {
                  setAiInfo(r)
                  setFile({ filename: r.filename, text: r.csv, assets: r.preview.assets })
                }}
              />
            ) : null}
            {method === 'file' ? (
            <div
              ref={dropRef}
              className={dragging ? 'dropzone is-over' : 'dropzone'}
              onDragOver={(e) => {
                e.preventDefault()
                if (moduleId) setDragging(true)
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDragging(false)
                const f = e.dataTransfer.files[0]
                if (f && moduleId) void accept(f)
              }}
            >
              <Icon name="file" size={26} weight={1.5} />
              <p>
                {file ? (
                  <>
                    <span className="mono">{file.filename}</span>
                    <span className="faint">
                      {' '}
                      · {(new Blob([file.text]).size / 1024).toFixed(1)} KB
                      {file.assets && Object.keys(file.assets).length
                        ? ` · ${Object.keys(file.assets).length} ${Object.keys(file.assets).length === 1 ? 'image' : 'images'}`
                        : ''}
                    </span>
                  </>
                ) : (
                  'Drag a CSV file (or a .zip of a CSV and its images) here, or'
                )}
              </p>
              <button type="button" className="btn btn-secondary" onClick={choose} disabled={!moduleId || busy} data-testid="choose-csv">
                {file ? 'Choose a different file…' : 'Choose a file…'}
              </button>
            </div>
            ) : null}
          </div>
        </li>

        <li className={preview ? 'upload-step' : 'upload-step is-disabled'}>
          <div className="upload-step-n num">3</div>
          <div className="upload-step-body">
            <h2 className="h-step">Check and save</h2>
            {error ? <ErrorNote>{error}</ErrorNote> : null}
            {aiInfo && file && file.filename === aiInfo.filename ? (
              <div className="notice" role="status" data-testid="ai-generated">
                <Icon name="info" size={18} />
                <p>
                  {aiInfo.added !== null
                    ? `${aiInfo.added} new ${aiInfo.added === 1 ? 'question' : 'questions'} added to the existing ones, `
                    : 'Written '}
                  by <span className="mono">{aiInfo.model}</span> and checked against Tally’s rules.
                  {aiInfo.dropped ? ` ${aiInfo.dropped} ${aiInfo.dropped === 1 ? 'question that broke the rules was' : 'questions that broke the rules were'} left out.` : ''}
                  {aiInfo.truncated ? ' Your files were longer than the limit, so only the first part of each was used.' : ''} Read
                  the sample below before saving.
                </p>
              </div>
            ) : null}
            {busy && !preview ? <Loading label="Checking the file" /> : null}
            {preview ? <SettingsFileNote preview={preview} /> : null}
            {preview && !preview.ok ? <ImportErrors preview={preview} /> : null}
            {preview && preview.warnings.length ? (
              <ImportWarnings
                warnings={preview.warnings}
                onFixMaths={async () => {
                  if (!file) return
                  try {
                    const r = await api('import:fixMaths', { text: file.text })
                    if (r.changed) {
                      setFile({ ...file, text: r.text })
                      toast(`Wrote the maths as LaTeX in ${plural(r.changed, 'field')}. Check the preview before saving.`, 'good')
                    } else toast('Tally couldn’t rewrite that maths itself. Fix it in the file.', 'bad')
                  } catch (e) {
                    toast(errorMessage(e), 'bad')
                  }
                }}
              />
            ) : null}
            {preview && preview.ok ? (
              <div className="import-ok">
                <dl className="stat-strip">
                  <div>
                    <dt>Questions</dt>
                    <dd className="num">{preview.questionCount}</dd>
                  </div>
                  <div>
                    <dt>Total marks</dt>
                    <dd className="num">{fmtMarks(preview.totalMarks)}</dd>
                  </div>
                  <div>
                    <dt>Choose one</dt>
                    <dd className="num">{preview.singleCount}</dd>
                  </div>
                  <div>
                    <dt>Select all that apply</dt>
                    <dd className="num">{preview.multiCount}</dd>
                  </div>
                  {preview.shortCount ? (
                    <div>
                      <dt>Short answer</dt>
                      <dd className="num">{preview.shortCount}</dd>
                    </div>
                  ) : null}
                  {preview.matchCount ? (
                    <div>
                      <dt>Matching</dt>
                      <dd className="num">{preview.matchCount}</dd>
                    </div>
                  ) : null}
                  {preview.writtenCount ? (
                    <div>
                      <dt>Written</dt>
                      <dd className="num">{preview.writtenCount}</dd>
                    </div>
                  ) : null}
                  <div>
                    <dt>Topics</dt>
                    <dd className="num">{preview.topics.length || '—'}</dd>
                  </div>
                </dl>
                {preview.topics.length ? <p className="muted small">Topics: {preview.topics.join(', ')}</p> : null}

                {preview.duplicateOf ? (
                  <div className="notice" role="status" data-testid="duplicate">
                    <Icon name="info" size={18} />
                    <p>
                      This exact file is already in {mod?.name ?? 'this module'} as{' '}
                      <a href={href({ name: 'quiz', id: preview.duplicateOf.quizId })}>“{preview.duplicateOf.title}”</a> (version{' '}
                      {preview.duplicateOf.versionNo}). Nothing new to import.
                    </p>
                  </div>
                ) : (
                  <>
                    <Field label="Quiz title" htmlFor="quiz-title">
                      <input
                        id="quiz-title"
                        className="input input-title"
                        value={title}
                        maxLength={200}
                        onChange={(e) => setTitle(e.target.value)}
                      />
                    </Field>
                    {titleMatch ? (
                      <fieldset className="version-choice">
                        <legend>
                          A quiz called “{titleMatch.title}” is already in this module, with different questions.
                        </legend>
                        <label className={mode === 'version' ? 'choice is-on' : 'choice'}>
                          <input type="radio" name="vmode" checked={mode === 'version'} onChange={() => setMode('version')} />
                          <span>
                            <strong>Save as new version</strong>
                            <span className="muted">
                              Becomes version {titleMatch.versionNo + 1}. Past attempts keep pointing at the questions they were taken on.
                            </span>
                          </span>
                        </label>
                        <label className={mode === 'separate' ? 'choice is-on' : 'choice'}>
                          <input
                            type="radio"
                            name="vmode"
                            checked={mode === 'separate'}
                            onChange={() => {
                              setMode('separate')
                              setTitle(`${title.trim()} (2)`)
                            }}
                          />
                          <span>
                            <strong>Create separate quiz</strong>
                            <span className="muted">Keeps its own attempts and statistics. Give it a different title.</span>
                          </span>
                        </label>
                      </fieldset>
                    ) : null}
                    <ImportSettings value={importSettings} onChange={setImportSettings} newVersion={!!titleMatch && mode === 'version'} />
                    <div className="import-actions">
                      <button
                        type="button"
                        className="btn btn-primary btn-lg"
                        onClick={save}
                        disabled={busy || !title.trim() || separateClash}
                        data-testid="save-import"
                      >
                        {titleMatch && mode === 'version'
                          ? `Save as version ${titleMatch.versionNo + 1}`
                          : `Save ${plural(preview.questionCount, 'question')}`}
                      </button>
                      {!(titleMatch && mode === 'version') ? (
                        <button type="button" className="btn btn-secondary btn-lg" onClick={saveDraft} disabled={busy || !title.trim() || separateClash} data-testid="save-draft">
                          Save as draft
                        </button>
                      ) : null}
                      {separateClash ? <span className="muted small">Choose a title that isn’t already used.</span> : null}
                    </div>
                  </>
                )}

                <h3 className="mini-h">Sample questions</h3>
                <div className="sample-list">
                  <QuizAssetsProvider assets={preview.assets}>
                    {preview.sample.map((q) => (
                      <QuestionPreview key={q.row} q={q} />
                    ))}
                  </QuizAssetsProvider>
                </div>
              </div>
            ) : null}
          </div>
        </li>
      </ol>

      {creating ? (
        <ModuleDialog
          open
          onClose={() => setCreating(false)}
          suggestedColour={nextColour(modules.map((m) => m.colour))}
          onSaved={(m) => {
            setCreating(false)
            reload()
            setModuleId(m.id)
            toast(`Created ${m.name}.`, 'good')
          }}
        />
      ) : null}
    </div>
  )
}

/** The settings read from a file beside the CSV, if there was one. */
function SettingsFileNote({ preview }: { preview: ImportPreview }) {
  const file = preview.fileSettings
  if (!preview.settingsFile) return null
  const fileBits = file
    ? [
        file.scoring ? `scoring ${file.scoring}` : null,
        file.timeLimitMinutes !== undefined ? (file.timeLimitMinutes ? `${file.timeLimitMinutes} minutes` : 'no time limit') : null,
        file.warnUnanswered !== undefined ? (file.warnUnanswered ? 'warn about blanks' : 'no blank warning') : null,
        file.showPace ? 'show pace' : null,
        file.shuffleOptions === false ? 'answers in order' : null
      ].filter(Boolean)
    : []
  return (
    <p className="small muted" data-testid="settings-file">
      <Icon name="file" size={14} /> Settings from <span className="mono">{preview.settingsFile}</span>
      {fileBits.length ? `: ${fileBits.join(', ')}.` : '.'}
    </p>
  )
}

/** Worth knowing before saving, but no reason to refuse the file. */
function ImportWarnings({ warnings, onFixMaths }: { warnings: CsvIssue[]; onFixMaths: () => void }) {
  const plainMaths = warnings.some((w) => /maths written as plain text/.test(w.message))
  return (
    <details className="import-warnings" data-testid="import-warnings" open={warnings.length <= 3 || plainMaths}>
      <summary>
        <Icon name="warning" size={16} /> {plural(warnings.length, 'warning')}: the file can still be saved.
      </summary>
      {plainMaths ? (
        <p className="import-fix">
          Some maths is written as plain text, so it won’t be typeset.{' '}
          <button type="button" className="btn btn-secondary btn-sm" onClick={onFixMaths} data-testid="fix-maths">
            Write maths as LaTeX
          </button>
        </p>
      ) : null}
      <div className="table-wrap">
        <table className="table table-dense">
          <caption className="sr-only">Warnings</caption>
          <thead>
            <tr>
              <th scope="col" className="num-col">Row</th>
              <th scope="col">Column</th>
              <th scope="col">Note</th>
              <th scope="col">What to do</th>
            </tr>
          </thead>
          <tbody>
            {warnings.map((e, i) => (
              <tr key={i}>
                <td className="num-col num">{e.row ?? '—'}</td>
                <td className="mono">{e.column ?? '—'}</td>
                <td>{e.message}</td>
                <td className="muted">{e.fix}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  )
}

function ImportErrors({ preview }: { preview: ImportPreview }) {
  return (
    <div className="import-errors" data-testid="import-errors">
      <p className="import-errors-title">
        <Icon name="warning" size={18} />
        {plural(preview.errors.length, 'problem')} found. Nothing has been saved.
      </p>
      <div className="table-wrap">
        <table className="table table-dense">
          <caption className="sr-only">Problems in {preview.filename}</caption>
          <thead>
            <tr>
              <th scope="col" className="num-col">Row</th>
              <th scope="col">Column</th>
              <th scope="col">Problem</th>
              <th scope="col">How to fix it</th>
            </tr>
          </thead>
          <tbody>
            {preview.errors.map((e, i) => (
              <tr key={i}>
                <td className="num-col num">{e.row ?? '—'}</td>
                <td className="mono">{e.column ?? '—'}</td>
                <td>{e.message}</td>
                <td className="muted">{e.fix}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">
        Row numbers match your spreadsheet: the header is row 1. Fix the file, save it as CSV, and choose it again.
      </p>
    </div>
  )
}

/** Optional quiz settings at import: scoring, an exam time limit and whether answers may move. */
function ImportSettings({
  value,
  onChange,
  newVersion
}: {
  value: Partial<QuizSettings>
  onChange: (v: Partial<QuizSettings>) => void
  newVersion: boolean
}) {
  const scoring = value.scoring ?? null
  return (
    <details className="import-settings" data-testid="import-settings">
      <summary>Quiz settings (optional)</summary>
      <p className="muted small">
        {newVersion ? 'Leave these alone to keep the quiz’s current settings. ' : ''}You can change them later in Quiz settings.
      </p>
      <div className="import-settings-grid">
        <Field label="Scoring" hint={scoring ? SCORING_HINT[scoring] : 'All or nothing unless a question says otherwise.'} htmlFor="imp-scoring">
          <select
            id="imp-scoring"
            className="input"
            value={scoring ?? ''}
            onChange={(e) => {
              const { scoring: _drop, ...rest } = value
              onChange(e.target.value === '' ? rest : { ...rest, scoring: e.target.value as MarkingMode })
            }}
          >
            <option value="">{newVersion ? 'Keep as it is' : 'All or nothing (default)'}</option>
            {(['strict', 'moodle', 'custom', 'partial'] as const).map((m) => (
              <option key={m} value={m}>
                {SCORING_LABEL[m]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Exam time limit" hint="Minutes; leave empty for none." htmlFor="imp-limit">
          <input
            id="imp-limit"
            type="number"
            className="input input-num mono"
            min={1}
            max={600}
            placeholder="None"
            value={value.timeLimitMinutes ?? ''}
            onChange={(e) => {
              const n = Math.round(Number(e.target.value))
              onChange({ ...value, timeLimitMinutes: e.target.value === '' || !n ? null : Math.max(1, Math.min(600, n)) })
            }}
          />
        </Field>
      </div>
      <Toggle
        checked={value.shuffleOptions === false}
        onChange={(x) => onChange({ ...value, shuffleOptions: !x })}
        label="Keep answers in the CSV’s order"
        description="Never shuffle this quiz’s answers. Pinned answers stay put either way."
      />
    </details>
  )
}
