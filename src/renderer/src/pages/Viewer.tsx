import { useCallback, useEffect, useRef, useState } from 'react'
import type { PackPart, ViewerDocument, ViewerTarget } from '../../../shared/types'
import { api, errorCode, errorMessage } from '../api'
import { Icon } from '../components/Icon'
import { useDocMarks } from '../components/DocMarks'
import { PdfViewer, type Jump, type PdfProblem } from '../components/PdfViewer'
import { TextPages } from '../components/TextPages'
import { ErrorNote, Loading, Segmented, ToastProvider, useToast } from '../components/ui'
import { go, href, parseHash, useRoute } from '../lib/router'
import { ThemeProvider } from '../lib/theme'

const keyOf = (t: ViewerTarget): string => (t.kind === 'pack' ? `pack-${t.id}-${t.part}` : `${t.kind}-${t.id}`)

const PROBLEMS: Record<PdfProblem, string> = {
  damaged: 'This PDF is damaged, so its pages can’t be shown.',
  locked: 'This PDF is locked with a password, so its pages aren’t shown.'
}

/** Puts the document in a window of its own, to keep beside the questions. */
function NewWindow({ place, onOpened }: { place: () => string; onOpened?: () => void }) {
  const toast = useToast()
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      title="Open in its own window, to keep beside your questions"
      data-testid="viewer-window"
      onClick={() =>
        void api('viewer:window', { hash: place() })
          .then(onOpened)
          .catch((e: unknown) => toast(errorMessage(e), 'bad'))
      }
    >
      <Icon name="external" size={14} /> New window
    </button>
  )
}

/** A material, study pack or topic pack. Embedded with `compact` beside the results, or whole in ViewerPage. */
export function DocumentViewer({
  target,
  page,
  find,
  compact = false,
  onClose,
  onDocument,
  onPage
}: {
  target: ViewerTarget
  page: number | null
  find: string | null
  compact?: boolean
  onClose?: () => void
  onDocument?: (doc: ViewerDocument) => void
  onPage?: (page: number) => void
}) {
  const key = keyOf(target)
  const [loaded, setLoaded] = useState<{ key: string; doc: ViewerDocument } | null>(null)
  const [error, setError] = useState<{ message: string; gone: boolean } | null>(null)
  const [problem, setProblem] = useState<{ key: string; kind: PdfProblem } | null>(null)
  const [tries, setTries] = useState(0)
  const [jump, setJump] = useState<Jump>({ page, find, n: 0 })
  const told = useRef(onDocument)
  useEffect(() => {
    told.current = onDocument
  })

  useEffect(() => setJump((j) => (j.page === page && j.find === find ? j : { page, find, n: j.n + 1 })), [page, find])
  // The address may name the same place twice (the reader has moved on since): go there again.
  useEffect(() => {
    if (compact) return
    const on = (): void => {
      const r = parseHash(location.hash)
      if (r.name === 'view' && keyOf(r.target) === key) setJump((j) => ({ page: r.page, find: r.find, n: j.n + 1 }))
    }
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [compact, key])

  useEffect(() => {
    let live = true
    setError(null)
    setProblem(null)
    api('viewer:open', target)
      .then((doc) => {
        if (!live) return
        setLoaded({ key, doc })
        told.current?.(doc)
      })
      .catch((e: unknown) => {
        if (live) setError({ message: errorMessage(e), gone: errorCode(e) === 'NOT_FOUND' })
      })
    return () => {
      live = false
    }
    // `key` stands for the target, which is a new object each time.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, tries])

  const doc = loaded?.key === key ? loaded.doc : null
  const trouble = problem?.key === key ? problem.kind : null
  const onProblem = useCallback((kind: PdfProblem) => setProblem({ key, kind }), [key])
  const note = trouble ? `${PROBLEMS[trouble]}${doc?.pages.length ? ' This is the text Tally read from it.' : ' Try opening the original file in another app.'}` : doc?.note
  const asPdf = !!doc?.pdf && !trouble
  const materialId = target.kind === 'material' ? target.id : null
  const { marks, ask, quiz } = useDocMarks(materialId, doc, asPdf)
  // A window of its own opens at the page being read here.
  const reading = useRef<number | null>(null)
  useEffect(() => {
    reading.current = null
  }, [key, page, find])
  const toldPage = useRef(onPage)
  useEffect(() => {
    toldPage.current = onPage
  })
  const turned = useCallback((n: number) => {
    reading.current = n
    toldPage.current?.(n)
  }, [])
  const docKey = doc ? `${key}:${doc.filename}` : key

  return (
    <div className={compact ? 'document-viewer is-compact' : 'document-viewer'} data-testid="document-viewer">
      {compact ? (
        <header className="compact-head">
          <h2 title={doc?.title}>{doc?.title ?? 'Source'}</h2>
          <NewWindow
            place={() => {
              const at = reading.current ?? page
              return href({ name: 'view', target, page: at, find: at === page ? find : null })
            }}
            onOpened={onClose}
          />
          <a className="btn btn-ghost btn-sm" href={href({ name: 'view', target, page, find })} data-testid="viewer-full">
            Full page
          </a>
          {onClose ? (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close" title="Close (Esc)">
              <Icon name="close" />
            </button>
          ) : null}
        </header>
      ) : null}
      {error ? (
        <div className="viewer-message">
          <ErrorNote>
            {error.message}
            {error.gone ? null : (
              <div>
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setTries((n) => n + 1)}>
                  Try again
                </button>
              </div>
            )}
          </ErrorNote>
        </div>
      ) : !doc ? (
        <Loading label="Opening the document" />
      ) : (
        <>
          {note ? (
            <p className="viewer-note" role="status" data-testid="viewer-note">
              <Icon name="info" size={16} /> {note}
            </p>
          ) : null}
          {doc.pdf && !trouble ? (
            <div className="viewer-with-ask">
              <PdfViewer key={key} data={doc.pdf} docKey={docKey} jump={jump} compact={compact} materialId={materialId} marks={marks} onPage={turned} onProblem={onProblem} />
              {ask}
            </div>
          ) : doc.pages.length ? (
            <div className="viewer-with-ask">
              <TextPages key={key} pages={doc.pages} docKey={docKey} jump={jump} compact={compact} materialId={materialId} marks={marks} onPage={turned} />
              {ask}
            </div>
          ) : note ? null : (
            <p className="viewer-note">There is nothing to show for this document.</p>
          )}
          {quiz}
        </>
      )}
    </div>
  )
}

/** The document viewer on a page of its own. */
export function ViewerPage({ target, page, find, ownWindow = false }: { target: ViewerTarget; page: number | null; find: string | null; /** In the viewer's own window: nowhere to go back to. */ ownWindow?: boolean }) {
  const [doc, setDoc] = useState<ViewerDocument | null>(null)
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const key = keyOf(target)

  // Keep the page being read in the address, so coming back to it opens the same place.
  const timer = useRef(0)
  const start = useRef({ page, find })
  useEffect(() => {
    start.current = { page, find }
  }, [page, find])
  const onPage = useCallback(
    (n: number): void => {
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => {
        const r = parseHash(location.hash)
        if (r.name !== 'view' || keyOf(r.target) !== key) return
        history.replaceState(history.state, '', href({ name: 'view', target: r.target, page: n, find: n === start.current.page ? start.current.find : null }))
      }, 250)
    },
    [key]
  )
  useEffect(() => () => window.clearTimeout(timer.current), [key])

  // The window is named after its document.
  useEffect(() => {
    if (ownWindow && doc) document.title = doc.title
  }, [ownWindow, doc])

  const back = (): void => {
    if (history.length > 1) history.back()
    else if (doc) go({ name: 'module', id: doc.moduleId })
    else go({ name: 'modules' })
  }
  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      const r = await api('viewer:save', target)
      if (r) toast(`Saved to ${r.path}.`, 'good')
    } catch (e) {
      toast(errorMessage(e), 'bad')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="viewer-screen">
      <header className="viewer-head">
        {ownWindow ? null : <button type="button" className="icon-btn" onClick={back} aria-label="Back" title="Back" data-testid="viewer-back">
          <Icon name="arrowLeft" />
        </button>}
        <div className="viewer-title">
          <h1 title={doc?.title}>{doc?.title ?? 'Document'}</h1>
          {doc ? (
            <span className="viewer-where">
              <a className="small" href={href({ name: 'module', id: doc.moduleId })}>
                {doc.moduleName}
              </a>
              {target.kind === 'topic' ? <span className="tag">Topic pack</span> : null}
            </span>
          ) : null}
        </div>
        {target.kind === 'pack' ? (
          <Segmented<PackPart>
            label="Part of the study pack"
            value={target.part}
            onChange={(part) => go({ name: 'view', target: { ...target, part }, page: null, find: null }, true)}
            options={[
              { value: 'report', label: 'Report' },
              { value: 'slides', label: 'Slides' }
            ]}
          />
        ) : null}
        {ownWindow ? null : <NewWindow place={() => location.hash} />}
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void save()} disabled={!doc || saving} data-testid="viewer-save">
          <Icon name="download" size={15} /> {target.kind === 'topic' ? 'Save as PDF' : 'Save a copy'}
        </button>
      </header>
      <DocumentViewer target={target} page={page} find={find} onDocument={setDoc} onPage={onPage} />
    </div>
  )
}

/** The viewer in a window of its own, beside the main one. Links to other pages open in the main window. */
export function ViewerWindow() {
  const route = useRoute()
  const [shown, setShown] = useState(route.name === 'view' ? route : null)
  useEffect(() => {
    if (route.name === 'view') return setShown(route)
    void api('viewer:showInMain', { hash: location.hash || '#/' }).catch(() => undefined)
    if (shown) history.replaceState(null, '', href(shown))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route])
  return (
    <ToastProvider>
      <ThemeProvider initial="system" persist={false}>
        <main id="main" className="main viewer-window">
          {shown ? <ViewerPage target={shown.target} page={shown.page} find={shown.find} key={keyOf(shown.target)} ownWindow /> : null}
        </main>
      </ThemeProvider>
    </ToastProvider>
  )
}
