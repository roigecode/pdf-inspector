/**
 * POST /api/obfuscate — multipart(file, params{spec})
 * -> NDJSON stream: embed progress, self-attack report, watermarked PDF.
 */
import { ndjsonStream, withUploadErrors } from "@/interfaces/http/ndjson";
import { obfuscatePdf, parseObfuscationSpec } from "@/application/useCases";
import { PdfJsInspector } from "@/infrastructure/pdf/PdfJsInspector";
import { PdfLibRemover } from "@/infrastructure/pdf/PdfLibRemover";
import { LayeredWatermarkEmbedder } from "@/infrastructure/pdf/LayeredWatermarkEmbedder";
import { PdfAttackBattery } from "@/infrastructure/pdf/AttackBattery";

export const runtime = "nodejs";
export const maxDuration = 300;

export const POST = withUploadErrors(async ({ pdf, fileName, params }) => {
  const spec = parseObfuscationSpec(params.spec);
  return ndjsonStream(async (sink) => {
    await obfuscatePdf(new PdfJsInspector(), new LayeredWatermarkEmbedder(), new PdfAttackBattery(new PdfLibRemover()), { pdf, fileName, spec }, sink);
  });
});
