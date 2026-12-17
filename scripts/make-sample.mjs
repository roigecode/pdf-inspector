/**
 * make-sample.mjs — regenerate public/sample-watermarked.pdf from any clean PDF.
 *
 * Stamps a NAIVE tiled watermark (uniform gray, 45°, alpha ExtGState, literal
 * Tj strings appended as self-contained q..BT..ET..Q blocks) — deliberately
 * the same breakable pattern the Deobfuscate tab teaches you to defeat.
 * Usage: node scripts/make-sample.mjs [clean.pdf] ["Name"] ["email"]
 */
import { rgb, PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import { readFileSync, writeFileSync } from "node:fs";

const [src = "public/test_document_original.pdf", name = "Jane Doe", email = "jane.doe@example.com"] =
  process.argv.slice(2);

const esc = (s) =>
  s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/@/g, "\\100").replace(/\./g, "\\056");

function ensureDict(parent, key) {
  let dict = parent.lookupMaybe(PDFName.of(key), PDFDict);
  if (!dict) {
    parent.set(PDFName.of(key), parent.context.obj({}));
    dict = parent.lookupMaybe(PDFName.of(key), PDFDict);
  }
  return dict;
}

const doc = await PDFDocument.load(readFileSync(src));
for (const page of doc.getPages()) {
  const { width, height } = page.getSize();
  const font = doc.embedStandardFont("Helvetica");
  const node = page.node;
  const resources = ensureDict(node, "Resources");
  ensureDict(resources, "Font").set(PDFName.of("F2"), font.ref);
  const gsRef = doc.context.register(doc.context.obj({ Type: "ExtGState", ca: 0.3, CA: 0.3 }));
  ensureDict(resources, "ExtGState").set(PDFName.of("gRLs0"), gsRef);

  // 20 uniform tiles/page — the exact pattern our census fingerprints
  const cos45 = Math.SQRT1_2.toFixed(6);
  let ops = `q\n0 0 ${width.toFixed(2)} ${height.toFixed(2)} re\nW\nn\n0.6 0.6 0.6 rg\n/gRLs0 gs\n`;
  let tiles = 0;
  for (let ty = -50; ty < height + 400 && tiles < 20; ty += 200) {
    for (let tx = -120; tx < width + 300 && tiles < 20; tx += 260) {
      ops +=
        `q\n${cos45} ${cos45} -${cos45} ${cos45} ${tx} ${ty} cm\n` +
        `BT\n1 0 0 1 -49.7 7 Tm\n/F2 15 Tf\n18 TL\n(${esc(name)}) Tj\nT*\nET\n` +
        `BT\n1 0 0 1 -80.1 -9 Tm\n/F2 15 Tf\n18 TL\n(${esc(email)}) Tj\nT*\nET\nQ\n`;
      tiles++;
    }
  }
  ops += "Q\n";

  const contentsRef = node.get(PDFName.of("Contents"));
  const existing = contentsRef ? doc.context.lookup(contentsRef) : null;
  let base = "";
  if (existing instanceof PDFRawStream) {
    base = Buffer.from(decodePDFRawStream(existing).decode()).toString("latin1");
  } else if (existing instanceof PDFArray) {
    const first = doc.context.lookup(existing.asArray()[0]);
    if (first instanceof PDFRawStream) base = Buffer.from(decodePDFRawStream(first).decode()).toString("latin1");
  }
  // Wrap the base stream in q..Q so its leftover graphics state (Skia leaves
  // a global Y-flip CTM dangling) is discarded before our ops run; q/Q-
  // balanced bases render identically under the wrap. Prepending would lose
  // the stamp under the producer's white page-fill.
  const qq = (base.match(/\bq\b/g) ?? []).length;
  const QQ = (base.match(/\bQ\b/g) ?? []).length;
  const merged = qq === QQ ? `q\n${base}\nQ\n${ops}` : `${base}\n${ops}`;
  const ref = doc.context.register(doc.context.flateStream(Buffer.from(merged, "latin1")));
  node.set(PDFName.of("Contents"), ref);
}

writeFileSync("public/sample-watermarked.pdf", await doc.save());
console.log(`wrote public/sample-watermarked.pdf — naive tiled stamp "${name}" / "${email}" (20 tiles/page)`);

// The map compares two real copies of one report. Keep the tiled fixture above
// separate so the CLI can still stamp an arbitrary input.
const report = await PDFDocument.create();
const page = report.addPage([540, 680]);
const bold = report.embedStandardFont("Helvetica-Bold");
const regular = report.embedStandardFont("Helvetica");
const label = (text, x, y, size, font = regular) => page.drawText(text, { x, y, size, font });
const rule = (y) => page.drawRectangle({ x: 42, y, width: 456, height: 1 });
label("PRESS   /   01", 42, 628, 12, bold);
label("PRODUCTION REPORT", 361, 628, 12);
rule(612);
label("Print volume", 40, 547, 50, bold);
label("January to September   /   Copies per month", 43, 517, 16);
label("The press produced 980 copies in September, its highest monthly", 42, 454, 15);
label("total this year. Output more than doubled since April.", 42, 431, 15);
const counts = [240, 430, 380, 460, 520, 660, 850, 720, 980];
for (const [i, count] of counts.entries()) {
  const x = 46 + i * 51;
  page.drawRectangle({ x, y: 160, width: 39, height: count / 5, color: rgb(.48,.73,.63) });
  label(String(count), x + 6, 168 + count / 5, 15, bold);
  label(["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep"][i], x + 7, 136, 13);
}
rule(159);
rule(86);
label("TOTAL COPIES", 42, 56, 13, bold);
label(counts.reduce((a, b) => a + b).toLocaleString("en-US"), 430, 52, 24, bold);
writeFileSync("public/print-run.pdf", await report.save());

const resources = page.node.Resources();
ensureDict(resources, "Font").set(PDFName.of("Stamp"), bold.ref);
ensureDict(resources, "ExtGState").set(PDFName.of("Fade"), report.context.obj({ Type: "ExtGState", ca: 0.63 }));
const stamps = [132, 373].map(y =>
  `q /Fade gs 0.05 g BT /Stamp 105 Tf 0.866 0.5 -0.5 0.866 135 ${y} Tm (DRAFT) Tj ET Q\n`,
).join("");
page.node.addContentStream(report.context.register(report.context.flateStream(stamps)));
writeFileSync("public/print-run-draft.pdf", await report.save());
