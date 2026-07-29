/**
 * POST /api/deobfuscate — multipart(file, params{classes, sanitize})
 * -> NDJSON stream: analysis events, removal summary, clean PDF as base64.
 */
import { ndjsonStream, withUploadErrors } from "@/interfaces/http/ndjson";
import { deobfuscatePdf, parseClasses } from "@/application/useCases";
import { PdfJsInspector } from "@/infrastructure/pdf/PdfJsInspector";
import { PdfLibRemover } from "@/infrastructure/pdf/PdfLibRemover";

export const runtime = "nodejs";
export const maxDuration = 60;

export const POST = withUploadErrors(async ({ pdf, fileName, params }) => {
  const classes = parseClasses(params.classes);
  const sanitize = params.sanitize !== false;
  const payloads = Array.isArray(params.payloads) ? params.payloads.map(String).slice(0, 500) : undefined;
  return ndjsonStream(async (sink) => {
    await deobfuscatePdf(new PdfJsInspector(), new PdfLibRemover(), { pdf, fileName, classes, sanitize, payloads }, sink);
  });
});
