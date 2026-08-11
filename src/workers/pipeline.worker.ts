/**
 * Pipeline worker — runs every PDF compute use case (decompile, deobfuscate,
 * obfuscate) off the main thread. This is the composition root that used to
 * live in the /api routes: it wires ports to adapters and streams the same
 * StreamEvent union back over postMessage instead of NDJSON-over-HTTP.
 *
 * Protocol:
 *   in : { id, cmd, fileName, params?, pdf } — pdf is a transferred ArrayBuffer
 *   out: { id, event } — one message per StreamEvent, ending in "done"
 *
 * Error semantics mirror the old server's ndjsonStream: a failed run emits
 * { type: "error" } followed by { type: "done" } — never an uncaught crash.
 */
import type { EventSink } from "@/domain/watermark/ports";
import type { StreamEvent } from "@/domain/watermark/events";
import {
  decompilePdf,
  deobfuscatePdf,
  obfuscatePdf,
  parseClasses,
  parseObfuscationSpec,
} from "@/application/useCases";
import { PdfJsInspector } from "@/infrastructure/pdf/PdfJsInspector";
import { PdfLibRemover } from "@/infrastructure/pdf/PdfLibRemover";
import { LayeredWatermarkEmbedder } from "@/infrastructure/pdf/LayeredWatermarkEmbedder";
import { PdfAttackBattery } from "@/infrastructure/pdf/AttackBattery";

export type PipelineCommand = "decompile" | "deobfuscate" | "obfuscate";

export interface PipelineRequest {
  id: number;
  cmd: PipelineCommand;
  fileName: string;
  params?: Record<string, unknown>;
  pdf: ArrayBuffer;
}

export interface PipelineMessage {
  id: number;
  event: StreamEvent;
}

// tsconfig ships the DOM lib only, so `self` is typed as Window — narrow it
// to the worker-scope surface we actually use.
const scope = self as unknown as {
  onmessage: ((msg: MessageEvent<PipelineRequest>) => void) | null;
  postMessage(message: PipelineMessage): void;
};

scope.onmessage = async (msg: MessageEvent<PipelineRequest>) => {
  const { id, cmd, fileName, params = {}, pdf } = msg.data;
  const sink: EventSink = {
    emit: (event: StreamEvent) => scope.postMessage({ id, event }),
  };
  try {
    const bytes = new Uint8Array(pdf);
    if (cmd === "decompile") {
      await decompilePdf(new PdfJsInspector(), { pdf: bytes, fileName }, sink);
    } else if (cmd === "deobfuscate") {
      const classes = parseClasses(params.classes);
      const sanitize = params.sanitize !== false;
      const payloads = Array.isArray(params.payloads)
        ? params.payloads.map(String).slice(0, 500)
        : undefined;
      await deobfuscatePdf(
        new PdfJsInspector(),
        new PdfLibRemover(),
        { pdf: bytes, fileName, classes, sanitize, payloads },
        sink,
      );
    } else if (cmd === "obfuscate") {
      const spec = parseObfuscationSpec(params.spec);
      await obfuscatePdf(
        new PdfJsInspector(),
        new LayeredWatermarkEmbedder(),
        new PdfAttackBattery(new PdfLibRemover()),
        { pdf: bytes, fileName, spec },
        sink,
      );
    } else {
      throw new Error(`unknown pipeline command: ${String(cmd)}`);
    }
  } catch (err) {
    sink.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
    sink.emit({ type: "done" });
  }
};
