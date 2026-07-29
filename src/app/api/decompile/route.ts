/**
 * POST /api/decompile — multipart(file) -> NDJSON stream of analysis events.
 * Thin controller: parses input, wires ports to adapters, delegates.
 */
import { ndjsonStream, withUploadErrors } from "@/interfaces/http/ndjson";
import { decompilePdf } from "@/application/useCases";
import { PdfJsInspector } from "@/infrastructure/pdf/PdfJsInspector";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = withUploadErrors(async ({ pdf, fileName }) =>
  ndjsonStream(async (sink) => {
    await decompilePdf(new PdfJsInspector(), { pdf, fileName }, sink);
  }),
);
