# AGENTS.md — pdf-inspector

## What this is
PDF watermark reverse-engineering lab. Next.js 16 (App Router) + React 19 + TypeScript strict + Tailwind v4. Deploys on Vercel serverless; repo root IS the app.

## Commands
- `npm run dev` — dev server (login: dev defaults `admin` / `pdf-inspector`, or `AUTH_USERNAME`/`AUTH_PASSWORD` env)
- `npm run build` / `npm run lint` / `npx tsc --noEmit` — must all pass before committing
- `node scripts/make-sample.mjs [clean.pdf] ["Name"] ["email"]` — regenerate `public/sample-watermarked.pdf` (naive breakable stamp for the Deobfuscate demo)
- `cd scripts && uv sync && uv run test.py analyze in.pdf` — Python prototype CLI

## Architecture (DDD / hexagonal — keep the direction)
`app/api` controllers → `application/useCases` → `domain/ports` ← `infrastructure` adapters.
The domain layer (`src/domain`) must never import Next.js, pdf-lib, pdfjs or Node APIs — types only. New capabilities go behind a port; adapters are interchangeable. UI talks to backends only via NDJSON streams (`src/lib/ndjson.ts`); event union lives in `src/domain/watermark/events.ts` — extend it there, not ad-hoc.

## Conventions
- Auth: `src/proxy.ts` gate + HMAC cookie (`src/interfaces/http/session.ts`); credentials via `AUTH_USERNAME`/`AUTH_PASSWORD`/`AUTH_SECRET` env. Never commit `.env`/`.env.local` (`.env.example` is the template).
- Theme: semantic CSS vars in `globals.css` (`bg-(--bg)` etc.) — no hardcoded palette classes in components.
- pdfjs in Node: polyfills + `bytes.slice()` in `src/infrastructure/pdf/pdfjsNode.ts` (pdfjs detaches buffers). pdf-lib streams are `PDFStream`, not `PDFDict` — normalize with `asPDFDict`.
- `@napi-rs/canvas` JPEG quality is 0–100, not 0–1.
- Tests: e2e is manual/Playwright-driven; verify changes against `public/sample-watermarked.pdf` end-to-end (decompile → remove → obfuscate → battery).
