/**
 * Domain model — the ubiquitous language of pdf-inspector.
 *
 * Watermark classes mirror the ways a watermark can physically exist inside a
 * PDF file. The whole point of the Deobfuscate feature is that each class has
 * a different removal attack; the point of Obfuscate is to pick classes with
 * no cheap attack.
 */

export type WatermarkClass =
  | "artifact" // pagination artifact explicitly tagged /Watermark
  | "vector-profile" // this app’s fragmented tiles and vector dots
  | "annotation" // /Watermark or /Stamp entries in a page's /Annots
  | "ocg" // content gated behind an Optional Content Group ("layer")
  | "xobject" // a reusable Form XObject painted via a Do operator
  | "content-stream" // operators drawn straight into /Contents
  | "raster" // burned into page pixels — one big image per page
  | "invisible-text"; // text render mode 3/7, white-on-white, 1pt tricks

/** How hard a finding is to remove, mapped to the attack required. */
export type Removability =
  | "clean" // surgical removal, zero collateral damage
  | "heuristic" // removable, but the edit is pattern-based — verify output
  | "destructive" // removal destroys real content (inpainting)
  | "not-removable"; // no operator-level attack exists

/** A rectangle in PDF user units, origin bottom-left, plus rotation. */
export interface Quad {
  x: number;
  y: number;
  w: number;
  h: number;
  angleDeg: number;
}

/** One decompiled content-stream operator, as shown in the live trace. */
export interface OperatorTrace {
  index: number;
  name: string;
  args: string;
}

export interface WatermarkStyle {
  color?: string;
  alpha?: number;
  rotationDeg?: number;
  fontSize?: number;
  tiledCount?: number;
}

export interface WatermarkFinding {
  /** Stable id — findings on multiple pages share one id and union pages. */
  id: string;
  class: WatermarkClass;
  pages: number[];
  summary: string;
  detail: string;
  /** Extracted watermark payload, e.g. the recipient's email. */
  payload?: string;
  confidence: "certain" | "high" | "medium";
  removability: Removability;
  style?: WatermarkStyle;
  /** page number -> highlight boxes (PDF user units, y-up). */
  geometry: Record<number, Quad[]>;
  /** page number -> decompiled operator window (first occurrence only). */
  evidence: Record<number, OperatorTrace[]>;
}

export interface ActiveContentFinding {
  key: string;
  where: string;
  detail?: string;
  count?: number;
}

export interface HiddenContentFinding {
  type:
    | "cropped-content"
    | "ocg-off-by-default"
    | "external-reference"
    | "incremental-updates"
    | "embedded-file";
  pages: number[] | "document-level";
  detail: string;
}

export interface DocumentInfo {
  fileName: string;
  sizeBytes: number;
  pages: number;
  encrypted: boolean;
  pdfVersion: string;
  producer?: string;
  creator?: string;
  eofMarkers: number;
  incrementalUpdates: boolean;
  ocgLayers: number;
}

export interface StreamSample {
  ref: string;
  filter: string;
  decoded: boolean;
  length: number;
  start: number;
  bytes: Uint8Array;
  /** Half-open byte range of a matching text operator in this decoded stream. */
  match?: { start: number; end: number; payload: string; kind?: "artifact" | "vector-profile" };
  artifacts: number;
  vector?: { tiles: number; dots: number };
}

export interface PageStructure {
  ref: string;
  parent?: string;
  dictionary: string;
  resources: string;
  fonts: string[];
  objects: string[];
  annotations: number;
  operators: number;
  invisibleText: boolean;
  streamCount: number;
  stream?: StreamSample;
}

export interface AnalysisReport {
  structure: {
    root: string;
    objects: number;
    watermarkId?: string;
    pages: PageStructure[];
  };
  document: DocumentInfo;
  watermarks: WatermarkFinding[];
  activeContent: ActiveContentFinding[];
  hiddenContent: HiddenContentFinding[];
}

export interface RemovalSummary {
  perClass: Partial<Record<WatermarkClass, number>>;
  removedPayloads: string[];
  sanitized: Record<string, number>;
}

export type ObfuscationProfile = "raster" | "vector";

export interface ObfuscationSpec {
  profile: ObfuscationProfile;
  /** Lines of the visible mark, e.g. [name, email]. */
  lines: string[];
  /** Forensic id encoded into the steganographic dot grid + metadata. */
  recipientId: string;
  opacity: number; // 0.05 - 0.5
  angleDeg: number; // base tiling angle
  density: number; // 0.5 sparse - 2 dense
}

/** Self-attack verdict produced after obfuscation. */
export interface AttackAttempt {
  /** attack name, e.g. "operator excision", "pixel threshold", "paranoid census", "attribution read-back" */
  name: string;
  target: string;
  outcome: "resisted" | "partial" | "defeated" | "verified";
  detail: string;
}

export interface AttackReport {
  detected: Array<{ class: WatermarkClass; summary: string; removability: Removability }>;
  removedByOurTool: Partial<Record<WatermarkClass, number>>;
  attempts: AttackAttempt[];
  survived: boolean;
  verdict: string;
}
