/**
 * LayeredWatermarkEmbedder — implements the WatermarkEmbedder port.
 *
 * Defense in depth, informed by the removal attacks in this same codebase
 * (each layer forces a different, more destructive attack):
 *
 *  Profile "raster" (maximum robustness)
 *    L1: every page is re-rendered to pixels with the visible mark composited
 *        in — removal now requires image inpainting over body text, i.e.
 *        content destruction. This is the vendor ceiling (Digify/DocSend).
 *    L3: a steganographic dot grid (printer-MIC style) encoding the recipient
 *        id with repetition — survives print, scan and screenshots.
 *
 *  Profile "vector" (keeps text selectable)
 *    L2: visible tiles woven around the page content (base stream wrapped in
 *        q..Q so producer graphics state can't corrupt placement), shuffled
 *        into groups before and after it — never one separable run.
 *        Each tile draws a *fragment* (name OR email OR an id chunk), so no
 *        string crosses the repetition threshold our own census keys on.
 *        Angle/gray/alpha/size are jittered per tile from a PRNG seeded by
 *        the recipient id (the seed is itself forensic evidence).
 *    L3: the same dot grid as vector micro-rects.
 *
 * Honesty note surfaced in the UI: absolute non-removability is impossible
 * (analog hole / OCR re-typeset). The claim is "removal requires destroying
 * or re-authoring the content, and surviving copies stay attributable".
 */
import { PDFArray, PDFDict, PDFDocument, PDFImage, PDFName, PDFRawStream, PngEmbedder, StandardFonts, decodePDFRawStream } from "pdf-lib";
import type { PDFContext, PDFRef } from "pdf-lib";
import resize from "@jsquash/resize";
import { encode as encodeJpeg } from "@jsquash/jpeg";
import { deflate } from "pako";
import type { EventSink, WatermarkEmbedder } from "@/application/ports";
import type { ObfuscationSpec } from "@/domain/watermark/model";
import { loadPdfjs, openDocument, createCanvas } from "./PdfJsWorkerRuntime";
import { bytesToLatin1, latin1ToBytes } from "./contentStream";
import { dotPositions, fnv1a, mulberry32 } from "./forensics";

/**
 * Payload fragments. The repetition census used by every automated remover
 * (ours included) keys on strings drawn >= 4 times per page — so we split the
 * payload into enough fragments that no fragment can cross that threshold.
 * `minFragments` is derived from the tile count of the page being watermarked.
 */
function buildFragments(spec: ObfuscationSpec, minFragments = 8): string[] {
  const id = spec.recipientId || "anon";
  const lines = spec.lines.filter((l) => l.trim());
  const chunksWanted = Math.max(1, minFragments - lines.length);
  const step = Math.max(2, Math.ceil(id.length / chunksWanted));
  const chunks: string[] = [];
  for (let i = 0; i < id.length; i += step) chunks.push(`ref:${id.slice(i, i + step)}`);
  return [...lines, ...chunks];
}

// Web workers have no system font list — without a bundled TTF registered
// into the worker's FontFaceSet, ctx.fillText() silently draws nothing (only
// the dot grid would survive). Loaded once per worker, cached as a promise.
let fontReady: Promise<boolean> | null = null;
function ensureWatermarkFont(): Promise<boolean> {
  if (!fontReady) {
    fontReady = (async () => {
      try {
        const res = await fetch("/fonts/DejaVuSans.ttf");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const face = await new FontFace("WatermarkSans", await res.arrayBuffer()).load();
        const fontSet = (globalThis as { fonts?: FontFaceSet }).fonts;
        if (!fontSet) throw new Error("FontFaceSet unavailable in this scope");
        fontSet.add(face);
        return true;
      } catch {
        return false; // fall back to the worker's default sans-serif
      }
    })();
  }
  return fontReady;
}

// Raster profile tuning (see embedRaster's docblock for the pipeline).
const RASTER_DPI = 300; // effective output resolution (print standard)
const RASTER_SSAA = 2; // supersampling factor for the pdf.js render
const RASTER_MAX_PIXELS = 40_000_000; // hi-res canvas budget (~160MB RGBA)
const RASTER_JPEG_QUALITY = 97;
const RASTER_LOSSLESS_MAX_RATIO = 2; // keep Flate unless >2x the JPEG size

type CanvasCtx = OffscreenCanvasRenderingContext2D;

/**
 * pdf.js toggles imageSmoothingEnabled per embedded image and *disables* it
 * whenever an image is drawn downscaled — high-res scans then get sampled
 * nearest-neighbor and alias. Pin smoothing on at the canvas's best filter
 * for the whole render; the Lanczos-3 shrink afterwards keeps text edges
 * honest.
 */
function pinImageSmoothing(ctx: CanvasCtx): CanvasCtx {
  return new Proxy(ctx, {
    get: (target, prop) => {
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set: (target, prop, value) => {
      if (prop === "imageSmoothingEnabled") return Reflect.set(target, prop, true);
      if (prop === "imageSmoothingQuality") return Reflect.set(target, prop, "high");
      return Reflect.set(target, prop, value);
    },
  });
}

/**
 * Lossless DeviceRGB image embedding at maximum deflate effort.
 *
 * pdf-lib's embedPng round-trips pixels through a PNG *file* (canvas PNG
 * encode, UPNG decode) and then re-deflates at pako's default level 6. We
 * already hold raw RGBA pixels, so we strip the (opaque) alpha, deflate once
 * at zlib level 9 (pako — same zlib-wrapped format as Node's deflateSync),
 * and emit the FlateDecode stream directly — smaller AND faster.
 * PNG row predictors were measured and rejected: on anti-aliased text they
 * destroy the cross-row LZ77 matches and made dense pages ~12% LARGER.
 */
// PngEmbedder's .d.ts marks the constructor private (the runtime class is
// not); widen it so we can extend. PDFImage.of asserts instanceof PngEmbedder,
// which is why this is a subclass rather than a standalone embedder.
const PngEmbedderBase = PngEmbedder as unknown as new (png: unknown) => PngEmbedder;

class RawFlateImageEmbedder extends PngEmbedderBase {
  constructor(
    private readonly compressed: Uint8Array,
    width: number,
    height: number,
  ) {
    // The base ctor only reads width/height/bitsPerComponent here; rgbChannel
    // is never touched because embedIntoContext is overridden below.
    super({ width, height, bitsPerComponent: 8 } as never);
  }

  embedIntoContext(context: PDFContext, ref?: PDFRef): Promise<PDFRef> {
    const xObject = PDFRawStream.of(
      context.obj({
        Type: "XObject",
        Subtype: "Image",
        Width: this.width,
        Height: this.height,
        ColorSpace: "DeviceRGB",
        BitsPerComponent: 8,
        Filter: "FlateDecode",
      }) as PDFDict,
      this.compressed,
    );
    if (ref) {
      context.assign(ref, xObject);
      return Promise.resolve(ref);
    }
    return Promise.resolve(context.register(xObject));
  }
}

function stripAlpha(rgba: Uint8ClampedArray): Uint8Array {
  const rgb = new Uint8Array((rgba.length / 4) * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  return rgb;
}

/** Lossless FlateDecode embedding at zlib level 9 (see RawFlateImageEmbedder). */
async function embedLossless(doc: PDFDocument, rgba: Uint8ClampedArray, width: number, height: number): Promise<{ image: PDFImage; bytes: number }> {
  const compressed = deflate(stripAlpha(rgba), { level: 9 });
  const ref = doc.context.nextRef();
  const image = PDFImage.of(ref, doc, new RawFlateImageEmbedder(compressed, width, height));
  // doc.embedPng/Jpg would push into doc.images so save() embeds it — we go
  // through PDFImage.of directly, so embed eagerly ourselves instead.
  await image.embed();
  return { image, bytes: compressed.length };
}

export class LayeredWatermarkEmbedder implements WatermarkEmbedder {
  async embed(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array> {
    return spec.profile === "raster" ? this.embedRaster(pdf, spec, sink) : this.embedVector(pdf, spec, sink);
  }

  // ------------------------------------------------------------- raster ----
  /**
   * Maximum-quality flattening pipeline (quality first, time second), running
   * entirely in a web worker:
   *
   *  1. pdf.js renders the page at 2x the target resolution (supersampling)
   *     onto an OffscreenCanvas, with image smoothing pinned on — pdf.js
   *     otherwise samples downscaled embedded images (hi-res scans) with
   *     nearest-neighbor.
   *  2. @jsquash/resize (WASM) shrinks to 300 DPI with Lanczos-3 — the filter
   *     choice that imaging literature converges on for document content.
   *  3. The watermark tiles and the stego dot grid are drawn AFTER the shrink,
   *     at final resolution, so small colored features stay pixel-exact.
   *  4. Per-page codec choice: lossless Flate when it costs at most ~2x the
   *     JPEG — text pages are usually *smaller* lossless — else JPEG q97 with
   *     4:4:4 chroma via @jsquash/jpeg (mozjpeg WASM). (Canvas-native JPEG
   *     encoding is stuck at 4:2:0 chroma subsampling even at q100, which
   *     smears colored text edges and blurs the stego dots — that path was
   *     the quality killer.)
   */
  private async embedRaster(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array> {
    const fontRegistered = await ensureWatermarkFont();
    const pdfjs = await loadPdfjs();
    const out = await PDFDocument.create();
    const rng = mulberry32(fnv1a(spec.recipientId));

    // pdf.js retains ~60MB of render artifacts per page even after
    // page.cleanup() (measured: 20-page job plateaued at 2.4GB; a bare canvas
    // loop stays flat at ~85MB, so the retention is pdf.js-side). Destroying
    // and reopening the document every few pages bounds peak memory on long
    // documents — a reopen costs ~100ms, a page render costs seconds.
    const REOPEN_EVERY = 8;
    let session = await openDocument(pdfjs, pdf);
    const numPages = session.doc.numPages;

    try {
      for (let p = 1; p <= numPages; p++) {
        if (p > 1 && (p - 1) % REOPEN_EVERY === 0) {
          await session.close();
          session = await openDocument(pdfjs, pdf);
        }
        sink.emit({ type: "status", stage: "burn", message: `page ${p}/${numPages}: rendering at ${2 * RASTER_DPI} DPI, shrinking to ${RASTER_DPI} DPI…` });
        const page = await session.doc.getPage(p);
        const baseVp = page.getViewport({ scale: 1 });

        // Hi-res canvas budget: cap supersampled pixels (A4/Letter get the
        // full 2x; posters degrade gracefully to lower DPI, floor ~144 DPI).
        let finalScale = RASTER_DPI / 72;
        let ssaa = RASTER_SSAA;
        if (baseVp.width * baseVp.height * (finalScale * ssaa) ** 2 > RASTER_MAX_PIXELS) {
          ssaa = 1;
          finalScale = Math.max(2, Math.sqrt(RASTER_MAX_PIXELS / (baseVp.width * baseVp.height)));
        }

        const hiVp = page.getViewport({ scale: finalScale * ssaa });
        const hiCanvas = createCanvas(Math.ceil(hiVp.width), Math.ceil(hiVp.height));
        const hiCtx = hiCanvas.getContext("2d")!;
        hiCtx.fillStyle = "#ffffff";
        hiCtx.fillRect(0, 0, hiCanvas.width, hiCanvas.height);
        await page.render({ canvasContext: pinImageSmoothing(hiCtx), viewport: hiVp, intent: "print" }).promise;
        // copy pixels out, then release pdf.js's per-page caches (necessary
        // but not sufficient — see the REOPEN_EVERY note above)
        const hiImg = hiCtx.getImageData(0, 0, hiCanvas.width, hiCanvas.height);
        page.cleanup();

        // Lanczos-3 shrink to final resolution, in WASM (skipped when SSAA
        // degraded — then hiImg is already at final resolution).
        const vp = page.getViewport({ scale: finalScale });
        const w = Math.ceil(vp.width);
        const h = Math.ceil(vp.height);
        const shrunk = ssaa > 1 ? await resize(hiImg, { width: w, height: h, method: "lanczos3" }) : hiImg;

        const canvas = createCanvas(w, h);
        const ctx = canvas.getContext("2d")!;
        ctx.putImageData(shrunk, 0, 0);

        // L1: tiled visible mark — grid tighter than typical text gaps, so
        // tiles cross body text: inpainting must hallucinate real glyphs.
        // Per-tile hue/alpha jitter defeats single-threshold pixel filters:
        // a uniform light-gray mark is one `near-gray -> white` pass away from
        // erasure, a spectrally diverse one is not.
        const lines = spec.lines.filter((l) => l.trim());
        if (lines.length) {
          const fontPx = 15 * finalScale;
          ctx.font = `${fontPx}px ${fontRegistered ? "WatermarkSans" : "sans-serif"}`;
          ctx.textAlign = "center";
          const stepX = (200 / spec.density) * finalScale;
          const stepY = (180 / spec.density) * finalScale;
          const rad = (spec.angleDeg * Math.PI) / 180;
          for (let y = -stepY; y < canvas.height + stepY; y += stepY) {
            for (let x = -stepX; x < canvas.width + stepX; x += stepX) {
              ctx.save();
              ctx.translate(x + (rng() - 0.5) * stepX * 0.25, y + (rng() - 0.5) * stepY * 0.25);
              ctx.rotate(rad);
              ctx.globalAlpha = Math.min(0.5, Math.max(0.06, spec.opacity * (0.75 + rng() * 0.6)));
              ctx.fillStyle = `hsl(${Math.floor(205 + rng() * 45)}, ${Math.floor(10 + rng() * 14)}%, ${Math.floor(30 + rng() * 18)}%)`;
              lines.forEach((line, li) => ctx.fillText(line, 0, li * fontPx * 1.2));
              ctx.restore();
            }
          }
        }

        // L3: steganographic dot grid — drawn post-shrink at final resolution
        // and stored losslessly or at 4:4:4 chroma, so the dots stay
        // pixel-exact instead of being blurred by subsampling (old 4:2:0 path).
        const dot = 1.4 * finalScale; // ~1.4pt sides, same physical size as before
        ctx.save();
        ctx.fillStyle = "rgba(185, 185, 55, 0.8)";
        for (const [dx, dy] of dotPositions(spec.recipientId, baseVp.width, baseVp.height).dots) {
          ctx.fillRect(dx * finalScale - dot / 2, dy * finalScale - dot / 2, dot, dot);
        }
        ctx.restore();

        // Per-page codec: lossless Flate (zlib-9) is typically *smaller* than
        // JPEG on text pages; cap its cost at 2x for photo-heavy pages.
        const finalPixels = ctx.getImageData(0, 0, w, h);
        // mozjpeg (WASM) at 4:4:4 chroma: chroma_subsample 1 (a libjpeg
        // sampling-factor enum: 1 = 1x1 = 4:4:4, 2 = 2x2 = 4:2:0 — 0 aborts
        // the encoder with "Bogus sampling factors"). auto_subsample must be
        // off or mozjpeg "helpfully" downgrades to 4:2:0. progressive off: a
        // sequential DCT stream, like the old sharp output — strict PDF
        // consumers reject progressive JPEG in DCTDecode.
        const jpeg = await encodeJpeg(finalPixels, {
          quality: RASTER_JPEG_QUALITY,
          auto_subsample: false,
          chroma_subsample: 1,
          progressive: false,
        });
        const flate = await embedLossless(out, finalPixels.data, w, h);
        const lossless = flate.bytes <= jpeg.byteLength * RASTER_LOSSLESS_MAX_RATIO;
        const img = lossless ? flate.image : await out.embedJpg(new Uint8Array(jpeg));
        sink.emit({
          type: "status",
          stage: "burn",
          message: `page ${p}/${numPages}: ${Math.round(finalScale * 72)} DPI, ${lossless ? "lossless Flate" : `JPEG q${RASTER_JPEG_QUALITY} 4:4:4`} (${(img.width / baseVp.width) * 72 | 0} ppi effective)`,
        });
        const pdfPage = out.addPage([baseVp.width, baseVp.height]);
        pdfPage.drawImage(img, { x: 0, y: 0, width: baseVp.width, height: baseVp.height });
      }
    } finally {
      await session.close();
    }

    this.stampMetadata(out, spec, "raster");
    return out.save();
  }

  // ------------------------------------------------------------- vector ----
  private async embedVector(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array> {
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
    const rng = mulberry32(fnv1a(spec.recipientId));
    const pages = doc.getPages();

    for (let p = 0; p < pages.length; p++) {
      const page = pages[p];
      sink.emit({ type: "status", stage: "splice", message: `page ${p + 1}/${pages.length}: weaving fragments into the content stream…` });
      const { width, height } = page.getSize();

      // register our own font + a small set of ExtGStates (alpha buckets)
      const font = doc.embedStandardFont(StandardFonts.Helvetica);
      const node = page.node;
      const resources = node.lookupMaybe(PDFName.of("Resources"), PDFDict) ?? (node.set(PDFName.of("Resources"), doc.context.obj({})), node.lookupMaybe(PDFName.of("Resources"), PDFDict)!);
      const fonts = resources.lookupMaybe(PDFName.of("Font"), PDFDict) ?? (resources.set(PDFName.of("Font"), doc.context.obj({})), resources.lookupMaybe(PDFName.of("Font"), PDFDict)!);
      const fontName = `WmF${p}`;
      fonts.set(PDFName.of(fontName), (font as { ref: unknown }).ref as never);

      const alphaBuckets = [spec.opacity, spec.opacity * 0.8, spec.opacity * 1.2, spec.opacity * 0.6].map((a) => Math.min(0.5, Math.max(0.04, a)));
      const gs = resources.lookupMaybe(PDFName.of("ExtGState"), PDFDict) ?? (resources.set(PDFName.of("ExtGState"), doc.context.obj({})), resources.lookupMaybe(PDFName.of("ExtGState"), PDFDict)!);
      const gsNames: string[] = [];
      alphaBuckets.forEach((a, i) => {
        const name = `WmG${p}_${i}`;
        const ref = doc.context.register(doc.context.obj({ Type: "ExtGState", ca: a, CA: a }));
        gs.set(PDFName.of(name), ref);
        gsNames.push(name);
      });

      // tile grid — count cells first, then derive enough fragments that none
      // crosses the remover's repetition census (>= 4 identical strings/page);
      // cells beyond fragments*3 are skipped rather than risking detection.
      const stepX = 230 / spec.density;
      const stepY = 200 / spec.density;
      const grid: Array<[number, number]> = [];
      for (let y = -stepY * 0.5; y < height + stepY; y += stepY) {
        for (let x = -stepX * 0.5; x < width + stepX; x += stepX) {
          grid.push([x, y]);
        }
      }
      const fragments = buildFragments(spec, Math.ceil(grid.length / 3));
      const tiles: string[] = [];
      const rad0 = (spec.angleDeg * Math.PI) / 180;
      for (let cell = 0; cell < grid.length && cell < fragments.length * 3; cell++) {
        const [x, y] = grid[cell];
        const text = fragments[cell % fragments.length];
        const jx = x + (rng() - 0.5) * stepX * 0.5;
        const jy = y + (rng() - 0.5) * stepY * 0.5;
        const rad = rad0 + ((rng() - 0.5) * 8 * Math.PI) / 180;
        const gray = 0.55 + rng() * 0.2;
        const size = 13 + Math.floor(rng() * 5);
        const gsName = gsNames[Math.floor(rng() * gsNames.length)];
        const cos = Math.cos(rad).toFixed(4);
        const sin = Math.sin(rad).toFixed(4);
        const nsin = (-Math.sin(rad)).toFixed(4);
        // per-glyph TJ array with micro-kerning — no contiguous literal to match
        const glyphs = [...text]
          .map((ch, i) => (i === 0 ? `(${this.escape(ch)})` : `${Math.floor(rng() * 50 - 25)} (${this.escape(ch)})`))
          .join(" ");
        tiles.push(
          `q ${gray.toFixed(2)} g /${gsName} gs ${cos} ${sin} ${nsin} ${cos} ${jx.toFixed(1)} ${jy.toFixed(1)} cm\n` +
            `BT /${fontName} ${size} Tf 1 0 0 1 0 0 Tm [${glyphs}] TJ ET\nQ\n`,
        );
      }

      // L3 dots as vector micro-rects (pale yellow, 0.9pt)
      const dots = dotPositions(spec.recipientId, width, height)
        .dots.map(([dx, dy]) => `q 0.85 0.85 0.55 rg ${dx.toFixed(1)} ${(height - dy).toFixed(1)} 0.9 0.9 re f Q\n`)
        .join("");

      // Weave the mark around the content WITHOUT inheriting its graphics
      // state: wrap the base stream in q..Q (discards any dangling CTM/clip —
      // Skia leaves a global Y-flip active), then place shuffled op groups
      // before AND after the wrap. Every op we emit runs under the default
      // CTM, so positions and the stego grid land exactly where computed.
      const blocks = [...tiles, dots];
      const contentsRef = node.get(PDFName.of("Contents"));
      const lookedUp = contentsRef ? doc.context.lookup(contentsRef) : null;
      const streams = lookedUp instanceof PDFArray
        ? lookedUp.asArray().map(ref => doc.context.lookup(ref))
        : lookedUp ? [lookedUp] : [];
      const base = streams.map(stream => {
        if (!(stream instanceof PDFRawStream)) throw new Error("Unsupported page content stream");
        return bytesToLatin1(decodePDFRawStream(stream).decode());
      }).join("\n");
      const groupCount = Math.min(4, blocks.length);
      const groups: string[] = Array.from({ length: groupCount }, () => "");
      blocks.forEach((b, i) => (groups[i % groupCount] += b));
      const merged = `${groups[0]}q\n${base}\nQ\n${groups.slice(1).join("")}`;
      const ref = doc.context.register(doc.context.flateStream(latin1ToBytes(merged)));
      node.set(PDFName.of("Contents"), ref);
    }

    this.stampMetadata(doc, spec, "vector");
    return doc.save();
  }

  private escape(ch: string): string {
    if (ch === "(" || ch === ")" || ch === "\\") return `\\${ch}`;
    if (ch === "@") return "\\100";
    if (ch === ".") return "\\056";
    return ch;
  }

  private stampMetadata(doc: PDFDocument, spec: ObfuscationSpec, profile: string): void {
    doc.setProducer("pdf-inspector layered watermark");
    doc.setCreator(`pdf-inspector (${profile} profile)`);
    doc.setModificationDate(new Date());
    // provenance channel in the Info dict — trivially strippable, so it only
    // ever complements the burned/spliced layers (research: metadata = decoy)
    const info = doc.context.trailerInfo.Info;
    try {
      const dict = doc.context.lookup(info) as PDFDict;
      dict.set(PDFName.of("WatermarkID"), doc.context.obj(spec.recipientId) as never);
    } catch {
      /* info dict absent — metadata layer is best-effort */
    }
  }
}
