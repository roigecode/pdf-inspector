import type { StreamEvent } from "./pipelineEvents";
import type {
  AnalysisReport,
  AttackAttempt,
  ObfuscationSpec,
  RemovalSummary,
  WatermarkClass,
} from "@/domain/watermark/model";

/** Driven (output) port for progress and result messages. */
export interface EventSink {
  emit(event: StreamEvent): void;
}

/** Driven (output) port for inspecting a PDF. */
export interface PdfInspector {
  inspect(
    pdf: Uint8Array,
    fileName: string,
    sink: EventSink,
  ): Promise<AnalysisReport>;
}

/** Driven (output) port for removing selected watermark structures. */
export interface WatermarkRemover {
  remove(
    pdf: Uint8Array,
    classes: WatermarkClass[],
    sanitize: boolean,
    sink: EventSink,
    /** Explicit kill list — only these decoded payload strings are excised.
     * Empty means nothing text-scoped is touched (never derive a census here:
     * books repeat legitimate prose constantly). */
    payloads?: string[],
  ): Promise<{ bytes: Uint8Array; summary: RemovalSummary }>;
}

/** Driven (output) port for embedding a layered watermark. */
export interface WatermarkEmbedder {
  embed(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array>;
}

/** Driven (output) port for evaluating watermark robustness. */
export interface RobustnessEvaluator {
  evaluate(
    clean: Uint8Array,
    marked: Uint8Array,
    recipientId: string,
    removableClasses: WatermarkClass[],
    detectedPayloads?: string[],
  ): Promise<{ attempts: AttackAttempt[]; removedByOurTool: Partial<Record<WatermarkClass, number>> }>;
}
