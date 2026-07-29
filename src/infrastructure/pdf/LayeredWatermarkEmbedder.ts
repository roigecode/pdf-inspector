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
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, StandardFonts, decodePDFRawStream } from "pdf-lib";
import { GlobalFonts } from "@napi-rs/canvas";
import path from "node:path";
import type { EventSink, WatermarkEmbedder } from "@/domain/watermark/ports";
import type { ObfuscationSpec } from "@/domain/watermark/model";
import { loadPdfjs, openDocument, createCanvas } from "./pdfjsNode";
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

// Serverless runtimes ship zero system fonts — without a bundled TTF,
// ctx.fillText() silently draws nothing (only the dot grid survived in prod).
let fontRegistered = false;
function ensureWatermarkFont(): void {
  if (fontRegistered) return;
  try {
    GlobalFonts.registerFromPath(path.join(process.cwd(), "assets", "fonts", "DejaVuSans.ttf"), "WatermarkSans");
    fontRegistered = true;
  } catch {
    /* local dev has system fonts as fallback */
  }
}

export class LayeredWatermarkEmbedder implements WatermarkEmbedder {
  async embed(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array> {
    return spec.profile === "raster" ? this.embedRaster(pdf, spec, sink) : this.embedVector(pdf, spec, sink);
  }

  // ------------------------------------------------------------- raster ----
  private async embedRaster(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array> {
    ensureWatermarkFont();
    const pdfjs = await loadPdfjs();
    const { doc, close } = await openDocument(pdfjs, pdf);
    const out = await PDFDocument.create();
    const rng = mulberry32(fnv1a(spec.recipientId));
    const scale = 2; // ~144 DPI — readable, compact enough for serverless

    try {
      for (let p = 1; p <= doc.numPages; p++) {
        sink.emit({ type: "status", stage: "burn", message: `page ${p}/${doc.numPages}: rendering and burning mark into pixels…` });
        const page = await doc.getPage(p);
        const vp = page.getViewport({ scale });
        const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await page.render({ canvasContext: ctx, viewport: vp }).promise;

        // L1: tiled visible mark — grid tighter than typical text gaps, so
        // tiles cross body text: inpainting must hallucinate real glyphs.
        // Per-tile hue/alpha jitter defeats single-threshold pixel filters:
        // a uniform light-gray mark is one `near-gray -> white` pass away from
        // erasure, a spectrally diverse one is not.
        const lines = spec.lines.filter((l) => l.trim());
        if (lines.length) {
          const fontPx = 15 * scale;
          ctx.font = `${fontPx}px ${fontRegistered ? "WatermarkSans" : "sans-serif"}`;
          ctx.textAlign = "center";
          const stepX = (200 / spec.density) * scale;
          const stepY = (180 / spec.density) * scale;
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

        // L3: steganographic dot grid — saturated enough to survive JPEG's
        // 4:2:0 chroma subsampling; pale yellow, survives print/scan.
        ctx.save();
        ctx.fillStyle = "rgba(185, 185, 55, 0.8)";
        for (const [dx, dy] of dotPositions(spec.recipientId, vp.width / scale, vp.height / scale).dots) {
          ctx.fillRect(dx * scale - 1.4, dy * scale - 1.4, 2.8, 2.8);
        }
        ctx.restore();

        const jpeg = canvas.toBuffer("image/jpeg", 92); // quality is 0-100 here
        const img = await out.embedJpg(jpeg);
        const w = vp.width / scale;
        const h = vp.height / scale;
        const pdfPage = out.addPage([w, h]);
        pdfPage.drawImage(img, { x: 0, y: 0, width: w, height: h });
      }
    } finally {
      await close();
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
      const firstStream =
        lookedUp instanceof PDFRawStream
          ? lookedUp
          : lookedUp instanceof PDFArray
            ? (doc.context.lookup(lookedUp.asArray()[0]) as PDFRawStream | undefined)
            : undefined;
      const base = firstStream ? bytesToLatin1(decodePDFRawStream(firstStream).decode()) : "";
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
