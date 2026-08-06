/** Multi-page stress: 10 pages (8 dense text + 2 photo), watch time/RSS, verify per-page codec + dots. */
import { writeFileSync } from "node:fs";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import path from "node:path";
import { PDFDocument, PDFDict, PDFName, PDFRawStream } from "pdf-lib";
import { LayeredWatermarkEmbedder } from "@/infrastructure/pdf/LayeredWatermarkEmbedder";
import { attributionReadBack } from "@/infrastructure/pdf/AttackBattery";
import type { ObfuscationSpec } from "@/domain/watermark/model";

GlobalFonts.registerFromPath(path.join(process.cwd(), "assets", "fonts", "DejaVuSans.ttf"), "WatermarkSans");

// --- build a 10-page input: 8 text pages + 2 photo pages ----------------------
const src = await PDFDocument.create();
const W = 1242, H = 1754; // ~150dpi canvas sources
for (let p = 0; p < 10; p++) {
  const c = createCanvas(W, H);
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, W, H);
  if (p === 4 || p === 8) {
    const g = ctx.createLinearGradient(0, 0, W, H);
    g.addColorStop(0, "#3a6073"); g.addColorStop(1, "#8e9eab");
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    const im = ctx.getImageData(0, 0, W, H);
    for (let i = 0; i < im.data.length; i += 4) { const n = (Math.random() - 0.5) * 24; im.data[i] += n; im.data[i+1] += n; im.data[i+2] += n; }
    ctx.putImageData(im, 0, 0);
  } else {
    ctx.fillStyle = "#111"; ctx.font = "24px WatermarkSans";
    for (let y = 80; y < H - 40; y += 34) ctx.fillText(`Page ${p + 1} — the quick brown fox jumps over the lazy dog. Auditors review every transaction record carefully.`, 50, y);
  }
  const jpg = await src.embedJpg(c.toBuffer("image/jpeg", 92));
  const page = src.addPage([595, 842]);
  page.drawImage(jpg, { x: 0, y: 0, width: 595, height: 842 });
}
const input = await src.save();
writeFileSync("/tmp/multipage-in.pdf", input);
console.log(`input: 10 pages, ${(input.length / 1e6).toFixed(2)} MB`);

const spec: ObfuscationSpec = { profile: "raster", lines: ["CONFIDENTIAL", "carol@example.com"], recipientId: "carol@example.com", opacity: 0.18, angleDeg: -30, density: 1 };
const t0 = Date.now();
const out = await new LayeredWatermarkEmbedder().embed(input, spec, { emit: (e) => e.type === "status" && process.stdout.write(".") });
console.log(`\nembed: ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${(out.length / 1e6).toFixed(2)} MB, peak RSS ${(process.memoryUsage().rss / 1e6).toFixed(0)} MB`);
writeFileSync("/tmp/multipage-out.pdf", out);

const doc = await PDFDocument.load(out);
for (const [i, page] of doc.getPages().entries()) {
  const { width } = page.getSize();
  const xo = page.node.lookupMaybe(PDFName.of("Resources"), PDFDict)?.lookupMaybe(PDFName.of("XObject"), PDFDict);
  for (const key of xo?.keys() ?? []) {
    const s = doc.context.lookup(xo!.get(key));
    if (s instanceof PDFRawStream) {
      const w = Number(s.dict.get(PDFName.of("Width")));
      console.log(`page ${i + 1}: ${s.dict.get(PDFName.of("Filter"))?.toString()} ${((w / width) * 72).toFixed(0)} ppi`);
    }
  }
}
const rb = await attributionReadBack(out, spec.recipientId);
console.log(`read-back: ${rb.outcome} — ${rb.detail.slice(0, 80)}`);
