/**
 * Node-side PDF assertions for the e2e suite: text extraction (pdfjs),
 * per-page embedded-image geometry/codec (pdf-lib), JPEG sampling-factor
 * parsing. Self-contained — npm imports only, no `@/` paths.
 */
import { PDFDict, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { loadPdfjs, openDocument } from "./pdfjsNode";

/** Whole-document text, items joined per page, whitespace collapsed. */
export async function extractText(bytes: Uint8Array): Promise<string> {
  const pdfjs = await loadPdfjs();
  const { doc, close } = await openDocument(pdfjs, bytes);
  try {
    const parts: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      parts.push(content.items.map((it) => it.str).join(" "));
      page.cleanup();
    }
    return parts.join("\n").replace(/\s+/g, " ").trim();
  } finally {
    await close();
  }
}

/**
 * Longest sentence (>= 10 chars) of an extracted text — a distinctive,
 * never-hardcoded reference for "body text survived" assertions.
 */
export function pickReferenceSentence(text: string): string {
  const sentences = text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 10)
    .sort((a, b) => b.length - a.length);
  if (sentences.length === 0) throw new Error("no usable sentence in extracted text");
  return sentences[0];
}

export interface PageImageInfo {
  page: number; // 1-based
  pageWidthPt: number;
  pageHeightPt: number;
  widthPx: number;
  heightPx: number;
  filter: string; // e.g. "/FlateDecode" or "/DCTDecode"
  ppiX: number;
  ppiY: number;
  /** Raw (still-encoded) stream bytes — the JPEG file when filter is DCT. */
  contents: Uint8Array;
}

export interface PdfInspection {
  pageCount: number;
  producer?: string;
  images: PageImageInfo[];
}

/**
 * Walk every page's Resources/XObject for image streams — the raster profile
 * embeds exactly one full-page image per page.
 */
export async function inspectPdf(bytes: Uint8Array): Promise<PdfInspection> {
  // updateMetadata: false — otherwise pdf-lib's constructor rewrites the
  // Producer/ModDate of the in-memory copy before we can read them.
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const images: PageImageInfo[] = [];
  for (const [i, page] of doc.getPages().entries()) {
    const { width, height } = page.getSize();
    const resources = page.node.lookupMaybe(PDFName.of("Resources"), PDFDict);
    const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
    if (!xobjects) continue;
    for (const key of xobjects.keys()) {
      const looked = doc.context.lookup(xobjects.get(key));
      if (!(looked instanceof PDFRawStream)) continue;
      const subtype = looked.dict.get(PDFName.of("Subtype"))?.toString();
      if (subtype !== "/Image") continue;
      const w = Number(looked.dict.get(PDFName.of("Width")));
      const h = Number(looked.dict.get(PDFName.of("Height")));
      const filter = looked.dict.get(PDFName.of("Filter"))?.toString() ?? "";
      images.push({
        page: i + 1,
        pageWidthPt: width,
        pageHeightPt: height,
        widthPx: w,
        heightPx: h,
        filter,
        ppiX: (w / width) * 72,
        ppiY: (h / height) * 72,
        contents: looked.contents,
      });
    }
  }
  return { pageCount: doc.getPageCount(), producer: doc.getProducer(), images };
}

/**
 * Per-component sampling factors from the JPEG SOF segment (0x11 = no
 * subsampling = 4:4:4). Throws if the bytes are not a JPEG or carry no SOF.
 */
export function jpegSamplingFactors(jpeg: Uint8Array): number[] {
  if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8) {
    throw new Error("not a JPEG (missing SOI)");
  }
  let off = 2;
  while (off + 4 <= jpeg.length) {
    if (jpeg[off] !== 0xff) {
      off++;
      continue;
    }
    const marker = jpeg[off + 1];
    // Standalone markers (no length field): SOI/EOI/RSTn/TEM.
    if (marker === 0x01 || marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
      off += 2;
      continue;
    }
    const len = (jpeg[off + 2] << 8) | jpeg[off + 3];
    // SOF0 baseline / SOF1 extended / SOF2 progressive — layout is identical.
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const components = jpeg[off + 9];
      const factors: number[] = [];
      for (let c = 0; c < components; c++) factors.push(jpeg[off + 11 + c * 3]);
      return factors;
    }
    off += 2 + len;
  }
  throw new Error("no SOF marker found");
}
