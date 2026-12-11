/**
 * copy-pdfjs-assets.mjs — stage the static files the browser pipeline needs.
 *
 * The PDF pipeline now runs fully client-side (web worker), so the pdf.js
 * data files that used to be read from node_modules on the server must be
 * served from /public instead:
 *
 *   public/pdfjs/standard_fonts  base-14 font metrics/glyphs (wrong glyphs without)
 *   public/pdfjs/cmaps           CJK CMaps (packed .bcmap)
 *   public/pdfjs/iccs            ICC color profiles
 *   public/pdfjs/wasm            JPX/JBIG2/OpenJPEG wasm decoders
 *   public/fonts/DejaVuSans.ttf  watermark font for canvas fillText in the worker
 *   public/pdf.worker.min.mjs    pdf.js worker; must match the installed API version
 *
 * Wired as `predev` / `prebuild`; the targets are gitignored build artifacts.
 */
import { cpSync, rmSync } from "node:fs";

const copies = [
  ["node_modules/pdfjs-dist/standard_fonts", "public/pdfjs/standard_fonts"],
  ["node_modules/pdfjs-dist/cmaps", "public/pdfjs/cmaps"],
  ["node_modules/pdfjs-dist/iccs", "public/pdfjs/iccs"],
  ["node_modules/pdfjs-dist/wasm", "public/pdfjs/wasm"],
  ["assets/fonts/DejaVuSans.ttf", "public/fonts/DejaVuSans.ttf"],
  ["node_modules/pdfjs-dist/build/pdf.worker.min.mjs", "public/pdf.worker.min.mjs"],
];

for (const [src, dest] of copies) {
  rmSync(dest, { recursive: true, force: true });
  cpSync(src, dest, { recursive: true });
  console.log(`copied ${src} -> ${dest}`);
}
