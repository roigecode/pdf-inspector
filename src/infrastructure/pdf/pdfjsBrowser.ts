/**
 * pdfjs-dist bootstrap for browser Web Worker usage (the pipeline worker).
 *
 * The module is imported dynamically so it only ever lands in the worker
 * chunk; pdf.js spawns its own nested real worker from /pdf.worker.min.mjs
 * (nested workers are fine in Chromium/Firefox/modern Safari).
 *
 * Workers have no `document`, which the stock DOM factories dereference
 * (`DOMCanvasFactory._createCanvas`, `FontLoader.insertRule`, and the
 * `useWorkerFetch` auto-detect reads `document.baseURI`). We therefore pass
 * explicit factories and flags that mirror what the old Node pipeline used
 * (isNodeJS defaults): OffscreenCanvas-backed canvases, no-op SVG filters,
 * glyph-path text rendering instead of the Font Loading API, and worker-side
 * fetching of the bundled data files (served from /public/pdfjs).
 */
export type PdfjsModule = typeof import("pdfjs-dist");

let cached: Promise<PdfjsModule> | null = null;

export function loadPdfjs(): Promise<PdfjsModule> {
  if (!cached) {
    cached = import("pdfjs-dist").then((pdfjs) => {
      pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
      return pdfjs;
    });
  }
  return cached;
}

export interface BrowserPdfDocument {
  numPages: number;
  getPage(n: number): Promise<BrowserPdfPage>;
  destroy(): Promise<void>;
}

export interface BrowserPdfPage {
  view: [number, number, number, number];
  getViewport(opts: { scale: number }): { width: number; height: number };
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  getTextContent(): Promise<{ items: Array<TextItemLike> }>;
  /** Releases the page's pdf.js-side caches (operator list, decoded images,
   * fonts). Without it a long render loop retains ~one page-render's worth
   * of memory per page and multi-page jobs balloon. */
  cleanup(): void;
  render(opts: {
    canvasContext: OffscreenCanvasRenderingContext2D;
    viewport: { width: number; height: number };
    intent?: string;
  }): { promise: Promise<void> };
}

export interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

/** BaseCanvasFactory protocol over OffscreenCanvas (pdf.js instantiates it). */
class OffscreenCanvasFactory {
  create(width: number, height: number) {
    if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    const canvas = new OffscreenCanvas(width, height);
    return { canvas, context: canvas.getContext("2d", { willReadFrequently: true })! };
  }

  reset(pair: { canvas: OffscreenCanvas }, width: number, height: number) {
    if (!pair.canvas) throw new Error("Canvas is not specified");
    if (width <= 0 || height <= 0) throw new Error("Invalid canvas size");
    pair.canvas.width = width;
    pair.canvas.height = height;
  }

  destroy(pair: { canvas: OffscreenCanvas | null; context: unknown }) {
    if (!pair.canvas) throw new Error("Canvas is not specified");
    pair.canvas.width = pair.canvas.height = 0;
    pair.canvas = null;
    pair.context = null;
  }

  // pdf.js >= 6.5 resolves the render target via the factory. An OffscreenCanvas
  // that already has a 2d context returns that same context.
  getNoAlphaContext(canvas: OffscreenCanvas) {
    return canvas.getContext("2d", { alpha: false, willReadFrequently: true })!;
  }
}

/**
 * Same contract as pdf.js's BaseFilterFactory (what the Node pipeline used):
 * "none" for every filter — high-contrast/SVG filters are viewer features.
 */
class NoFilterFactory {
  addFilter(): string {
    return "none";
  }
  addHCMFilter(): string {
    return "none";
  }
  addAlphaFilter(): string {
    return "none";
  }
  addLuminosityFilter(): string {
    return "none";
  }
  addKnockoutFilter(): string {
    return "none";
  }
  addHighlightHCMFilter(): string {
    return "none";
  }
  addSelectionHCMFilter(): string {
    return "none";
  }
  addSelectionFilter(): string {
    return "none";
  }
  createSelectionStyle(): null {
    return null;
  }
  destroy(): void {}
}

// Bundled pdf.js data files (base-14 font metrics/glyphs, CMaps, ICC
// profiles, wasm image decoders), staged into /public by
// scripts/copy-pdfjs-assets.mjs and fetched by pdf.js's nested worker.
// Without them: wrong glyphs for non-embedded base-14 fonts, broken CJK
// CMaps, no ICC color correction, slower pure-JS JPX/JBIG2 decoders.
export async function openDocument(pdfjs: PdfjsModule, bytes: Uint8Array) {
  const task = pdfjs.getDocument({
    // pdfjs *transfers* the ArrayBuffer to its worker, detaching the caller's
    // copy — always hand it a private slice.
    data: bytes.slice(),
    isEvalSupported: false,
    // No `document` in a worker: render text from glyph paths (what the Node
    // pipeline produced) instead of registering FontFaces, and never probe
    // the system font list.
    disableFontFace: true,
    useSystemFonts: false,
    // Decode images with the bundled JS/wasm decoders — output parity with
    // the old Node pipeline (native ImageDecoder handles CMYK differently).
    isImageDecoderSupported: false,
    // Let pdf.js's nested worker fetch cmaps/fonts/icc/wasm itself; the
    // main-side DOMBinaryDataFactory auto-detect reads document.baseURI.
    useWorkerFetch: true,
    CanvasFactory: OffscreenCanvasFactory,
    FilterFactory: NoFilterFactory,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    iccUrl: "/pdfjs/iccs/",
    wasmUrl: "/pdfjs/wasm/",
  } as unknown as Parameters<PdfjsModule["getDocument"]>[0]);
  const doc = await task.promise;
  return {
    doc: doc as unknown as BrowserPdfDocument & { numPages: number },
    async close() {
      await task.destroy();
    },
  };
}

/** Drop-in for the old @napi-rs/canvas createCanvas at existing call sites. */
export function createCanvas(width: number, height: number): OffscreenCanvas {
  return new OffscreenCanvas(width, height);
}
