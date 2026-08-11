/**
 * pdfjs-dist bootstrap for Node (test-side) usage.
 *
 * Restored from the pre-client-side-refactor server bootstrap
 * (src/infrastructure/pdf/pdfjsNode.ts in git history) so Playwright specs can
 * extract text and inspect pages in Node, outside the browser.
 *
 * The legacy build expects browser globals (DOMMatrix, Path2D, ...) which
 * @napi-rs/canvas provides; we polyfill them BEFORE importing pdfjs.
 * Rendering is done with a plain @napi-rs/canvas 2D context — no DOM needed.
 *
 * Self-contained on purpose: Playwright does not resolve the app's `@/` paths.
 */
import path from "node:path";
import { createCanvas, DOMMatrix, DOMPoint, DOMRect, ImageData, Path2D } from "@napi-rs/canvas";

const g = globalThis as Record<string, unknown>;
for (const [key, value] of Object.entries({ DOMMatrix, DOMPoint, DOMRect, Path2D, ImageData })) {
  if (!g[key]) g[key] = value;
}

export type PdfjsModule = typeof import("pdfjs-dist/legacy/build/pdf.mjs");

let cached: PdfjsModule | null = null;

export async function loadPdfjs(): Promise<PdfjsModule> {
  if (!cached) {
    cached = await import("pdfjs-dist/legacy/build/pdf.mjs");
  }
  return cached;
}

export interface NodePdfDocument {
  numPages: number;
  getPage(n: number): Promise<NodePdfPage>;
  destroy(): Promise<void>;
}

export interface NodePdfPage {
  view: [number, number, number, number];
  getViewport(opts: { scale: number }): { width: number; height: number };
  getOperatorList(): Promise<{ fnArray: ArrayLike<number>; argsArray: ArrayLike<unknown> }>;
  getTextContent(): Promise<{ items: Array<TextItemLike> }>;
  /** Releases the page's pdf.js-side caches (operator list, decoded images,
   * fonts). Without it a long render loop retains ~one page-render's worth
   * of memory per page and multi-page jobs OOM. */
  cleanup(): void;
  render(opts: {
    canvasContext: ReturnType<ReturnType<typeof createCanvas>["getContext"]>;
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

// pdf.js data files (base-14 font metrics/glyphs, CMaps, ICC profiles, wasm
// image decoders) straight from node_modules — pdf.js reads them with
// fs.readFile in Node. Playwright runs specs with cwd = repo root.
const PDFJS_DATA = path.join(process.cwd(), "node_modules", "pdfjs-dist");

export async function openDocument(pdfjs: PdfjsModule, bytes: Uint8Array) {
  const task = pdfjs.getDocument({
    // pdfjs *transfers* the ArrayBuffer to its worker, detaching the caller's
    // copy — always hand it a private slice.
    data: bytes.slice(),
    isEvalSupported: false,
    // Node has no Font Loading API; "true" only triggers an unimplemented
    // loadSystemFont path plus a slow per-font fallback round-trip.
    useSystemFonts: false,
    standardFontDataUrl: path.join(PDFJS_DATA, "standard_fonts") + "/",
    cMapUrl: path.join(PDFJS_DATA, "cmaps") + "/",
    cMapPacked: true,
    iccUrl: path.join(PDFJS_DATA, "iccs") + "/",
    wasmUrl: path.join(PDFJS_DATA, "wasm") + "/",
  } as Parameters<PdfjsModule["getDocument"]>[0]);
  const doc = await task.promise;
  return {
    doc: doc as unknown as NodePdfDocument & { numPages: number },
    async close() {
      await task.destroy();
    },
  };
}

export { createCanvas };
