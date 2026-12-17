/**
 * PdfJsInspector — the decompiler. Implements the PdfInspector port.
 *
 * Two complementary views of the same file:
 *  - pdfjs-dist gives the operator-level view of every page (what a renderer
 *    executes), including decoded text and positions.
 *  - pdf-lib gives the object-level view (catalog, annotations, XObjects,
 *    OCG layers) for structural findings.
 *
 * Every watermark class in the domain model has a detector here.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFHexString,
  PDFName,
  PDFRawStream,
  PDFString,
  decodePDFRawStream,
} from "pdf-lib";
import type { EventSink, PdfInspector } from "@/application/ports";
import type {
  AnalysisReport,
  ActiveContentFinding,
  DocumentInfo,
  HiddenContentFinding,
  OperatorTrace,
  Quad,
  WatermarkFinding,
} from "@/domain/watermark/model";
import { loadPdfjs, openDocument, type PdfjsModule } from "./PdfJsWorkerRuntime";
import { pageStructure } from "./pageStructure";
import { asPDFDict } from "./pdfObjects";
import { WATERMARK_WORD_RE, bytesToLatin1 } from "./contentStream";

const ACTIVE_KEYS = [
  "/OpenAction",
  "/AA",
  "/JS",
  "/JavaScript",
  "/Launch",
  "/URI",
  "/SubmitForm",
  "/GoToR",
  "/ImportData",
  "/RichMedia",
  "/Rendition",
];

interface GlyphArg {
  unicode?: string;
}

function textOfShowArgs(args: unknown): string {
  // pdfjs v6: showText / showSpacedText args = [glyphArray]
  const arr = Array.isArray(args) ? (args as unknown[])[0] : null;
  if (!Array.isArray(arr)) return typeof args === "string" ? args : "";
  let out = "";
  for (const part of arr as Array<string | GlyphArg | number>) {
    if (typeof part === "string") out += part;
    else if (part && typeof part === "object" && "unicode" in part) out += (part as GlyphArg).unicode;
  }
  return out;
}

function previewOfShowArgs(args: unknown): string {
  const t = textOfShowArgs(args);
  return JSON.stringify(t.length > 48 ? t.slice(0, 48) + "…" : t);
}

interface StyleSnapshot {
  alpha?: number;
  color?: string;
  rotationDeg?: number;
  fontSize?: number;
}

const EMAIL_RE = /[\w.+-]+@[\w-]+\.[\w.]+/;
const SOLD_RE = /(sold to|licensed to|authorized (user|copy|edition)|this copy is for|digital watermark)/i;
const KEYWORD_SINGLE_RE =
  /(watermark|draft|confidential|sample|do not copy|specimen|preview|evaluation|unregistered|trial|proof|void)/i;

/** Keyword hits count only when the keyword dominates the string — otherwise
 * every book mentioning "sample entropy" or "avoid" becomes a finding. */
function keywordDominates(text: string): boolean {
  const stripped = text.replace(/\s+/g, "");
  const m = text.match(KEYWORD_SINGLE_RE);
  if (!m) return false;
  if (stripped.length <= 12) return true;
  return m[0].length >= stripped.length * 0.5;
}

/** Stamp-like styling: transparency, rotation, or a light-gray fill.
 * Body prose is dark, upright and opaque. */
function stampStyle(style: StyleSnapshot): boolean {
  if (style.alpha !== undefined && style.alpha < 1) return true;
  if (style.rotationDeg !== undefined && style.rotationDeg !== 0) return true;
  const c = style.color ?? "";
  const hex = c.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const v = parseInt(hex[1], 16);
    const r = (v >> 16) & 255, g = (v >> 8) & 255, b = v & 255;
    if (r === g && g === b && r >= 0x99) return true; // light gray fill
  }
  const gray = c.match(/^gray\(([\d.]+)\)$/);
  if (gray && Number(gray[1]) >= 0.5) return true;
  return false;
}

/** Grid corroboration for tiled stamps: positions repeat at regular offsets.
 * Prose repetitions ("rate" x4 in a paragraph) never form a grid. */
function looksTiled(quads: Quad[]): boolean {
  if (quads.length < 4) return false;
  const repeats = (vals: number[]) => {
    const sorted = [...vals].sort((a, b) => a - b);
    const deltas = new Map<number, number>();
    for (let i = 1; i < sorted.length; i++) {
      const d = Math.round(sorted[i] - sorted[i - 1]);
      if (d > 2) deltas.set(d, (deltas.get(d) ?? 0) + 1);
    }
    return [...deltas.values()].some((c) => c >= 2);
  };
  return repeats(quads.map((q) => q.x)) || repeats(quads.map((q) => q.y));
}

export class PdfJsInspector implements PdfInspector {
  async inspect(pdf: Uint8Array, fileName: string, sink: EventSink): Promise<AnalysisReport> {
    const pdfjs = await loadPdfjs();
    const opName = this.opNameTable(pdfjs);

    sink.emit({ type: "status", stage: "open", message: "Reading file header and trailer…" });

    // ---- raw byte-level scans (cheap, catch things parsers normalize away) ----
    const latin = bytesToLatin1(pdf);
    const eofMarkers = (latin.match(/%%EOF/g) ?? []).length;
    const prevPointers = (latin.match(/\/Prev\b/g) ?? []).length;
    const version = latin.match(/^%PDF-(\d\.\d)/)?.[1] ?? "?";

    const activeRaw: ActiveContentFinding[] = [];
    for (const key of ACTIVE_KEYS) {
      const n = latin.split(key).length - 1;
      if (n) activeRaw.push({ key, where: "raw byte scan", count: n });
    }

    // ---- pdf-lib: object-level structure ----
    sink.emit({ type: "status", stage: "objects", message: "Walking the object graph (catalog, annotations, XObjects)…" });
    const libDoc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });

    let producer: string | undefined;
    let creator: string | undefined;
    try {
      producer = libDoc.getProducer() || undefined;
      creator = libDoc.getCreator() || undefined;
    } catch {
      /* metadata unreadable — fine */
    }

    const document: DocumentInfo = {
      fileName,
      sizeBytes: pdf.length,
      pages: libDoc.getPageCount(),
      encrypted: libDoc.isEncrypted,
      pdfVersion: version,
      producer,
      creator,
      eofMarkers,
      incrementalUpdates: eofMarkers > 1 || prevPointers > 0,
      ocgLayers: 0,
    };

    const watermarks = new Map<string, WatermarkFinding>();
    const active: ActiveContentFinding[] = [...activeRaw];
    const hidden: HiddenContentFinding[] = [];

    if (document.incrementalUpdates) {
      hidden.push({
        type: "incremental-updates",
        pages: "document-level",
        detail: `${eofMarkers} %%EOF markers / ${prevPointers} /Prev pointers — earlier revisions may still be recoverable from the file bytes`,
      });
    }

    const catalog = libDoc.catalog as unknown as PDFDict;

    // document-level auto-run actions
    for (const key of ["OpenAction", "AA"]) {
      if (catalog.get(PDFName.of(key))) {
        active.push({ key: `/${key}`, where: "document catalog", detail: this.describeAction(catalog.get(PDFName.of("OpenAction"))) });
      }
    }
    const names = catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
    if (names?.get(PDFName.of("JavaScript"))) {
      active.push({ key: "/JavaScript", where: "document name tree", detail: "runs on open" });
    }

    // optional content groups (layers)
    const ocProps = catalog.lookupMaybe(PDFName.of("OCProperties"), PDFDict);
    if (ocProps) {
      const ocgs = ocProps.lookupMaybe(PDFName.of("OCGs"), PDFArray);
      document.ocgLayers = ocgs?.size() ?? 0;
      const d = ocProps.lookupMaybe(PDFName.of("D"), PDFDict);
      const off = d?.lookupMaybe(PDFName.of("OFF"), PDFArray);
      if (off && off.size() > 0) {
        hidden.push({
          type: "ocg-off-by-default",
          pages: "document-level",
          detail: `${off.size()} layer(s) hidden by default — content can be concealed from casual viewing`,
        });
      }
    }

    // annotations per page (annotation-class watermarks + annot actions)
    const pages = libDoc.getPages();
    const structure: AnalysisReport["structure"] = {
      root: libDoc.context.trailerInfo.Root?.toString() ?? "/Catalog",
      objects: libDoc.context.enumerateIndirectObjects().length,
      pages: [],
    };
    const info = asPDFDict(libDoc.context.lookup(libDoc.context.trailerInfo.Info));
    const mark = info?.get(PDFName.of("WatermarkID"));
    if (mark) structure.watermarkId = this.pdfStringValue(mark) ?? mark.toString();
    for (let p = 0; p < pages.length; p++) {
      const pageNo = p + 1;
      const annots = pages[p].node.lookupMaybe(PDFName.of("Annots"), PDFArray);
      if (annots) {
        for (let i = 0; i < annots.size(); i++) {
          const annot = libDoc.context.lookupMaybe(annots.get(i), PDFDict);
          if (!annot) continue;
          const subtype = annot.get(PDFName.of("Subtype"))?.toString() ?? "";
          if (subtype === "/Watermark" || subtype === "/Stamp") {
            const contents = this.pdfStringValue(annot.get(PDFName.of("Contents")));
            const rect = this.boxOf(annot.lookup(PDFName.of("Rect")));
            const id = `annotation:${subtype}`;
            this.mergeFinding(watermarks, {
              id,
              class: "annotation",
              pages: [pageNo],
              summary: `${subtype.slice(1)} annotation`,
              detail: contents ? `annotation contents: "${contents}"` : `${subtype} annotation object in the page's /Annots array`,
              payload: contents,
              confidence: "certain",
              removability: "clean",
              geometry: rect ? { [pageNo]: [...(watermarks.get(id)?.geometry[pageNo] ?? []), {
                x: rect[0], y: rect[1], w: rect[2] - rect[0], h: rect[3] - rect[1], angleDeg: 0,
              }] } : {},
              evidence: {},
            });
          }
          const a = annot.lookupMaybe(PDFName.of("A"), PDFDict);
          if (a) {
            const s = a.get(PDFName.of("S"))?.toString() ?? "";
            if (["/Launch", "/URI", "/SubmitForm", "/GoToR", "/JavaScript", "/ImportData"].includes(s)) {
              active.push({ key: `annotation ${s}`, where: `page ${pageNo}`, detail: this.describeAction(a) });
            }
          }
        }
      }
      // page-level additional actions
      if (pages[p].node.get(PDFName.of("AA"))) {
        active.push({ key: "/AA", where: `page ${pageNo}` });
      }
      // CropBox vs MediaBox concealment
      const mb = this.boxOf(pages[p].node.get(PDFName.of("MediaBox")));
      const cb = this.boxOf(pages[p].node.get(PDFName.of("CropBox")));
      if (mb && cb && mb.join(",") !== cb.join(",")) {
        hidden.push({
          type: "cropped-content",
          pages: [pageNo],
          detail: `CropBox [${cb.join(" ")}] differs from MediaBox [${mb.join(" ")}] — content may be hidden outside the crop`,
        });
      }
    }

    sink.emit({ type: "document", document });
    for (const h of hidden) sink.emit({ type: "hidden", finding: h });
    for (const a of active) sink.emit({ type: "active", finding: a });

    // ---- pdfjs: operator-level per-page decompile ----
    const { doc, close } = await openDocument(pdfjs, pdf);
    const docTiled = new Map<string, number>(); // payload -> pages tiled on
    const pageWmStrings: Array<Set<string>> = [];

    try {
      for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
        sink.emit({ type: "status", stage: "decompile", message: `Decompiling page ${pageNo}/${doc.numPages} content stream…` });
        const page = await doc.getPage(pageNo);
        const [x0, y0, x1, y1] = page.view;
        sink.emit({ type: "page", page: pageNo, totalPages: doc.numPages, width: x1 - x0, height: y1 - y0 });

        const opList = await page.getOperatorList();
        const fns = opList.fnArray;
        const args = opList.argsArray;
        const OPS = pdfjs.OPS;

        // per-page string census + state tracking
        const census = new Map<string, number>();
        const showTextIdx = new Map<string, number>(); // string -> first op index
        const styleAt = new Map<number, StyleSnapshot>();
        const inFormAt = new Map<string, boolean>(); // string -> drawn inside a Form XObject?
        const state: StyleSnapshot & { renderMode?: number } = {};
        let formDepth = 0;
        let sawOcg = false;
        let invisibleText = false;
        let imagePaints = 0;
        let showTextCount = 0;

        for (let i = 0; i < fns.length; i++) {
          const fn = fns[i];
          if (fn === OPS.paintFormXObjectBegin) {
            formDepth++;
            continue;
          }
          if (fn === OPS.paintFormXObjectEnd) {
            formDepth = Math.max(0, formDepth - 1);
            continue;
          }
          if (fn === OPS.setGState) {
            const pairs = (args[i] as unknown[])?.[0];
            if (Array.isArray(pairs)) {
              for (const pair of pairs) {
                if (Array.isArray(pair) && (pair[0] === "ca" || pair[0] === "CA")) {
                  state.alpha = Math.min(state.alpha ?? 1, Number(pair[1]));
                }
              }
            }
          } else if (fn === OPS.setFillRGBColor) {
            state.color = String((args[i] as unknown[])?.[0] ?? "");
          } else if (fn === OPS.setFillGray) {
            const g = Number((args[i] as unknown[])?.[0] ?? 0);
            state.color = `gray(${g.toFixed(2)})`;
          } else if (fn === OPS.transform) {
            const m = args[i] as number[];
            state.rotationDeg = Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI);
          } else if (fn === OPS.setFont) {
            state.fontSize = Number((args[i] as unknown[])?.[1] ?? 0) || undefined;
          } else if (fn === OPS.setTextRenderingMode) {
            const mode = Number((args[i] as unknown[])?.[0]);
            if (mode === 3 || mode === 7) invisibleText = true;
          } else if (fn === OPS.beginMarkedContentProps) {
            const a = args[i] as unknown[];
            if (a?.[0] === "OC" || (a?.[0] as { tag?: string })?.tag === "OC") sawOcg = true;
          } else if (fn === OPS.paintImageXObject || fn === OPS.paintImageMaskXObject) {
            imagePaints++;
          } else if (fn === OPS.showText || fn === OPS.showSpacedText) {
            showTextCount++;
            const text = textOfShowArgs(args[i]);
            if (!text.trim()) continue;
            census.set(text, (census.get(text) ?? 0) + 1);
            if (formDepth > 0) inFormAt.set(text, true);
            if (!showTextIdx.has(text)) {
              showTextIdx.set(text, i);
              styleAt.set(i, { ...state });
            }
          }
        }

        // which strings are watermark payloads on this page?
        // tier 1 (certain): emails / sale-watermark phrases, any count
        // tier 2 (high): keyword-dominated strings, grid-corroborated tiles
        // tier 3 (medium): heavy repetition without corroboration
        const wmStrings = new Set<string>();
        const tiers = new Map<string, "certain" | "high" | "medium">();
        const reasons = new Map<string, string>();
        for (const [text] of census) {
          if (EMAIL_RE.test(text) || SOLD_RE.test(text)) {
            wmStrings.add(text);
            tiers.set(text, "certain");
            reasons.set(text, "personalized sale/tracer payload (email or 'sold to' phrasing)");
          } else if (keywordDominates(text)) {
            wmStrings.add(text);
            tiers.set(text, "high");
            reasons.set(text, "dominated by a watermark keyword");
          }
        }
        pageWmStrings.push(wmStrings);

        // geometry for overlay highlights
        const quads = new Map<string, Quad[]>();
        const candidates = new Set(wmStrings);
        for (const [text, count] of census) {
          if (count >= 4 && text.trim().length >= 3 && /[A-Za-z]/.test(text)) candidates.add(text);
        }
        if (candidates.size > 0) {
          const tc = await page.getTextContent();
          for (const item of tc.items) {
            if (!item.str || !candidates.has(item.str)) continue;
            const [a, b, , , e, f] = item.transform;
            const quad: Quad = {
              x: e,
              y: f,
              w: item.width,
              h: item.height || 10,
              angleDeg: Math.round((Math.atan2(b, a) * 180) / Math.PI),
            };
            const list = quads.get(item.str) ?? [];
            list.push(quad);
            quads.set(item.str, list);
          }
        }

        // tier 2/3: repetition-based, now with precision filters — short
        // strings, symbol-only strings and prose repetitions are content.
        for (const [text, n] of census) {
          if (wmStrings.has(text)) continue;
          if (n < 4) continue;
          if (text.trim().length < 3) continue;
          if (!/[A-Za-z]/.test(text)) continue;
          const q = quads.get(text) ?? [];
          if (looksTiled(q) && stampStyle(styleAt.get(showTextIdx.get(text)!) ?? {})) {
            wmStrings.add(text);
            tiers.set(text, "high");
            reasons.set(text, `grid-tiled ×${n}/page — regular offsets are the stamp fingerprint`);
          } else if (n >= 8) {
            wmStrings.add(text);
            tiers.set(text, "medium");
            reasons.set(text, `repeated ×${n}/page without grid corroboration — probably content, review before removing`);
          }
        }

        // emit findings (one per payload, aggregated across pages)
        for (const text of wmStrings) {
          const n = census.get(text) ?? 0;
          const idx = showTextIdx.get(text)!;
          const style = styleAt.get(idx) ?? {};
          // keyword hits without stamp-like styling are prose — downgrade
          let tier = tiers.get(text) ?? "medium";
          if (tier === "high" && !stampStyle(style)) {
            tier = "medium";
          }
          if (tier === "certain" || tier === "high") {
            docTiled.set(text, (docTiled.get(text) ?? 0) + 1);
          }
          const inForm = inFormAt.get(text) === true;
          const cls = inForm ? "xobject" : "content-stream";
          const id = `${cls}:${text}`;
          const isNew = !watermarks.has(id);
          const trace = this.traceWindow(fns, args, opName, OPS, idx);
          const reason = reasons.get(text) ?? "";
          const finding = this.mergeFinding(watermarks, {
            id,
            class: cls,
            pages: [pageNo],
            confidence: tier,
            summary: n >= 4 ? `tiled text stamp ×${n}/page` : reason,
            detail: inForm ? `${reason} — drawn by a Form XObject invoked on the page` : reason,
            payload: text,
            removability: inForm ? "clean" : "heuristic",
            style: { ...style, tiledCount: n },
            geometry: { [pageNo]: quads.get(text) ?? [] },
            evidence: { [pageNo]: trace },
          });
          if (isNew) {
            sink.emit({ type: "watermark", finding });
            sink.emit({ type: "trace", page: pageNo, findingId: id, ops: trace });
          } else {
            sink.emit({ type: "watermark", finding });
          }
        }

        if (sawOcg) {
          const id = "ocg:marked-content";
          const isNew = !watermarks.has(id);
          const finding = this.mergeFinding(watermarks, {
            id,
            class: "ocg",
            pages: [pageNo],
            summary: "Optional content. May include ordinary layers.",
            detail: "Removing all /OC sequences can discard ordinary artwork. Review before selecting.",
            confidence: "medium",
            removability: "heuristic",
            geometry: {},
            evidence: {},
          });
          sink.emit({ type: "watermark", finding });
          if (isNew) sink.emit({ type: "status", stage: "decompile", message: `page ${pageNo}: OCG-gated content found` });
        }

        if (invisibleText) {
          hidden.push({
            type: "embedded-file",
            pages: [pageNo],
            detail: "text render mode 3/7 (invisible text) present — often an OCR layer, sometimes a hidden tracer",
          });
        }

        const direct = new Set([...wmStrings].filter((text) => !inFormAt.get(text)));
        const vectorPage = creator === "pdf-inspector (vector profile)" && producer === "pdf-inspector layered watermark"
          ? pageNo - 1 : undefined;
        const layout = pageStructure(pages[pageNo - 1], fns.length, invisibleText, direct, vectorPage);
        structure.pages.push(layout);
        const vector = layout.stream?.vector;
        const artifacts = layout.stream?.artifacts;
        if (artifacts || vector) {
          const kind = vector ? "vector-profile" : "artifact";
          const finding = this.mergeFinding(watermarks, {
            id: kind, class: kind, pages: [pageNo],
            summary: vector ? "PDF Inspector vector tiles and dots" : "Tagged pagination watermark",
            detail: vector ? `${vector.tiles} fragmented tiles and ${vector.dots} dot operators around the original page stream` :
              `${artifacts} /Artifact sequence(s) with /Type /Pagination and /Subtype /Watermark`,
            confidence: "certain", removability: vector ? "clean" : "heuristic", geometry: {}, evidence: {},
          });
          sink.emit({type: "watermark", finding});
        }

        // raster heuristic: images painted but no text ops at all
        if (imagePaints > 0 && showTextCount === 0) {
          this.mergeFinding(watermarks, {
            id: "raster:flattened",
            class: "raster",
            pages: [pageNo],
            summary: "flattened raster page",
            detail: `${imagePaints} image paint op(s) and zero text ops — any watermark here lives in pixels; removal needs image inpainting, not PDF surgery`,
            confidence: "medium",
            removability: "not-removable",
            geometry: {},
            evidence: {},
          });
        }
      }

      // ---- xobject-class pass, now that payloads are known ----
      sink.emit({ type: "status", stage: "objects", message: "Inspecting Form XObjects against known payloads…" });
      const knownPayloads = new Set(docTiled.keys());
      for (let p = 0; p < pages.length; p++) {
        const pageNo = p + 1;
        const resources = pages[p].node.lookupMaybe(PDFName.of("Resources"), PDFDict);
        const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
        if (!xobjects) continue;
        for (const [name, ref] of xobjects.entries()) {
          const rawXobj = libDoc.context.lookup(ref);
          const xobj = asPDFDict(rawXobj);
          if (!xobj) continue;
          const subtype = xobj.get(PDFName.of("Subtype"))?.toString() ?? "";
          if (xobj.get(PDFName.of("F")) || xobj.get(PDFName.of("FS"))) {
            hidden.push({
              type: "external-reference",
              pages: [pageNo],
              detail: `XObject ${name} references an external file/URL — possible tracking fetch on open`,
            });
          }
          if (subtype !== "/Form") continue;
          if (!(rawXobj instanceof PDFRawStream)) continue;
          let body = "";
          try {
            body = bytesToLatin1(decodePDFRawStream(rawXobj).decode());
          } catch {
            continue;
          }
          const reasons: string[] = [];
          if (WATERMARK_WORD_RE.test(body)) reasons.push("contains watermark keywords");
          for (const payload of knownPayloads) {
            if (payload.length > 2 && body.includes(payload)) {
              reasons.push(`draws known tiled payload "${payload}"`);
              break;
            }
          }
          if (/[0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ [0-9.]+ cm/.test(body) && /Tj|TJ/.test(body)) {
            reasons.push("transformed text stamp shape (cm + Tj)");
          }
          if (reasons.length >= 1 && (reasons[0].includes("payload") || reasons[0].includes("keywords"))) {
            const id = `xobject:${name.toString()}`;
            sink.emit({
              type: "watermark",
              finding: this.mergeFinding(watermarks, {
                id,
                class: "xobject",
                pages: [pageNo],
                summary: `Form XObject ${name} stamp`,
                detail: `reusable form painted per page — ${reasons.join("; ")}`,
                confidence: "high",
                removability: "clean",
                geometry: {},
                evidence: {},
              }),
            });
          }
        }
      }
    } finally {
      await close();
    }

    const report: AnalysisReport = {
      structure,
      document,
      watermarks: [...watermarks.values()],
      activeContent: active,
      hiddenContent: this.dedupHidden(hidden),
    };
    sink.emit({ type: "report", report });
    return report;
  }

  private opNameTable(pdfjs: PdfjsModule): Record<number, string> {
    const table: Record<number, string> = {};
    for (const [name, code] of Object.entries(pdfjs.OPS)) table[code as number] = name;
    return table;
  }

  private mergeFinding(map: Map<string, WatermarkFinding>, f: WatermarkFinding): WatermarkFinding {
    const existing = map.get(f.id);
    if (!existing) {
      map.set(f.id, { ...f, pages: [...f.pages] });
      return map.get(f.id)!;
    }
    for (const p of f.pages) if (!existing.pages.includes(p)) existing.pages.push(p);
    existing.pages.sort((a, b) => a - b);
    Object.assign(existing.geometry, f.geometry);
    if (f.style?.tiledCount && existing.style) {
      existing.style.tiledCount = Math.max(existing.style.tiledCount ?? 0, f.style.tiledCount);
    }
    return existing;
  }

  private traceWindow(
    fns: ArrayLike<number>,
    args: ArrayLike<unknown>,
    opName: Record<number, string>,
    OPS: PdfjsModule["OPS"],
    center: number,
  ): OperatorTrace[] {
    const out: OperatorTrace[] = [];
    const lo = Math.max(0, center - 10);
    const hi = Math.min(fns.length, center + 5);
    for (let i = lo; i < hi; i++) {
      const name = opName[fns[i]] ?? `op(${fns[i]})`;
      let a: string;
      if (fns[i] === OPS.showText || fns[i] === OPS.showSpacedText) {
        a = previewOfShowArgs(args[i]);
      } else {
        try {
          a = JSON.stringify(args[i]) ?? "";
        } catch {
          a = "[unserializable]";
        }
        if (a.length > 110) a = a.slice(0, 110) + "…";
      }
      out.push({ index: i, name, args: a });
    }
    return out;
  }

  private describeAction(action: unknown): string | undefined {
    if (!(action instanceof PDFDict)) return undefined;
    const s = action.get(PDFName.of("S"))?.toString() ?? "action";
    if (s === "/URI") return `URI action -> ${action.get(PDFName.of("URI"))?.toString() ?? "?"}`;
    if (s === "/Launch") return "Launch action (runs an external program)";
    if (s === "/SubmitForm") return "SubmitForm (posts form data out)";
    if (s === "/JavaScript") return "JavaScript action";
    if (s === "/GoToR") return "GoToR (opens a remote file)";
    return `${s} action`;
  }

  private pdfStringValue(v: unknown): string | undefined {
    if (v instanceof PDFString || v instanceof PDFHexString) return v.decodeText();
    return undefined;
  }

  private boxOf(v: unknown): number[] | null {
    if (!(v instanceof PDFArray)) return null;
    const out: number[] = [];
    for (let i = 0; i < v.size(); i++) out.push(Number(v.get(i)));
    return out.length === 4 ? out : null;
  }

  private dedupHidden(list: HiddenContentFinding[]): HiddenContentFinding[] {
    const map = new Map<string, HiddenContentFinding>();
    for (const h of list) {
      const key = `${h.type}:${h.detail}`;
      const existing = map.get(key);
      if (!existing) {
        map.set(key, { ...h, pages: h.pages === "document-level" ? "document-level" : [...h.pages] });
      } else if (existing.pages !== "document-level" && h.pages !== "document-level") {
        for (const p of h.pages) if (!existing.pages.includes(p)) existing.pages.push(p);
      }
    }
    for (const h of map.values()) {
      if (h.pages !== "document-level") h.pages.sort((a, b) => a - b);
    }
    return [...map.values()];
  }
}
