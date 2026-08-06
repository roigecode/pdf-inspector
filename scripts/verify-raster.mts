/**
 * Throwaway verification for the max-quality raster pipeline (run: npx tsx scripts/verify-raster.mts).
 * Embeds with the raster profile, then checks: effective DPI, codec per page,
 * stego dot read-back, pixel-threshold attack resistance, and dumps page-1 pixels for eyeballing.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import sharp from "sharp";
import { LayeredWatermarkEmbedder } from "@/infrastructure/pdf/LayeredWatermarkEmbedder";
import { attributionReadBack, pixelThresholdAttack } from "@/infrastructure/pdf/AttackBattery";
import type { EventSink } from "@/domain/watermark/ports";
import type { ObfuscationSpec } from "@/domain/watermark/model";

const sink: EventSink = { emit: (e) => e.type === "status" && console.log("  ·", (e as { message?: string }).message) };

const clean = new Uint8Array(readFileSync("public/test_document_original.pdf"));
const spec: ObfuscationSpec = {
  profile: "raster",
  lines: ["CONFIDENTIAL", "ada@example.com"],
  recipientId: "ada@example.com",
  opacity: 0.18,
  angleDeg: -30,
  density: 1,
};

console.log(`input: ${(clean.length / 1e6).toFixed(2)} MB`);
const t0 = Date.now();
const out = await new LayeredWatermarkEmbedder().embed(clean, spec, sink);
console.log(`embed: ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${(out.length / 1e6).toFixed(2)} MB`);
writeFileSync("/tmp/raster-maxq.pdf", out);

// --- inspect embedded page images: dims -> effective DPI, codec -------------
const doc = await PDFDocument.load(out);
for (const [i, page] of doc.getPages().entries()) {
  const { width, height } = page.getSize();
  const resources = page.node.lookupMaybe(PDFName.of("Resources"), PDFDict);
  const xobjects = resources?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  if (!xobjects) continue;
  for (const key of xobjects.keys()) {
    const looked = doc.context.lookup(xobjects.get(key));
    if (!(looked instanceof PDFRawStream)) continue;
    const w = Number(looked.dict.get(PDFName.of("Width")));
    const h = Number(looked.dict.get(PDFName.of("Height")));
    const filter = looked.dict.get(PDFName.of("Filter"))?.toString();
    console.log(`page ${i + 1}: ${width.toFixed(0)}x${height.toFixed(0)}pt, image ${w}x${h}px, ${filter} -> ${((w / width) * 72).toFixed(0)} ppi`);
    if (i === 0) {
      // dump page-1 pixels for eyeballing
      if (filter?.includes("DCTDecode")) {
        writeFileSync("/tmp/page1.jpg", looked.contents);
      } else {
        const raw = decodePDFRawStream(looked).decode();
        await sharp(Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength), { raw: { width: w, height: h, channels: 3 } })
          .png()
          .toFile("/tmp/page1.png");
      }
    }
  }
}

// --- security layers still intact? -------------------------------------------
const readBack = await attributionReadBack(out, spec.recipientId);
console.log(`attribution read-back: ${readBack.outcome} — ${readBack.detail}`);
const pixel = await pixelThresholdAttack(clean, out);
console.log(`pixel threshold attack: ${pixel.outcome} — ${pixel.detail}`);
