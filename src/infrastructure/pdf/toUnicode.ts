/**
 * ToUnicode CMap decoding — the key that unlocks hex-encoded text.
 *
 * Real-world producers (Skia, Hunglə, ebook vendors) draw text as hex glyph
 * ids: `<00360052004f0047000300570052> Tj`. Meaningless without the font's
 * ToUnicode CMap; with it, this decodes to "Sold to". Watermark payloads hide
 * behind this encoding precisely because naive string searches miss them.
 */
import {
  PDFDict,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFRef,
  decodePDFRawStream,
} from "pdf-lib";
import { asPDFDict } from "./pdfObjects";
import { bytesToLatin1 } from "./contentStream";

interface CMap {
  map: Map<number, string>;
  codeLen: number;
}

/** Parse a ToUnicode CMap stream (bfchar + bfrange entries). */
function parseCMap(raw: string): CMap {
  const map = new Map<number, string>();
  let codeLen = 2;

  const hexToStr = (h: string): string => {
    let out = "";
    for (let i = 0; i + 3 < h.length; i += 4) out += String.fromCharCode(parseInt(h.slice(i, i + 4), 16));
    if (out === "" && h.length >= 2) out = String.fromCharCode(parseInt(h.slice(0, 2), 16));
    return out;
  };

  for (const m of raw.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const e of m[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      codeLen = Math.max(codeLen, e[1].length / 2);
      map.set(parseInt(e[1], 16), hexToStr(e[2]));
    }
  }
  for (const m of raw.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const body = m[1];
    // form 1: <lo> <hi> <start>
    for (const e of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const lo = parseInt(e[1], 16);
      const hi = parseInt(e[2], 16);
      let start = parseInt(e[3], 16);
      codeLen = Math.max(codeLen, e[1].length / 2);
      for (let c = lo; c <= hi && c - lo < 65536; c++) map.set(c, String.fromCharCode(start++));
    }
    // form 2: <lo> <hi> [<v1> <v2> ...]
    for (const e of body.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*\[([\s\S]*?)\]/g)) {
      const lo = parseInt(e[1], 16);
      codeLen = Math.max(codeLen, e[1].length / 2);
      const vals = [...e[3].matchAll(/<([0-9A-Fa-f]+)>/g)];
      vals.forEach((v, i) => map.set(lo + i, hexToStr(v[1])));
    }
  }
  return { map, codeLen: Math.min(4, Math.max(1, Math.round(codeLen))) };
}

export class PdfTextDecoder {
  private cmaps = new Map<string, CMap | null>();

  constructor(private doc: PDFDocument) {}

  /** ToUnicode map for a font resource name within a resources dict. */
  private cmapFor(resources: PDFDict | undefined, fontName: string): CMap | null {
    const key = fontName;
    if (this.cmaps.has(key)) return this.cmaps.get(key)!;
    let cmap: CMap | null = null;
    try {
      const fonts = resources?.lookupMaybe(PDFName.of("Font"), PDFDict);
      const fontRef = fonts?.get(PDFName.of(fontName.replace(/^\//, "")));
      const fontObj = this.doc.context.lookup(fontRef as PDFRef | undefined);
      const fontDict = asPDFDict(fontObj) ?? (fontObj instanceof PDFDict ? fontObj : undefined);
      const toUni = fontDict?.get(PDFName.of("ToUnicode"));
      const stream = this.doc.context.lookup(toUni as PDFRef | undefined);
      if (stream instanceof PDFRawStream) {
        const raw = bytesToLatin1(decodePDFRawStream(stream).decode());
        cmap = parseCMap(raw);
      }
    } catch {
      cmap = null;
    }
    this.cmaps.set(key, cmap);
    return cmap;
  }

  /** Decode a hex string with a given font; falls back to raw byte chars. */
  decodeHex(resources: PDFDict | undefined, fontName: string | null, hex: string): string {
    const clean = hex.replace(/\s+/g, "");
    const cmap = fontName ? this.cmapFor(resources, fontName) : null;
    if (cmap) {
      let out = "";
      for (let i = 0; i + cmap.codeLen * 2 <= clean.length; i += cmap.codeLen * 2) {
        const code = parseInt(clean.slice(i, i + cmap.codeLen * 2), 16);
        out += cmap.map.get(code) ?? "";
      }
      if (out) return out;
    }
    // fallback: treat as UTF-16BE-ish 2-byte codes
    let out = "";
    for (let i = 0; i + 3 < clean.length; i += 4) {
      const code = parseInt(clean.slice(i, i + 4), 16);
      out += code >= 32 ? String.fromCharCode(code) : " ";
    }
    return out;
  }
}

/** Find the /Font resource name active for a hex Tj inside a BT..ET block. */
export function fontNameInBlock(block: string): string | null {
  const m = block.match(/\/(\S+)\s+[\d.]+\s+Tf/);
  return m ? m[1] : null;
}

/** Every hex string drawn by a BT..ET block, decoded with the block's font. */
export function* decodedHexStrings(
  block: string,
  resources: PDFDict | undefined,
  decoder: PdfTextDecoder,
): Generator<string> {
  const fontName = fontNameInBlock(block);
  for (const m of block.matchAll(/<([0-9A-Fa-f\s]+)>\s*Tj/g)) {
    yield decoder.decodeHex(resources, fontName, m[1]);
  }
  // hex parts inside TJ arrays
  for (const arr of block.matchAll(/\[(?:[^\[\]\\]|\\.)*\]\s*TJ/g)) {
    let joined = "";
    for (const h of arr[0].matchAll(/<([0-9A-Fa-f\s]+)>/g)) {
      joined += decoder.decodeHex(resources, fontName, h[1]);
    }
    if (joined) yield joined;
  }
}

/** All text a BT..ET block draws: decoded hex + literal strings. */
export function decodedBlockText(
  block: string,
  resources: PDFDict | undefined,
  decoder: PdfTextDecoder,
): string {
  let out = "";
  for (const s of decodedHexStrings(block, resources, decoder)) out += s + "\n";
  // literal (…) Tj strings
  for (const m of block.matchAll(/\((?:[^()\\]|\\.)*\)\s*Tj/g)) {
    const inner = m[0].slice(m[0].indexOf("(") + 1, m[0].lastIndexOf(")"));
    out +=
      inner
        .replace(/\\([0-3][0-7]{2}|[0-7]{1,2})/g, (_, o: string) => String.fromCharCode(parseInt(o, 8)))
        .replace(/\\([()\\])/g, "$1") + "\n";
  }
  // literal parts inside TJ arrays
  for (const arr of block.matchAll(/\[(?:[^\[\]\\]|\\.)*\]\s*TJ/g)) {
    for (const lm of arr[0].matchAll(/\((?:[^()\\]|\\.)*\)/g)) {
      out += lm[0].slice(1, -1).replace(/\\([()\\])/g, "$1");
    }
  }
  return out;
}
