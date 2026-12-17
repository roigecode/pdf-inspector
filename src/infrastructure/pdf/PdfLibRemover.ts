/**
 * PdfLibRemover — surgical watermark removal. Implements the WatermarkRemover port.
 *
 * One strategy per watermark class:
 *  - annotation:     drop /Watermark and /Stamp annotation objects
 *  - ocg:            cut /OC … BDC … EMC spans (balanced) from content streams
 *  - xobject:        drop the /Name Do invocations of stamp-like Form XObjects
 *  - content-stream: excise BT..ET blocks drawing tiled/keyword payloads
 *  - raster:         refused — pixels can't be un-baked by PDF surgery
 *
 * Optionally also sanitizes active content (auto-run actions, JavaScript,
 * phone-home URIs) — the "clean version" should be inert, not just un-stamped.
 */
import {
  PDFArray,
  PDFDict,
  PDFDocument,
  PDFName,
  PDFObject,
  PDFRawStream,
  decodePDFRawStream,
} from "pdf-lib";
import type { EventSink, WatermarkRemover } from "@/application/ports";
import type { RemovalSummary, WatermarkClass } from "@/domain/watermark/model";
import { markedSpans, vectorEnvelope } from "./markedContent";
import { asPDFDict } from "./pdfObjects";
import { bytesToLatin1, latin1ToBytes } from "./contentStream";
import { PdfTextDecoder, decodedBlockText } from "./toUnicode";

export class PdfLibRemover implements WatermarkRemover {
  async remove(
    pdf: Uint8Array,
    classes: WatermarkClass[],
    sanitize: boolean,
    sink: EventSink,
    payloads: string[] = [],
  ): Promise<{ bytes: Uint8Array; summary: RemovalSummary }> {
    const doc = await PDFDocument.load(pdf, { ignoreEncryption: true, updateMetadata: false });
    const decoder = new PdfTextDecoder(doc);
    const perClass: Partial<Record<WatermarkClass, number>> = {};
    const removedPayloads = new Set<string>();
    const sanitized: Record<string, number> = {};

    // The kill list is EXPLICIT — selected payloads only. Deriving our own
    // census here would excise legitimate repeated prose (books are full of it).
    const killSet = new Set(payloads.filter((p) => p.trim().length > 0));
    const pageStreams = doc.getPages().map((page) => this.contentStreams(doc, page.node));

    const vectorProfile = classes.includes("vector-profile") &&
      doc.getCreator() === "pdf-inspector (vector profile)" &&
      doc.getProducer() === "pdf-inspector layered watermark";

    for (let p = 0; p < doc.getPageCount(); p++) {
      const page = doc.getPage(p);
      const pageNo = p + 1;

      if (classes.includes("annotation")) {
        perClass.annotation = (perClass.annotation ?? 0) + this.dropAnnotations(page.node);
      }

      const resources = page.node.Resources();
      const streams = pageStreams[p];
      if (vectorProfile || classes.includes("artifact") || classes.includes("ocg")) {
        for (const [i, stream] of streams.entries()) {
          const text = this.decode(stream);
          if (!text) continue;
          const envelope = vectorProfile ? vectorEnvelope(text, p) : undefined;
          let body = envelope?.base ?? text;
          if (envelope) {
            perClass["vector-profile"] = (perClass["vector-profile"] ?? 0) + 1;
          }
          const spans = markedSpans(body, resources).filter(s => classes.includes(s.kind));
          let cursor = 0;
          let out = "";
          for (const span of spans) {
            if (span.start < cursor) continue;
            out += body.slice(cursor, span.start) + "\n";
            cursor = span.end;
            perClass[span.kind] = (perClass[span.kind] ?? 0) + 1;
          }
          body = out + body.slice(cursor);
          if (body !== text) {
            const updated = doc.context.flateStream(latin1ToBytes(body));
            const ref = doc.context.getObjectRef(stream);
            if (ref) doc.context.assign(ref, updated);
            else this.rewrite(doc, page.node, stream, body);
            streams[i] = updated;
          }
        }
      }

      if (killSet.size > 0 && classes.includes("content-stream")) {
        const res = this.excisePayloadBlocks(doc, page.node, pageStreams[p], resources, decoder, killSet);
        if (res.removed > 0) {
          perClass["content-stream"] = (perClass["content-stream"] ?? 0) + res.removed;
          for (const s of res.hitPayloads) removedPayloads.add(s);
          sink.emit({ type: "status", stage: "remove", message: `page ${pageNo}: excised ${res.removed} payload block(s)` });
        }
      }
    }

    if (perClass["vector-profile"] === doc.getPageCount()) {
      const info = asPDFDict(doc.context.lookup(doc.context.trailerInfo.Info));
      info?.delete(PDFName.of("WatermarkID"));
    }

    // Form XObjects holding selected payloads — the classic vendor stamp case:
    // if the form draws ONLY payloads, drop its Do invocation everywhere
    // (removes the whole stamp incl. logos); else excise just the payload blocks.
    if (killSet.size > 0 && (classes.includes("xobject") || classes.includes("content-stream"))) {
      const res = this.purgePayloadForms(doc, pageStreams, decoder, killSet, sink);
      if (res.forms > 0 || res.blocks > 0) {
        perClass.xobject = (perClass.xobject ?? 0) + res.forms + res.blocks;
        for (const s of res.hitPayloads) removedPayloads.add(s);
      }
    }

    if (classes.includes("raster")) {
      sink.emit({
        type: "status",
        stage: "remove",
        message: "raster watermarks: skipped — burned into pixels, no operator-level attack exists",
      });
    }

    if (sanitize) {
      sink.emit({ type: "status", stage: "sanitize", message: "Stripping auto-run actions and network content…" });
      this.sanitize(doc, sanitized);
    }

    const bytes = await doc.save();
    return {
      bytes,
      summary: {
        perClass,
        removedPayloads: [...removedPayloads],
        sanitized,
      },
    };
  }

  /** Excise BT..ET blocks whose DECODED text contains a kill-set payload. */
  private excisePayloadBlocks(
    doc: PDFDocument,
    pageNode: PDFDict,
    streams: PDFRawStream[],
    resources: PDFDict | undefined,
    decoder: PdfTextDecoder,
    killSet: ReadonlySet<string>,
  ): { removed: number; hitPayloads: Set<string> } {
    let removed = 0;
    const hitPayloads = new Set<string>();
    for (const stream of streams) {
      const text = this.decode(stream);
      if (!text) continue;
      const out = text.replace(/BT[\s\S]*?ET/g, (block) => {
        const decoded = decodedBlockText(block, resources, decoder);
        const hit = [...killSet].find((p) => decoded.includes(p));
        if (hit) {
          removed++;
          hitPayloads.add(hit);
          return "";
        }
        return block;
      });
      if (out !== text) this.rewrite(doc, pageNode, stream, out);
    }
    return { removed, hitPayloads };
  }

  /** Handle Form XObjects whose decoded text contains kill-set payloads. */
  private purgePayloadForms(
    doc: PDFDocument,
    pageStreams: PDFRawStream[][],
    decoder: PdfTextDecoder,
    killSet: ReadonlySet<string>,
    sink: EventSink,
  ): { forms: number; blocks: number; hitPayloads: Set<string> } {
    const hitPayloads = new Set<string>();
    let forms = 0;
    let excised = 0;
    const seen = new Set<string>();

    for (let p = 0; p < doc.getPageCount(); p++) {
      const pageNode = doc.getPage(p).node;
      const resources = pageNode.lookupMaybe(PDFName.of("Resources"), PDFDict);
      const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
      if (!xobjects) continue;

      for (const [name, ref] of xobjects.entries()) {
        const key = `${p}:${name.toString()}`;
        if (seen.has(key)) continue;
        const rawXobj = doc.context.lookup(ref);
        const xdict = asPDFDict(rawXobj);
        if (!xdict || xdict.get(PDFName.of("Subtype"))?.toString() !== "/Form") continue;
        if (!(rawXobj instanceof PDFRawStream)) continue;
        const body = this.decode(rawXobj);
        if (!body) continue;
        seen.add(key);

        const formRes = xdict.lookupMaybe(PDFName.of("Resources"), PDFDict);
        // decode every text block in the form
        const blocks = body.match(/BT[\s\S]*?ET/g) ?? [];
        const decodedBlocks = blocks.map((b) => decodedBlockText(b, formRes, decoder));
        const formText = decodedBlocks.join("\n").trim();
        const hit = [...killSet].find((pl) => formText.includes(pl));
        if (!hit) continue;
        hitPayloads.add(hit);

        // does the form draw ONLY kill-set text? then drop its Do everywhere
        const onlyPayloads = formText
          .split(/\n+/)
          .filter((l) => l.trim().length > 0)
          .every((l) => [...killSet].some((pl) => pl.includes(l.trim()) || l.trim().includes(pl)));
        if (onlyPayloads) {
          const dropped = this.dropDoInvocations(doc, pageStreams, name.toString().replace(/^\//, ""));
          forms++;
          try {
            xobjects.delete(PDFName.of(name.toString().replace(/^\//, "")));
          } catch { /* resource cleanup best-effort */ }
          sink.emit({ type: "status", stage: "remove", message: `dropped stamp form ${name} (${dropped} invocation(s))` });
        } else {
          // surgical: excise only the payload blocks inside the form
          let bi = 0;
          const out = body.replace(/BT[\s\S]*?ET/g, (block) => {
            const decoded = decodedBlocks[bi++] ?? "";
            if ([...killSet].some((pl) => decoded.includes(pl))) {
              excised++;
              return "";
            }
            return block;
          });
          if (out !== body) {
            const ref2 = doc.context.register(doc.context.flateStream(latin1ToBytes(out)));
            // replace the form object in-place via its ref
            const objRef = doc.context.getObjectRef(rawXobj);
            if (objRef) doc.context.assign(objRef, ref2 as never);
          }
        }
      }
    }
    return { forms, blocks: excised, hitPayloads };
  }

  /** Remove every `/Name Do` invocation from all page content streams. */
  private dropDoInvocations(doc: PDFDocument, pageStreams: PDFRawStream[][], formName: string): number {
    let dropped = 0;
    const re = new RegExp(`\\s*/${formName}\\s+Do`, "g");
    for (let p = 0; p < doc.getPageCount(); p++) {
      const pageNode = doc.getPage(p).node;
      for (const stream of pageStreams[p]) {
        const text = this.decode(stream);
        if (!text || !text.includes(`/${formName}`)) continue;
        const out = text.replace(re, () => {
          dropped++;
          return "";
        });
        if (out !== text) this.rewrite(doc, pageNode, stream, out);
      }
    }
    return dropped;
  }

  // -------------------------------------------------------------------------

  private contentStreams(doc: PDFDocument, pageNode: PDFDict): PDFRawStream[] {
    const contents = pageNode.get(PDFName.of("Contents"));
    if (!contents) return [];
    const lookedUp = doc.context.lookup(contents);
    if (lookedUp instanceof PDFArray) {
      return lookedUp
        .asArray()
        .map((r) => doc.context.lookup(r))
        .filter((s): s is PDFRawStream => s instanceof PDFRawStream);
    }
    return lookedUp instanceof PDFRawStream ? [lookedUp] : [];
  }

  private decode(stream: PDFRawStream): string {
    try {
      return bytesToLatin1(decodePDFRawStream(stream).decode());
    } catch {
      return "";
    }
  }

  /** Replace one stream's payload, preserving its position in /Contents. */
  private rewrite(doc: PDFDocument, pageNode: PDFDict, target: PDFRawStream, text: string): void {
    const ref = doc.context.register(doc.context.flateStream(latin1ToBytes(text)));
    const contents = pageNode.get(PDFName.of("Contents"));
    const lookedUp = doc.context.lookup(contents!);
    if (lookedUp instanceof PDFArray) {
      const arr = lookedUp.asArray();
      const idx = arr.findIndex((r) => doc.context.lookup(r) === target);
      if (idx >= 0) lookedUp.set(idx, ref);
    } else {
      pageNode.set(PDFName.of("Contents"), ref);
    }
  }

  private dropAnnotations(pageNode: PDFDict): number {
    const annots = pageNode.lookupMaybe(PDFName.of("Annots"), PDFArray);
    if (!annots) return 0;
    let dropped = 0;
    const kept: PDFObject[] = [];
    const ctx = pageNode.context;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const annot = ctx.lookupMaybe(ref, PDFDict);
      const subtype = annot?.get(PDFName.of("Subtype"))?.toString() ?? "";
      if (subtype === "/Watermark" || subtype === "/Stamp") {
        dropped++;
      } else {
        kept.push(ref);
      }
    }
    if (dropped > 0) {
      const next = ctx.obj(kept) as PDFArray;
      pageNode.set(PDFName.of("Annots"), next);
    }
    return dropped;
  }

  private sanitize(doc: PDFDocument, out: Record<string, number>): void {
    const bump = (k: string) => (out[k] = (out[k] ?? 0) + 1);
    const catalog = doc.catalog as unknown as PDFDict;
    for (const key of ["OpenAction", "AA"]) {
      if (catalog.get(PDFName.of(key))) {
        catalog.delete(PDFName.of(key));
        bump(`/${key} (document)`);
      }
    }
    const names = catalog.lookupMaybe(PDFName.of("Names"), PDFDict);
    if (names?.get(PDFName.of("JavaScript"))) {
      names.delete(PDFName.of("JavaScript"));
      bump("/JavaScript (document)");
    }
    const risky = new Set(["/Launch", "/URI", "/SubmitForm", "/GoToR", "/JavaScript", "/ImportData"]);
    for (const page of doc.getPages()) {
      if (page.node.get(PDFName.of("AA"))) {
        page.node.delete(PDFName.of("AA"));
        bump("/AA (page)");
      }
      const annots = page.node.lookupMaybe(PDFName.of("Annots"), PDFArray);
      if (!annots) continue;
      for (let i = 0; i < annots.size(); i++) {
        const annot = doc.context.lookupMaybe(annots.get(i), PDFDict);
        if (!annot) continue;
        const action = annot.lookupMaybe(PDFName.of("A"), PDFDict);
        const s = action?.get(PDFName.of("S"))?.toString() ?? "";
        if (action && risky.has(s)) {
          annot.delete(PDFName.of("A"));
          bump(`annotation ${s}`);
        }
        if (annot.get(PDFName.of("AA"))) {
          annot.delete(PDFName.of("AA"));
          bump("annotation /AA");
        }
      }
    }
  }
}
