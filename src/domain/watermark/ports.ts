import type { StreamEvent } from "./events";
import type {
  AnalysisReport,
  AttackAttempt,
  ObfuscationSpec,
  RemovalSummary,
  WatermarkClass,
} from "./model";

/** Driven port: anything the use cases can emit progress through. */
export interface EventSink {
  emit(event: StreamEvent): void;
}

/** Driving port: deep structural decompilation of a PDF. */
export interface PdfInspector {
  inspect(
    pdf: Uint8Array,
    fileName: string,
    sink: EventSink,
  ): Promise<AnalysisReport>;
}

/** Driving port: removes watermark classes that are operator-level removable. */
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

/** Driving port: embeds a layered, removal-resistant watermark. */
export interface WatermarkEmbedder {
  embed(pdf: Uint8Array, spec: ObfuscationSpec, sink: EventSink): Promise<Uint8Array>;
}

/** Driving port: attacks a watermarked file from several independent families. */
export interface RobustnessEvaluator {
  evaluate(
    clean: Uint8Array,
    marked: Uint8Array,
    recipientId: string,
    removableClasses: WatermarkClass[],
    detectedPayloads?: string[],
  ): Promise<{ attempts: AttackAttempt[]; removedByOurTool: Partial<Record<WatermarkClass, number>> }>;
}
