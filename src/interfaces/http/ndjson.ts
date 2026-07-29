/**
 * Driving adapter helpers: NDJSON-over-HTTP streaming.
 *
 * Vercel serverless supports streamed responses (no WebSockets needed) — the
 * client reads the body incrementally with fetch + ReadableStream and renders
 * the decompiler feed as events arrive.
 */
import type { EventSink } from "@/domain/watermark/ports";
import type { StreamEvent } from "@/domain/watermark/events";

export const NDJSON_HEADERS = {
  "Content-Type": "application/x-ndjson; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  "X-Accel-Buffering": "no",
};

export function ndjsonStream(
  run: (sink: EventSink) => Promise<void>,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const sink: EventSink = {
        emit(event: StreamEvent) {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        },
      };
      try {
        await run(sink);
      } catch (err) {
        sink.emit({
          type: "error",
          message: err instanceof Error ? err.message : String(err),
        });
        sink.emit({ type: "done" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: NDJSON_HEADERS });
}

export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export async function readPdfAndParams(
  req: Request,
): Promise<{ pdf: Uint8Array; fileName: string; params: Record<string, unknown> }> {
  let form: FormData;
  try {
    form = await req.formData();
  } catch (err) {
    throw new Error(
      `could not read the upload (truncated or malformed multipart body) — ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const file = form.get("file");
  if (!(file instanceof File)) throw new Error("missing 'file' form field");
  if (file.size > MAX_UPLOAD_BYTES)
    throw new Error(`file too large (${(file.size / 1e6).toFixed(0)} MB — 100 MB max)`);
  const paramsRaw = form.get("params");
  const params = typeof paramsRaw === "string" ? (JSON.parse(paramsRaw) as Record<string, unknown>) : {};
  const bytes = new Uint8Array(await file.arrayBuffer());
  return { pdf: bytes, fileName: file.name || "document.pdf", params };
}

/** Wrap route input parsing so upload errors arrive as NDJSON, not a bare 500. */
export function withUploadErrors(
  handler: (input: { pdf: Uint8Array; fileName: string; params: Record<string, unknown> }) => Promise<Response>,
) {
  return async (req: Request): Promise<Response> => {
    try {
      const input = await readPdfAndParams(req);
      return await handler(input);
    } catch (err) {
      return ndjsonStream(async (sink) => {
        sink.emit({ type: "error", message: err instanceof Error ? err.message : String(err) });
        sink.emit({ type: "done" });
      });
    }
  };
}
