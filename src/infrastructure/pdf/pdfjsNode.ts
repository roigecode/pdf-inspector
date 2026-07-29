/**
 * pdfjs-dist bootstrap for Node (server) usage.
 *
 * The legacy build expects browser globals (DOMMatrix, Path2D, ...) which
 * @napi-rs/canvas provides; we polyfill them BEFORE importing pdfjs.
 * Rendering is done with a plain @napi-rs/canvas 2D context — no DOM needed.
 */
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
  render(opts: {
    canvasContext: ReturnType<ReturnType<typeof createCanvas>["getContext"]>;
    viewport: { width: number; height: number };
  }): { promise: Promise<void> };
}

export interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
  height: number;
}

export async function openDocument(pdfjs: PdfjsModule, bytes: Uint8Array) {
  const task = pdfjs.getDocument({
    // pdfjs *transfers* the ArrayBuffer to its worker, detaching the caller's
    // copy — always hand it a private slice.
    data: bytes.slice(),
    isEvalSupported: false,
    useSystemFonts: true,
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
