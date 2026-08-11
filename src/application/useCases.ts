/**
 * Application layer — use cases orchestrate ports, know nothing about
 * pdfjs/pdf-lib (inward dependencies only).
 */
import type { EventSink, PdfInspector, RobustnessEvaluator, WatermarkEmbedder, WatermarkRemover } from "@/domain/watermark/ports";
import type { StreamEvent } from "@/domain/watermark/events";
import { bytesToBase64 } from "./base64";
import type {
  AnalysisReport,
  AttackReport,
  ObfuscationSpec,
  Removability,
  WatermarkClass,
} from "@/domain/watermark/model";

export interface DecompileInput {
  pdf: Uint8Array;
  fileName: string;
}

/** Use case 1: decompile — deep structural analysis, streamed live. */
export async function decompilePdf(
  inspector: PdfInspector,
  input: DecompileInput,
  sink: EventSink,
): Promise<AnalysisReport> {
  const report = await inspector.inspect(input.pdf, input.fileName, sink);
  sink.emit({ type: "done" });
  return report;
}

export interface DeobfuscateInput extends DecompileInput {
  classes: WatermarkClass[];
  sanitize: boolean;
  /** Explicit payloads to excise; defaults to the certain/high findings. */
  payloads?: string[];
}

/** Use case 2: analyze, remove what's removable, stream the clean file back. */
export async function deobfuscatePdf(
  inspector: PdfInspector,
  remover: WatermarkRemover,
  input: DeobfuscateInput,
  sink: EventSink,
): Promise<void> {
  const report = await inspector.inspect(input.pdf, input.fileName, sink);

  const removable = new Set(
    report.watermarks.filter((w) => w.removability !== "not-removable").map((w) => w.class),
  );
  const wanted = new Set(input.classes);
  const targets = [...removable].filter((c) => wanted.has(c)) as WatermarkClass[];

  if (targets.length === 0 && !input.sanitize) {
    sink.emit({ type: "status", stage: "remove", message: "Nothing operator-removable found — nothing to do." });
  }

  const payloads =
    input.payloads && input.payloads.length > 0
      ? input.payloads
      : report.watermarks
          .filter((w) => (w.confidence === "certain" || w.confidence === "high") && w.payload)
          .map((w) => w.payload!);

  sink.emit({
    type: "status",
    stage: "remove",
    message: `Removing classes: ${targets.join(", ") || "none"} — ${payloads.length} payload(s) targeted`,
  });
  const { bytes, summary } = await remover.remove(input.pdf, targets, input.sanitize, sink, payloads);
  sink.emit({ type: "removal", summary });

  sink.emit({
    type: "result",
    fileName: input.fileName.replace(/\.pdf$/i, "") + ".clean.pdf",
    mimeType: "application/pdf",
    base64: bytesToBase64(bytes),
    stats: {
      removedBlocks: Object.values(summary.perClass).reduce((a, b) => a + (b ?? 0), 0),
      payloads: summary.removedPayloads.length,
      sanitized: Object.keys(summary.sanitized).length,
      sizeBytes: bytes.length,
    },
  });
  sink.emit({ type: "done" });
}

export interface ObfuscateInput extends DecompileInput {
  spec: ObfuscationSpec;
}

/** Use case 3: embed a layered watermark, then attack ourselves to prove it held. */
export async function obfuscatePdf(
  inspector: PdfInspector,
  embedder: WatermarkEmbedder,
  battery: RobustnessEvaluator,
  input: ObfuscateInput,
  sink: EventSink,
): Promise<void> {
  sink.emit({ type: "status", stage: "embed", message: `Embedding ${input.spec.profile}-profile watermark…` });
  const outBytes = await embedder.embed(input.pdf, input.spec, sink);

  // --- self-attack: decompiler + a battery of independent attack families ---
  sink.emit({ type: "status", stage: "attack", message: "Self-attack: running our decompiler against the watermarked file…" });
  const silent: EventSink = { emit: () => {} };
  const attackReport = await inspector.inspect(outBytes, "watermarked.pdf", silent);
  const detected = attackReport.watermarks.map((w) => ({
    class: w.class,
    summary: w.summary,
    removability: w.removability as Removability,
  }));

  const removableClasses = [
    ...new Set(
      attackReport.watermarks.filter((w) => w.removability !== "not-removable").map((w) => w.class),
    ),
  ] as WatermarkClass[];

  sink.emit({ type: "status", stage: "attack", message: "Running 4 attack families: excision · pixel threshold · paranoid census · attribution read-back…" });
  const detectedPayloads = attackReport.watermarks.filter((w) => w.payload).map((w) => w.payload!);
  const { attempts, removedByOurTool } = await battery.evaluate(input.pdf, outBytes, input.spec.recipientId, removableClasses, detectedPayloads);
  const defeated = attempts.some((a) => a.outcome === "defeated");
  const survived = !defeated;
  const verdict = survived
    ? "All four attack families resisted. Residual removal paths: image inpainting (destroys body text), OCR re-typesetting (re-authors the document), or photographing the screen — the attribution layer survives all three."
    : `Defeated by: ${attempts.filter((a) => a.outcome === "defeated").map((a) => a.name).join(", ")} — raise opacity/density so the mark shares pixels with body text, and prefer the raster profile.`;

  sink.emit({
    type: "attack",
    attack: { detected, removedByOurTool, attempts, survived, verdict } satisfies AttackReport,
  });

  sink.emit({
    type: "result",
    fileName: input.fileName.replace(/\.pdf$/i, "") + ".watermarked.pdf",
    mimeType: "application/pdf",
    base64: bytesToBase64(outBytes),
    stats: {
      profile: input.spec.profile,
      recipient: input.spec.recipientId,
      sizeBytes: outBytes.length,
      survivedSelfAttack: survived ? 1 : 0,
    },
  });
  sink.emit({ type: "done" });
}

/** Parse + validate an obfuscation spec from untrusted JSON. */
export function parseObfuscationSpec(raw: unknown): ObfuscationSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const lines = Array.isArray(r.lines) ? r.lines.map(String).filter((s) => s.trim()).slice(0, 4) : [];
  if (lines.length === 0) throw new Error("at least one watermark line is required");
  const profile = r.profile === "vector" ? "vector" : "raster";
  const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };
  return {
    profile,
    lines,
    recipientId: String(r.recipientId ?? lines[0]).slice(0, 64),
    opacity: clamp(r.opacity, 0.05, 0.5, 0.18),
    angleDeg: clamp(r.angleDeg, -80, 80, -45),
    density: clamp(r.density, 0.5, 2, 1),
  };
}

/** Parse watermark-class selections from untrusted JSON. */
export function parseClasses(raw: unknown): WatermarkClass[] {
  const valid: WatermarkClass[] = ["annotation", "ocg", "xobject", "content-stream", "raster", "invisible-text"];
  if (!Array.isArray(raw)) return ["annotation", "ocg", "xobject", "content-stream"];
  return raw.filter((c): c is WatermarkClass => valid.includes(c as WatermarkClass));
}

export type { StreamEvent };
