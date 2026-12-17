# PDF Inspector

Explore a PDF in five layers. Step 06 shows a second copy of the same page. Use the arrows to switch between copies and open HEX to inspect their bytes.

![Five PDF layers reveal the bytes for a DRAFT stamp. The Remove arrow points to the same page without the stamp. The Add arrow points back to the marked page.](public/social-preview.png)

**Deobfuscate** opens a PDF in the map. Select findings to remove, compare both versions and download a copy. **Obfuscate** embeds a raster or vector mark and runs four checks against the result. The browser processes your files locally in a worker.

[Visual tutorial](#visual-tutorial) · [PDF standards and removal experiments](docs/pdf-structure.md) · [Testing](#testing) · [Responsible use](#responsible-use-and-liability-waiver)

> **Educational and research use only.** This software is provided as is, without warranty,
> and the author accepts no liability for any damage or misuse. Only process documents you
> own or are explicitly authorized to modify. See
> [Responsible use and liability waiver](#responsible-use-and-liability-waiver).

## Quick start

```bash
npm install
npm run dev          # http://localhost:3000
```

Open [localhost:3000](http://localhost:3000) and follow the tutorial with the bundled report. To inspect your own PDF, choose **Open PDF** or drop it onto the map.

## Visual tutorial

Find the two `DRAFT` stamps on a one-page print report, remove them, then add a new mark and test it. Click any screenshot to see it at full size.

### 1. Compare the two pages

In **Deobfuscate**, drag the drawing to rotate it. The diamonds flag findings in **04 Content stream** and **05 Marked PDF**. Select **REMOVE** to inspect **06 Clean PDF**, then **ADD** to return to the stamped page. These arrows switch views without changing the file.

[![Six-step map with the stamped report on the left of the arrows and the same chart without stamps on the right](docs/tutorial/01-blueprint.png)](docs/tutorial/01-blueprint.png)

### 2. Find the bytes that draw the stamp

Select **04 Content stream** and open **HEX**. In this report, the highlighted bytes at `0x43` read `(DRAFT) Tj`. The string is the stamp text and `Tj` draws it. The offset is relative to the decoded stream.

[![HEX highlights the bytes 28 44 52 41 46 54 29 20 54 6A for the first DRAFT text operation](docs/tutorial/02-hex.png)](docs/tutorial/02-hex.png)

### 3. Check the finding

Close **HEX** and choose **Load sample file**. The panel on the right lists one `DRAFT` finding because both stamps use the same text. Leave that finding checked.

[![The decompiler feed shows DRAFT and the removal panel has the matching content stream finding selected](docs/tutorial/03-findings.png)](docs/tutorial/03-findings.png)

### 4. Inspect the original

Choose **Original**. One stamp crosses the heading and another crosses the bars. Check the highlighted areas before you select **Remove watermarks**. In other PDFs, the same text block can also contain body text.

[![Original report with two highlighted diagonal DRAFT stamps over the heading and bar chart](docs/tutorial/04-original.png)](docs/tutorial/04-original.png)

### 5. Verify the result and save a copy

**Compare** opens automatically. Both stamps should be gone on the right. Check that all nine bars and the total of 5,240 copies remain, then choose **Download clean PDF**. For your own PDFs, **Map** now shows the actual output as **06 Edited PDF**. Some marks may remain.

[![Side-by-side report with both stamps removed on the right and the original totals intact](docs/tutorial/05-compare.png)](docs/tutorial/05-compare.png)

### 6. Add a new watermark

Switch to **Obfuscate** and choose **Load sample file** for the clean report, or open the copy you just saved. Select **Balanced** to keep text selectable. Enter `Provisional` on the first line and choose **Embed watermark**. The **Maximum** profile turns each page into an image.

[![The vector profile is selected with Provisional entered as the watermark text](docs/tutorial/06-embed.png)](docs/tutorial/06-embed.png)

### 7. Read the test results

The app tests a copy of the marked file. In this example, **operator excision** reports **defeated** because PDF Inspector recognized and removed its own vector mark. If your readers can give up text selection, try the same report with **Maximum** and compare the results.

[![The new watermark appears on the report and the test summary flags operator excision as defeated](docs/tutorial/07-results.png)](docs/tutorial/07-results.png)

### 8. Inspect the new mark and download it

Choose **Map** and select **04 Content stream** to inspect the vector tiles. Use **SOURCE** to view the input page and **MARKED** to return to the output. **Download watermarked PDF** saves the marked version.

[![The output map highlights vector tile bytes and shows the marked report next to its source](docs/tutorial/08-output.png)](docs/tutorial/08-output.png)

## Site previews

For a custom domain, set `SITE_URL` to the public origin at build time. On Vercel the app uses the production domain by default. GitHub controls the preview for repository links separately. Its Social preview setting accepts [the same 1280 × 640 PNG](public/social-preview.png).

## How the pipeline works

The React components send local bytes through `PipelineWorkerClient` to the worker in `src/workers`. Use cases and ports live in `src/application`, with PDF.js and pdf-lib adapters in `src/infrastructure/pdf`. The worker returns progress and the final inspection report through `StreamEvent`. There are no upload endpoints.

- The report uses two diagonal DRAFT stamps. The separate test fixture uses a tiled name and email. The inspector checks text, style and repetition. A matched text block can contain other content, so review the comparison before relying on a result.
- The vector profile preserves selectable text. The inspector can now recognize this writer's fragmented tiles and dot grid. The raster profile flattens each page into pixels and loses selectable text.
- The four checks cover operator removal, pixel thresholding, repeated text and attribution read-back on a rendered page. They do not simulate a physical print and scan.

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
