# pdf-inspector

A PDF watermark **reverse-engineering lab**: decompile a PDF to its operators in real time,
see exactly how its watermark is built, remove it — then watermark a clean document back with
a mark engineered to survive the very attacks this tool performs.

- **Deobfuscate** — stream-decompile a PDF (operator-level), classify every watermark by
  *how it physically exists* in the file, highlight it on the rendered pages, and strip it.
- **Obfuscate** — embed a layered, removal-resistant watermark, then watch the tool
  **attack itself** to prove the mark survived.

Full-stack TypeScript app (Next.js 16 · React 19) with a DDD / hexagonal core. **Every PDF
computation runs client-side** — in a Web Worker with WASM codecs — so documents never leave
the user's machine. There is no backend, no login and no configuration: clone, install, run. The original Python prototype lives in `scripts/`.

> **Educational and research use only.** This software is provided as is, without warranty,
> and the author accepts no liability for any damage or misuse. Only process documents you
> own or are explicitly authorized to modify. See
> [Responsible use and liability waiver](#responsible-use-and-liability-waiver).

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

A sample watermarked PDF is bundled ("Load sample file" in the UI).

The UI ships dark by default with a light/dark theme toggle in the sidebar (persisted in
`localStorage`, no flash-of-wrong-theme).

```bash
npm run build        # production build (verified clean)
npx vercel           # deploy — repo root IS the app, no config needed
```

## Repository layout

```
src/                       # the app (frontend + client-side pipeline)
├── domain/watermark/      # pure domain — zero framework/IO imports
│   ├── model.ts           #   WatermarkFinding (6 classes), Removability, Quad, AttackReport…
│   ├── events.ts          #   StreamEvent union (the worker postMessage protocol)
│   └── ports.ts           #   PdfInspector · WatermarkRemover · WatermarkEmbedder · EventSink
├── application/
│   └── useCases.ts        # decompilePdf · deobfuscatePdf · obfuscatePdf (+ input validation)
├── infrastructure/pdf/    # adapters implementing the ports (browser-native)
│   ├── PdfJsInspector.ts        # decompiler: pdfjs operator lists + pdf-lib object walk
│   ├── PdfLibRemover.ts         # surgical removal per watermark class
│   ├── LayeredWatermarkEmbedder.ts  # raster-burn & vector-integrated profiles
│   ├── contentStream.ts         # content-stream surgery / safe splicing / censuses
│   └── pdfjsBrowser.ts          # pdfjs-in-a-worker bootstrap (OffscreenCanvas factory)
├── workers/pipeline.worker.ts   # composition root: runs the use cases off the main thread
├── lib/pipelineClient.ts        # main-thread worker client (runPipeline)
├── app/ + components/ + lib/    # the UI (sidebar: Deobfuscate / Obfuscate)
tests/
└── e2e/ + helpers/        # Playwright e2e (prod build) + Node-side byte assertions
scripts/
└── test.py                # original pikepdf CLI prototype (uv run test.py …)
```

Dependencies point inward: worker → use cases → ports ← adapters. The domain has no
idea pdfjs, pdf-lib or HTTP exist.

**Real-time without a backend:** progress events stream over `postMessage` from the
pipeline worker — the same `StreamEvent` union that used to travel as NDJSON over HTTP.
Everything is stateless: results come back as base64 events, so there is no storage to
provision and nothing to clean up.

## The six watermark classes (and the attack each one falls to)

| class | how it lives in the file | removal attack |
|---|---|---|
| `annotation` | `/Watermark` or `/Stamp` objects in `/Annots` | delete the object — trivial |
| `ocg` | content gated by an optional-content "layer" (`/OC … BDC … EMC`) | cut the span, drop the layer — trivial |
| `xobject` | reusable Form XObject painted via `Do` | delete the invocation + resource — trivial |
| `content-stream` | operators inline in `/Contents` | pattern-match excision of `BT..ET` blocks — heuristic |
| `raster` | burned into page pixels | image inpainting over body text — destructive |
| `invisible-text` | render mode `3 Tr`, white-on-white, 1pt glyphs | trivial once found; gone after any re-render |

Detection is structural, not keyword-only: a **repetition census** fingerprints any string
drawn ≥4×/page (catching personalized name/email tracers no keyword list anticipates), with
style corroboration (fill alpha `ca`, gray, rotation matrix) and a decompiled operator
trace for every finding.

## Why the sample watermark was breakable

The sample's mark is a personalized tiled stamp (name + email ×20/page, 45°, gray
`0.6 0.6 0.6`, `ca 0.3`). Six design mistakes made it trivially removable:

1. **Separable operators** — each tile is a self-contained `q … BT … ET … Q` block appended
   to the stream, never interleaved with body text → regex-level excision, zero collateral damage.
2. **Uniform style** — same gray, same alpha, same matrix on every tile → one signature matches all.
3. **Deterministic tiling** — identical string ~20×/page at regular offsets → the repetition
   census fingerprints the payload without any keyword list.
4. **Machine-readable payload** — literal `(…) Tj` strings → attacker knows exactly what to
   match and can verify removal.
5. **Single layer** — one content stream, no redundancy → one pass removes 100%.
6. **No coupling to content** — tiles float over margin space → removal destroys no information.

In short: it was a watermark *filed next to* the content, not *woven into* it.

## The Obfuscate defense-in-depth (why ours survives)

Each layer is designed to defeat a specific attack class above, and the app proves it by
running its own inspector + remover against the output ("self-attack").

**Maximum profile — raster burn (robustness ★★★★★)**
- Every page is re-rendered to pixels with the mark composited *crossing body text* —
  removal now requires inpainting over real glyphs, i.e. destroying the document.
- Plus a steganographic dot grid (printer-MIC style, pale-yellow ~1px dots encoding the
  recipient id with repetition) that survives print, scan and screenshots.

**Balanced profile — vector integrated (★★★☆)**
- Payload **fragmented** (name / email / `ref:` id chunks) so no string ever crosses the
  ≥4×/page repetition threshold our own census keys on.
- Tiles **woven through the content stream** — the producer's base stream is wrapped in
  `q..Q` (so a dangling CTM/clip can't corrupt placement) and shuffled op groups are
  placed before and after it; never one separable run.
- Per-tile jittered angle/gray/alpha/size from a PRNG seeded by the recipient id
  (the seed is itself forensic evidence); per-glyph `TJ` micro-kerning.
- Keeps text selectable. Residual risk: content-aware diffing or a full refry.

## The self-attack battery (4 independent families)

Every obfuscation run ends with the tool attacking its own output — not just with our
remover, but with a family per known attack class, reporting numbers rather than vibes:

1. **operator excision** — our surgical remover (regex-level attack on every class)
2. **pixel threshold filter** — the raster-class attack: light near-gray → white, scored
   against the clean original as *mark erasure %* vs *collateral damage %*. Raster tiles
   carry per-tile hue/alpha jitter precisely to defeat single-threshold filters.
3. **paranoid census** — threshold-2 repetition census diffed against a clean copy:
   what a better-equipped string attacker could locate (the vector profile honestly
   reports `partial` here: locating fragments is not removing them)
4. **attribution read-back** — the forensic guarantee: decode the stego dot grid from
   the final file's pixels. Recovers the recipient id at 100% bit agreement,
   parity-checked — proof the channel survives re-rendering, and by extension
   print/scan/screenshot.

**Honesty note:** absolute non-removability is impossible — the analog hole (screenshot,
print+scan) and OCR re-typesetting regenerate a clean document. The meaningful guarantee:
*removal requires destroying or re-authoring the content, and surviving copies stay
attributable.*

Key sources: Brassil et al. 1995 (line/word-shift coding) · FontCode (SIGGRAPH 2018) ·
Li et al. 2023 (print-scan-robust PDF watermarking) · Zhao et al. NeurIPS 2024 (invisible
marks are provably removable) · EFF printer yellow dots · Locklizard/Digify vendor practice.

## Testing

```bash
npm run test:e2e        # prod build + Playwright: decompile, deobfuscate, obfuscate
npm run test:e2e:slow   # adds the 10-page mixed text/photo raster stress
```

The suite drives the real UI in Chromium and asserts on the downloaded bytes: page counts,
per-page effective DPI (~300 ppi), per-page codec (lossless Flate vs JPEG), JPEG sampling
factors (4:4:4 only — 4:2:0 would blur the stego dots), payload removal, and selectable
text for the vector profile. Robustness (excision, pixel threshold, census, stego
read-back) is asserted through the app's own in-browser self-attack battery.

## Notes & limits

- No upload size cap server-side (files never leave the browser) — the practical limit is
  tab memory: the raster pipeline peaks around ~1.5 GB for a 10-page 600→300 DPI job.
  Oversized pages degrade to lower DPI via a 40 Mpx canvas budget instead of OOMing.
- In the pipeline worker, pdf.js runs in fake-worker mode (nested workers don't survive the
  bundled worker runtime) — the console warning is benign; throughput is unaffected.
- pdfjs *detaches* the ArrayBuffer you hand it (worker transfer) — adapters pass private copies.
- pdf-lib streams are `PDFStream` (not `PDFDict` subclasses) — normalize with `asPDFDict`.
- `@napi-rs/canvas` and `sharp` are devDependencies only (Node-side e2e assertions in
  `tests/helpers/`); nothing native ships to the browser.
- Results are returned in-worker (base64 events); nothing is stored anywhere.

## Python prototype

`scripts/test.py` (pikepdf) is the original CLI the app grew out of:

```bash
cd scripts
uv sync                       # creates .venv from pyproject/uv.lock
uv run test.py analyze in.pdf
uv run test.py remove  in.pdf out.pdf --types annotation,ocg,xobject,content
uv run test.py clean   in.pdf out.pdf
```

## Responsible use and liability waiver

pdf-inspector exists for **education and research** on how PDF watermarks are built, how
they fail, and how to make document marking more robust. By using, copying, modifying or
distributing this software you agree to the following:

1. **Authorized use only.** Use it only on documents you own, or that you have explicit
   permission from the rights holder to analyze or modify. Removing or altering watermarks,
   copyright notices or rights-management information from material you are not entitled
   to modify may be unlawful in your jurisdiction (for example under copyright and
   anti-circumvention laws). You alone are responsible for making sure your use is legal.
2. **No facilitation of infringement or fraud.** Do not use it to infringe copyright, evade
   licensing or attribution, leak confidential material, forge or tamper with documents,
   or deceive anyone about a document's origin or integrity.
3. **No warranty.** The software is provided "as is", without warranty of any kind, express
   or implied, including merchantability, fitness for a particular purpose,
   non-infringement, accuracy, or that a watermark it embeds or removes will behave as
   described. Results can be wrong or incomplete; always keep the original document.
4. **No liability.** To the maximum extent permitted by law, the author and contributors
   are not liable for any direct, indirect, incidental, special, consequential or punitive
   damages, data loss, legal claims or other liability arising from the use, misuse or
   inability to use this software, even if advised of the possibility of such damages.
5. **Indemnity.** You agree to hold the author and contributors harmless from any claim
   arising from your use of the software or your breach of these terms.
6. **Not legal advice.** Nothing in this repository is legal advice. If you are unsure
   whether a use is permitted, consult a qualified lawyer before proceeding.

This section supplements the [MIT License](LICENSE); where they overlap, the stricter
disclaimer applies.

## License

MIT, see [LICENSE](LICENSE). The bundled `assets/fonts/DejaVuSans.ttf` is under the DejaVu Fonts license ([assets/fonts/LICENSE-DejaVu.txt](assets/fonts/LICENSE-DejaVu.txt)).
