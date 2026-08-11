/**
 * Builds the 10-page mixed text/photo input document the multipage stress
 * spec drives through the UI — ported from scripts/verify-multipage.mts
 * (8 dense text pages + 2 noisy gradient photo pages, each a JPEG on a
 * 595×842pt page). Self-contained: @napi-rs/canvas + pdf-lib only.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { PDFDocument } from "pdf-lib";

let fontRegistered = false;

export async function buildMultipagePdf(outPath: string): Promise<string> {
  if (!fontRegistered) {
    GlobalFonts.registerFromPath(
      path.join(process.cwd(), "assets", "fonts", "DejaVuSans.ttf"),
      "WatermarkSans",
    );
    fontRegistered = true;
  }

  const src = await PDFDocument.create();
  const W = 1242;
  const H = 1754; // ~150dpi canvas sources
  for (let p = 0; p < 10; p++) {
    const c = createCanvas(W, H);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, W, H);
    if (p === 4 || p === 8) {
      const grad = ctx.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, "#3a6073");
      grad.addColorStop(1, "#8e9eab");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, W, H);
      const im = ctx.getImageData(0, 0, W, H);
      for (let i = 0; i < im.data.length; i += 4) {
        const n = (Math.random() - 0.5) * 24;
        im.data[i] += n;
        im.data[i + 1] += n;
        im.data[i + 2] += n;
      }
      ctx.putImageData(im, 0, 0);
    } else {
      ctx.fillStyle = "#111";
      ctx.font = "24px WatermarkSans";
      for (let y = 80; y < H - 40; y += 34) {
        ctx.fillText(
          `Page ${p + 1} — the quick brown fox jumps over the lazy dog. Auditors review every transaction record carefully.`,
          50,
          y,
        );
      }
    }
    const jpg = await src.embedJpg(c.toBuffer("image/jpeg", 92));
    const page = src.addPage([595, 842]);
    page.drawImage(jpg, { x: 0, y: 0, width: 595, height: 842 });
  }
  const input = await src.save();
  writeFileSync(outPath, input);
  return outPath;
}
