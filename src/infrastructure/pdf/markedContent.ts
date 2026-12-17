import { PDFDict, PDFName } from "pdf-lib";

export interface Span {
  start: number;
  end: number;
  kind: "artifact" | "ocg";
}

// Offsets are in the decoded stream. Ignore operators inside strings, comments,
// arrays and nested dictionaries. Inline image data needs a full image parser.
function* tokens(text: string) {
  const token = /%[^\r\n]*|<<|>>|<[^>]*>|\(|\/[^\s()[\]<>/%]*|[^\s()[\]<>/%]+|\S/g;
  let m;
  while ((m = token.exec(text))) {
    if (m[0][0] === "%") continue;
    if (m[0] === "(") {
      let depth = 1;
      while (depth && token.lastIndex < text.length) {
        const c = text[token.lastIndex++];
        if (c === "\\") token.lastIndex++;
        else if (c === "(") depth++;
        else if (c === ")") depth--;
      }
      if (depth) return;
    }
    yield { value: m[0], start: m.index, end: token.lastIndex };
  }
}

function isWatermark(properties: string[], resources?: PDFDict) {
  if (properties.length === 1 && properties[0].startsWith("/")) {
    const dict = resources?.lookupMaybe(PDFName.of("Properties"), PDFDict)
      ?.lookupMaybe(PDFName.of(properties[0].slice(1)), PDFDict);
    return dict?.get(PDFName.of("Type"))?.toString() === "/Pagination"
      && dict.get(PDFName.of("Subtype"))?.toString() === "/Watermark";
  }
  const entries = new Map<string, string>();
  for (let i = 0; i < properties.length; i += 2) {
    if (!properties[i].startsWith("/") || entries.has(properties[i])) return false;
    entries.set(properties[i], properties[i + 1]);
  }
  return entries.get("/Type") === "/Pagination" && entries.get("/Subtype") === "/Watermark";
}

export function markedSpans(text: string, resources?: PDFDict): Span[] {
  if (!text.includes("BDC")) return [];
  const open: Array<{ start: number; kind?: Span["kind"] }> = [];
  const spans: Span[] = [];
  let args: string[] = [];
  let start = 0;
  const stack: string[] = [];
  for (const t of tokens(text)) {
    const v = t.value;
    if (v === "[" || v === "<<") {
      if (stack.length === 1) args.push("composite");
      stack.push(v === "[" ? "]" : ">>");
      continue;
    }
    if (v === "]" || v === ">>") {
      if (stack.pop() !== v) return [];
      continue;
    }
    if (stack.length) {
      if (stack.length === 1 && stack[0] === ">>") args.push(v);
      continue;
    }
    if (v === "BI") return [];
    if (v === "BDC" || v === "BMC") {
      const tag = args[0];
      let kind: Span["kind"] | undefined;
      if (v === "BDC" && tag === "/OC") kind = "ocg";
      if (v === "BDC" && tag === "/Artifact" && isWatermark(args.slice(1), resources)) kind = "artifact";
      open.push({start, kind});
    } else if (v === "EMC") {
      const begin = open.pop();
      if (!begin) return [];
      if (begin.kind) spans.push({ start: begin.start, end: t.end, kind: begin.kind });
    } else if (v.startsWith("/")) {
      if (!args.length) start = t.start;
      args.push(v);
      continue;
    }
    args = [];
  }
  return open.length || stack.length ? [] : spans.sort((a,b) => a.start - b.start);
}

// Match the complete envelope emitted by LayeredWatermarkEmbedder. The base
// may itself contain arbitrary q/Q pairs, strings, graphics and inline images.
export function vectorEnvelope(text: string, pageIndex: number) {
  const left = text.indexOf("q\n");
  let right = text.lastIndexOf("\nQ\nq ");
  while (right > left && text.endsWith(" TJ ET", right)) {
    right = text.lastIndexOf("\nQ\nq ", right - 1);
  }
  if (left <= 0 || right <= left) return;
  const prefix = text.slice(0, left);
  const suffix = text.slice(right + 3);
  const tile = /^q 0\.\d{2} g \/WmG(\d+)_[0-3] gs (?:-?\d+\.\d+ ){6}cm\nBT \/WmF\1 1[3-7] Tf 1 0 0 1 0 0 Tm \[.+\] TJ ET\nQ\n/;
  const dot = /^q 0\.85 0\.85 0\.55 rg \d+\.\d \d+\.\d 0\.9 0\.9 re f Q\n/;
  let tiles = 0, dots = 0;
  for (let part of [prefix, suffix]) {
    while (part.length) {
      const m = tile.exec(part) ?? dot.exec(part);
      if (!m) return;
      if (m[1]) {
        if (Number(m[1]) !== pageIndex) return;
        tiles++;
      } else dots++;
      part = part.slice(m[0].length);
    }
  }
  if (tiles && dots) return { base: text.slice(left + 2, right), tiles, dots, prefix: left };
}
