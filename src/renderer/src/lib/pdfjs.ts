import type * as Pdfjs from 'pdfjs-dist'
import type * as PdfViewerLib from 'pdfjs-dist/web/pdf_viewer.mjs'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import rendererUrl from 'pdfjs-dist/build/pdf.renderer.min.mjs?url'

export type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist'

export interface PdfjsLibs {
  lib: typeof Pdfjs
  viewer: typeof PdfViewerLib
}

let loading: Promise<PdfjsLibs> | null = null

/** Load PDF.js the first time a PDF is opened; the rest of the app doesn't wait for it. */
export function loadPdfjs(): Promise<PdfjsLibs> {
  loading ??= (async () => {
    const lib = await import('pdfjs-dist')
    // Its viewer reads the library from here.
    ;(globalThis as unknown as { pdfjsLib: typeof lib }).pdfjsLib = lib
    // Reading and drawing each get a worker, so scrolling stays smooth on a heavy page.
    lib.GlobalWorkerOptions.workerSrc = workerUrl
    lib.GlobalWorkerOptions.rendererSrc = rendererUrl
    return { lib, viewer: await import('pdfjs-dist/web/pdf_viewer.mjs') }
  })().catch((e: unknown) => {
    loading = null
    throw e
  })
  return loading
}

/** Where PDF.js finds what it needs for some PDFs. All bundled: nothing comes from the network. */
export function pdfOptions(data: Uint8Array) {
  const base = new URL('pdfjs/', document.baseURI).href
  return {
    // The bytes are handed over to the worker, so give it a copy.
    data: data.slice(),
    cMapUrl: `${base}cmaps/`,
    standardFontDataUrl: `${base}standard_fonts/`,
    wasmUrl: `${base}wasm/`,
    // The Content Security Policy forbids WebAssembly; the JavaScript decoders are used instead.
    useWasm: false,
    verbosity: 0
  }
}
