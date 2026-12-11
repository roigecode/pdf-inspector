# AGENTS.md — pdf-inspector

## What this is
PDF watermark reverse-engineering lab. Next.js 16 (App Router) + React 19 + TypeScript strict + Tailwind v4. **All PDF computation runs client-side** (Web Worker + WASM) — the server only serves pages and static assets (no backend, no auth), so hosting fits any free tier (user PDFs never leave the machine).

## Commands
- `npm run dev` — dev server, no configuration needed
- `npm run build` / `npm run lint` / `npx tsc --noEmit` — must all pass before committing
- `npm run test:e2e` — Playwright e2e against a prod build (decompile → deobfuscate → obfuscate raster+vector, byte-level assertions on the downloads). `npm run test:e2e:slow` adds the 10-page stress. Chromium install once: `npx playwright install chromium`
- `node scripts/make-sample.mjs [clean.pdf] ["Name"] ["email"]` — regenerate `public/sample-watermarked.pdf` (naive breakable stamp for the Deobfuscate demo; `test:e2e` runs it automatically)
- `cd scripts && uv sync && uv run test.py analyze in.pdf` — Python prototype CLI

## Architecture (DDD / hexagonal — keep the direction)
UI tabs → `src/lib/pipelineClient.ts` → `src/workers/pipeline.worker.ts` (composition root) → `application/useCases` → `domain/ports` ← `infrastructure` adapters.
The domain layer (`src/domain`) must never import Next.js, pdf-lib, pdfjs or platform APIs — types only. New capabilities go behind a port; adapters are interchangeable. UI ↔ worker messages carry the same `StreamEvent` union the old NDJSON stream used (`src/domain/watermark/events.ts`) — extend it there, not ad-hoc. There are no API routes; keep it that way.

## Conventions
- Theme: semantic CSS vars in `globals.css` (`bg-(--bg)` etc.) — no hardcoded palette classes in components.
- pdfjs in the browser: `src/infrastructure/pdf/pdfjsBrowser.ts` (pipeline worker: OffscreenCanvas factory, no-FontFace glyph rendering, `bytes.slice()` — pdfjs detaches buffers) and `src/lib/pdfjsClient.ts` (main-thread viewer). Bundled `standard_fonts`/`cmaps`/`iccs`/`wasm` are staged to `public/pdfjs/` by `scripts/copy-pdfjs-assets.mjs` (`predev`/`prebuild`, gitignored) and referenced by absolute URL in both bootstraps — keep them in sync or base-14 fonts/CJK/ICC silently degrade. pdf-lib streams are `PDFStream`, not `PDFDict` — normalize with `asPDFDict`. Inside the worker pdf.js runs in fake-worker mode (nested-worker spawn fails under the bundled worker runtime — expected; the "Setting up fake worker" console warning is benign).
- Raster pipeline (`LayeredWatermarkEmbedder.embedRaster`, all in the worker): pdf.js renders at 2× supersample onto OffscreenCanvas → Lanczos-3 shrink to 300 DPI via `@jsquash/resize` (WASM) → mark + stego dots drawn *after* the shrink (watermark font = DejaVuSans FontFace from `/fonts/`, staged by the copy script) → per-page codec: lossless Flate (pako level 9 — same zlib format as Node's deflateSync) unless >2× the JPEG, else JPEG q97 4:4:4 via `@jsquash/jpeg` (mozjpeg WASM: `chroma_subsample: 1` + `auto_subsample: false` + `progressive: false` — 0 aborts the encoder, auto_subsample silently downgrades to 4:2:0, progressive DCT is rejected by strict PDF consumers). Never use `canvas.toBlob`/`convertToBlob` JPEG for output pages — locked to 4:2:0 chroma even at q100 (smears colored text, blurs stego dots). Hi-res canvas capped at 40 Mpx (`RASTER_MAX_PIXELS`).
- Lossless embedding: `embedLossless`/`RawFlateImageEmbedder` deflate raw RGB at zlib level 9 via `PDFImage.of` + eager `image.embed()` (bypasses pdf-lib's embedPng PNG round-trip and its pako level-6). PNG row predictors were measured and rejected — they make AA text pages ~12% larger by destroying cross-row LZ77 matches.
- Memory: pdf.js retains render artifacts per page even after `page.cleanup()`; `embedRaster` destroys/reopens the document every 8 pages (`REOPEN_EVERY`) to bound it. The budget that matters now is the browser tab's (a 10-page 600→300 DPI job peaks around ~1.5 GB in-tab) — desktop Chromium handles it comfortably; oversized documents degrade to lower DPI via `RASTER_MAX_PIXELS` rather than OOMing.
- Tests: Playwright e2e in `tests/e2e/` (prod build, port 3100, single worker — raster jobs are memory-heavy). `tests/helpers/` is self-contained Node (no `@/` imports — Playwright doesn't resolve tsconfig paths); `pdfjsNode.ts` there is the old server pdfjs bootstrap kept for Node-side assertions (@napi-rs/canvas + sharp are devDependencies for exactly this). Verify changes against `public/sample-watermarked.pdf` end-to-end (decompile → remove → obfuscate → battery).
