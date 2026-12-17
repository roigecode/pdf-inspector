import { PDFArray, PDFDict, PDFName, PDFRawStream, decodePDFRawStream, type PDFPage } from "pdf-lib";
import type { PageStructure, StreamSample } from "@/domain/watermark/model";
import { bytesToLatin1, findTextOperator } from "./contentStream";
import { markedSpans, vectorEnvelope } from "./markedContent";
import { asPDFDict } from "./pdfObjects";

// Keep only a window, even when a page paints megabytes of graphics.
const WINDOW = 512;

function sampleStream(stream: PDFRawStream, ref: string, payloads: Set<string>, resources: PDFDict | undefined, vectorPage?: number): StreamSample {
  const filter = stream.dict.get(PDFName.of("Filter"))?.toString() ?? "unfiltered";
  let bytes = stream.getContents();
  let decoded = false;
  try {
    bytes = decodePDFRawStream(stream).decode();
    decoded = true;
  } catch {
    // Some filters can only be interpreted by the renderer.
  }
  const text = decoded ? bytesToLatin1(bytes) : "";
  const artifacts = markedSpans(text, resources).filter(s => s.kind === "artifact");
  const vector = vectorPage === undefined ? undefined : vectorEnvelope(text, vectorPage);
  let match: StreamSample["match"] = findTextOperator(text, payloads);
  if (artifacts.length) match = { ...artifacts[0], kind: "artifact", payload: "/Watermark" };
  if (vector) match = {start: 0, end: vector.prefix, kind: "vector-profile", payload: "Vector tiles"};

  const start = match ? Math.max(0, Math.floor(match.start / 16) * 16 - 32) : 0;
  return { ref, filter, decoded, length: bytes.length, start, bytes: bytes.slice(start, start + WINDOW), match,
    artifacts: artifacts.length, vector: vector && {tiles: vector.tiles, dots: vector.dots} };
}

export function pageStructure(page: PDFPage, operators: number, invisibleText: boolean, payloads: Set<string>, vectorPage?: number): PageStructure {
  const { node, doc } = page;
  const resources = node.Resources();
  function entries(key: string, property: string) {
    const dict = resources?.lookupMaybe(PDFName.of(key), PDFDict);
    return (dict?.entries() ?? []).slice(0, 24).map(([name, ref]) => {
      const item = asPDFDict(doc.context.lookup(ref));
      return [name, item?.get(PDFName.of(property))].filter(Boolean).join(" ");
    });
  }

  const contents = node.Contents();
  const refs = contents instanceof PDFArray ? contents.asArray() : [node.get(PDFName.of("Contents"))];
  let stream: StreamSample | undefined;
  let artifacts = 0;
  for (const ref of refs) {
    const raw = doc.context.lookup(ref);
    if (!(raw instanceof PDFRawStream)) continue;
    const sample = sampleStream(raw, ref === raw ? "direct" : String(ref), payloads, resources, vectorPage);
    artifacts += sample.artifacts;
    if (!stream || sample.artifacts || (!stream.match && (sample.match || sample.length > stream.length))) stream = sample;
  }
  if (stream) stream.artifacts = artifacts;
  return {
    ref: page.ref.toString(),
    parent: node.get(PDFName.of("Parent"))?.toString(),
    dictionary: node.toString().slice(0, WINDOW),
    resources: resources?.toString().slice(0, WINDOW) ?? "",
    annotations: node.Annots()?.size() ?? 0,
    fonts: entries("Font", "BaseFont"),
    objects: entries("XObject", "Subtype"),
    operators, invisibleText,
    streamCount: contents ? refs.length : 0, stream,
  };
}
