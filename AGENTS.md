# AGENTS.md — pdf-inspector

## What this is
PDF watermark reverse-engineering lab. Next.js 16 (App Router) + React 19 + TypeScript strict + Tailwind v4. Deploys on Vercel serverless; repo root IS the app.

## Commands
- `npm run dev` — dev server (login: dev defaults `admin` / `pdf-inspector`, or `AUTH_USERNAME`/`AUTH_PASSWORD` env)
- `npm run build` / `npm run lint` / `npx tsc --noEmit` — must all pass before committing
- `node scripts/make-sample.mjs [clean.pdf] ["Name"] ["email"]` — regenerate `public/sample-watermarked.pdf` (naive breakable stamp for the Deobfuscate demo)
- `npx tsx scripts/verify-raster.mts` — end-to-end check of the raster profile against `public/test_document_original.pdf`: effective DPI, per-page codec, stego read-back, threshold attack; dumps page-1 pixels to /tmp
- `npx tsx scripts/verify-multipage.mts` — 10-page mixed text/photo stress: per-page codec/DPI, dot read-back, runtime + RSS. Run after touching the render loop.
- `cd scripts && uv sync && uv run test.py analyze in.pdf` — Python prototype CLI

## Architecture (DDD / hexagonal — keep the direction)
`app/api` controllers → `application/useCases` → `domain/ports` ← `infrastructure` adapters.
The domain layer (`src/domain`) must never import Next.js, pdf-lib, pdfjs or Node APIs — types only. New capabilities go behind a port; adapters are interchangeable. UI talks to backends only via NDJSON streams (`src/lib/ndjson.ts`); event union lives in `src/domain/watermark/events.ts` — extend it there, not ad-hoc.

## Conventions
- Auth: `src/proxy.ts` gate + HMAC cookie (`src/interfaces/http/session.ts`); credentials via `AUTH_USERNAME`/`AUTH_PASSWORD`/`AUTH_SECRET` env. Never commit `.env`/`.env.local` (`.env.example` is the template).
- Theme: semantic CSS vars in `globals.css` (`bg-(--bg)` etc.) — no hardcoded palette classes in components.
- pdfjs in Node: polyfills + `bytes.slice()` in `src/infrastructure/pdf/pdfjsNode.ts` (pdfjs detaches buffers). Bundled `standard_fonts`/`cmaps`/`iccs`/`wasm` dirs are wired via `openDocument` + `outputFileTracingIncludes` — keep them in sync or base-14 fonts/CJK/ICC silently degrade. pdf-lib streams are `PDFStream`, not `PDFDict` — normalize with `asPDFDict`.
- Raster pipeline (`LayeredWatermarkEmbedder.embedRaster`): pdf.js renders at 2× supersample → sharp Lanczos-3 shrink to 300 DPI → mark + stego dots drawn *after* the shrink → per-page codec: lossless Flate unless >2× the JPEG, else JPEG q97 4:4:4 via sharp. Never use Skia/`@napi-rs/canvas` JPEG for output pages — it is locked to 4:2:0 chroma even at q100 (smears colored text, blurs stego dots). Hi-res canvas is capped at 40 Mpx (`RASTER_MAX_PIXELS`) for oversized pages.
- Lossless embedding: `embedLossless`/`RawFlateImageEmbedder` deflate raw RGB at zlib level 9 via `PDFImage.of` + eager `image.embed()` (bypasses pdf-lib's embedPng PNG round-trip and its pako level-6). PNG row predictors were measured and rejected — they make AA text pages ~12% larger by destroying cross-row LZ77 matches.
- Memory: pdf.js retains render artifacts per page even after `page.cleanup()`; `embedRaster` destroys/reopens the document every 8 pages (`REOPEN_EVERY`) to bound it. Measured on Linux (2GB cgroup, node:20, 10 mixed pages at 600→300 DPI): steady RSS ~1.2GB, cgroup peak 1.75GB — fits Vercel's 2GB tier with ~250MB headroom, so concurrent heavy jobs on one fluid-compute instance can still OOM; use the 4GB tier or limit concurrency for big workloads. Don't trust macOS RSS for this pipeline (climbs to 2.6GB+ from allocator/retention noise; Linux behaves differently).
- Tests: e2e is manual/Playwright-driven; verify changes against `public/sample-watermarked.pdf` end-to-end (decompile → remove → obfuscate → battery).
