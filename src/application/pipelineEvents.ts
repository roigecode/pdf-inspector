import type {
  ActiveContentFinding,
  AnalysisReport,
  AttackReport,
  DocumentInfo,
  HiddenContentFinding,
  OperatorTrace,
  RemovalSummary,
  WatermarkFinding,
} from "@/domain/watermark/model";

/**
 * Application progress and result messages consumed by the UI and worker transport.
 */
export type StreamEvent =
  | { type: "status"; stage: string; message: string }
  | { type: "document"; document: DocumentInfo }
  | { type: "page"; page: number; totalPages: number; width: number; height: number }
  | { type: "trace"; page: number; findingId: string; ops: OperatorTrace[] }
  | { type: "watermark"; finding: WatermarkFinding }
  | { type: "active"; finding: ActiveContentFinding }
  | { type: "hidden"; finding: HiddenContentFinding }
  | { type: "report"; report: AnalysisReport }
  | { type: "removal"; summary: RemovalSummary }
  | { type: "attack"; attack: AttackReport }
  | {
      type: "result";
      fileName: string;
      mimeType: string;
      base64: string;
      stats: Record<string, string | number>;
    }
  | { type: "error"; message: string }
  | { type: "done" };

export type StreamEventType = StreamEvent["type"];
