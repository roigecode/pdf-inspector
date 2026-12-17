import type { AnalysisReport, StreamSample, WatermarkClass } from "@/domain/watermark/model";

export interface Comparison {
  kind: "sample" | "removal" | "embedding";
  fileName: string;
  bytes: Uint8Array;
}
const pairs = {
  sample: { left: "Marked PDF", right: "Clean PDF", forward: "REMOVE", back: "ADD" },
  removal: { left: "Original PDF", right: "Edited PDF", forward: "EDITED", back: "ORIGINAL" },
  embedding: { left: "Marked PDF", right: "Source PDF", forward: "SOURCE", back: "MARKED" },
};

const locations: Record<WatermarkClass, number> = {
  artifact: 3, "vector-profile": 3, annotation: 1, xobject: 2, raster: 2, "content-stream": 3, "invisible-text": 3, ocg: 3,
};

export function hex(n: number, length = 2) {
  return n.toString(16).toUpperCase().padStart(length, "0");
}

export function layers(report: AnalysisReport, bytes: Uint8Array, pageNo: number, comparison?: Comparison): Layer[] {
  const { structure, document } = report;
  const page = structure.pages[pageNo - 1];
  const stream = page.stream;
  const findings = report.watermarks.filter(f => f.pages.includes(pageNo));
  const evidence = (layer: number) => findings.filter(f => locations[f.class] === layer).map(f =>
    f.class === "raster" ? "Image-only page. Pixel watermark unknown." : f.payload ?? f.summary,
  );
  const pair = comparison && pairs[comparison.kind];
  const encoder = new TextEncoder();
  return [
    {
      name: "File index",
      source: "Raw file", bytes, start: 0,
      description: `PDF ${document.pdfVersion} · ${structure.objects} objects · ${document.eofMarkers} EOF`,
      marks: structure.watermarkId ? [`/Info /WatermarkID ${structure.watermarkId}`] : [],
    },
    {
      name: "Page tree",
      source: "Parsed page dictionary", bytes: encoder.encode(page.dictionary), start: 0,
      description: `${page.ref} · ${page.annotations} annotations`,
      marks: evidence(1),
    },
    {
      name: "Resources",
      source: "Parsed resource dictionary", bytes: encoder.encode(page.resources), start: 0,
      description: [...page.fonts, ...page.objects].join(" · ") || "No fonts or XObjects listed",
      marks: evidence(2),
    },
    {
      name: "Content stream",
      source: stream ? `${stream.decoded ? "Decoded" : "Encoded"} stream · ${stream.ref}` : "No stream",
      bytes: stream?.bytes ?? new Uint8Array(), start: stream?.start ?? 0, match: stream?.match,
      description: [`${page.operators} operators`, stream?.filter, page.invisibleText && "Invisible text"].filter(Boolean).join(" · "),
      marks: evidence(3),
    },
    {
      name: pair?.left ?? "Page output", arrow: pair?.back,
      source: "Raw file trailer", bytes: bytes.subarray(-256), start: Math.max(0, bytes.length - 256),
      description: `Page ${pageNo} of ${document.pages} · ${page.streamCount} content streams`,
      marks: findings.filter(f => f.geometry[pageNo]?.length).map(f => f.payload ?? f.summary),
    },
    ...(comparison && pair ? [{
      name: pair.right, arrow: pair.forward,
      source: pair.right + " trailer",
      bytes: comparison.bytes.subarray(-256), start: Math.max(0, comparison.bytes.length - 256),
      description: `${comparison.fileName} · Page ${pageNo} · ${comparison.bytes.length.toLocaleString()} bytes`,
      marks: [],
      pageBytes: comparison.bytes,
    }] : []),
  ];
}

export interface Layer {
  name: string;
  source: string;
  bytes: Uint8Array;
  start: number;
  description: string;
  marks: string[];
  match?: StreamSample["match"];
  pageBytes?: Uint8Array;
  arrow?: string;
}
