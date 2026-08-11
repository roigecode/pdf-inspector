"use client";

import type { PDFDocumentProxy } from "pdfjs-dist";

/**
 * pdfjs-dist bootstrap for the browser. The module is imported lazily so it
 * never lands in the server bundle; the worker is served from /public.
 */
let pdfjsPromise: Promise<typeof import("pdfjs-dist")> | null = null;

export function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

/**
 * Open a PDF from local bytes. `bytes.slice()` passes a copy — pdfjs detaches
 * (transfers) the ArrayBuffer it receives, which would neuter the caller's copy.
 * `close()` tears down the document and its worker (pdfjs v6: destroy() lives
 * on the loading task, not on PDFDocumentProxy).
 */
export async function openPdf(
  bytes: Uint8Array,
): Promise<{ doc: PDFDocumentProxy; close: () => Promise<void> }> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({
    data: bytes.slice(),
    // Bundled pdf.js data files, staged into /public by
    // scripts/copy-pdfjs-assets.mjs — same set the pipeline worker uses.
    // Without them: wrong glyphs for non-embedded base-14 fonts, broken CJK
    // CMaps, no ICC color correction.
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    iccUrl: "/pdfjs/iccs/",
    wasmUrl: "/pdfjs/wasm/",
  });
  const doc = await task.promise;
  return { doc, close: () => task.destroy() };
}
