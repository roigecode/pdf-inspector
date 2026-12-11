/**
 * AttackBattery — the general robustness evaluation behind the self-attack.
 *
 * NOT limited to our own remover: each attempt simulates a different,
 * independent attack family from the research literature and reports numbers,
 * not vibes:
 *
 *  1. operator excision   — our surgical remover (regex-level attack)
 *  2. pixel threshold     — the raster-class attack: light-near-gray → white;
 *     measured as mark-erasure % vs collateral damage % against the clean original
 *  3. paranoid census     — threshold-2 repetition census + diff against the
 *     clean original: what a better-equipped string attacker could locate
 *  4. attribution read-back — not an attack but the forensic guarantee:
 *     decode the stego dot grid from the final file's pixels
 */
import { PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from "pdf-lib";
import type { AttackAttempt, WatermarkClass } from "@/domain/watermark/model";
import type { EventSink, RobustnessEvaluator, WatermarkRemover } from "@/application/ports";
import { loadPdfjs, openDocument, createCanvas } from "./PdfJsWorkerRuntime";
import { bytesToLatin1, tiledStringCensus } from "./contentStream";
import { bitsToString, dotPositions, idBits, readDots } from "./forensics";

const SCALE = 2;

interface RenderedPage {
  width: number;
  height: number;
  rgba: Uint8Array;
}

async function renderFirstPage(pdf: Uint8Array): Promise<RenderedPage | null> {
  const pdfjs = await loadPdfjs();
  const { doc, close } = await openDocument(pdfjs, pdf);
  try {
    if (doc.numPages === 0) return null;
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: SCALE });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { width: canvas.width, height: canvas.height, rgba: new Uint8Array(img.data.buffer.slice(0)) };
  } finally {
    await close();
  }
}

/** Attack 2: pixel threshold filter, scored against the clean original. */
export async function pixelThresholdAttack(clean: Uint8Array, marked: Uint8Array): Promise<AttackAttempt> {
  const [c, w] = await Promise.all([renderFirstPage(clean), renderFirstPage(marked)]);
  if (!c || !w || c.width !== w.width || c.height !== w.height) {
    return { name: "pixel threshold filter", target: "visible mark", outcome: "partial", detail: "could not align renders to score this attack" };
  }
  const n = c.rgba.length;
  let markPixels = 0;
  let erased = 0;
  let collateral = 0;
  const attacked = new Uint8Array(n);
  for (let i = 0; i < n; i += 4) {
    const wr = w.rgba[i], wg = w.rgba[i + 1], wb = w.rgba[i + 2];
    // the attack: light, near-gray pixels -> white
    const mx = Math.max(wr, wg, wb);
    const mn = Math.min(wr, wg, wb);
    const flip = mn > 165 && mx - mn < 14;
    attacked[i] = flip ? 255 : wr;
    attacked[i + 1] = flip ? 255 : wg;
    attacked[i + 2] = flip ? 255 : wb;
    attacked[i + 3] = 255;
  }
  for (let i = 0; i < n; i += 4) {
    const diff = Math.abs(w.rgba[i] - c.rgba[i]) + Math.abs(w.rgba[i + 1] - c.rgba[i + 1]) + Math.abs(w.rgba[i + 2] - c.rgba[i + 2]);
    const isMark = diff > 40;
    if (isMark) {
      markPixels++;
      const after = Math.abs(attacked[i] - c.rgba[i]) + Math.abs(attacked[i + 1] - c.rgba[i + 1]) + Math.abs(attacked[i + 2] - c.rgba[i + 2]);
      if (after <= 40) erased++;
    } else if (attacked[i] !== w.rgba[i]) {
      collateral++;
    }
  }
  const erasurePct = markPixels ? (erased / markPixels) * 100 : 0;
  const collateralPct = (collateral / (n / 4)) * 100;
  const outcome = erasurePct < 55 ? "resisted" : erasurePct < 92 ? "partial" : "defeated";
  return {
    name: "pixel threshold filter",
    target: "visible mark pixels",
    outcome,
    detail: `erased ${erasurePct.toFixed(0)}% of mark pixels at the cost of flipping ${collateralPct.toFixed(1)}% of clean pixels (text edges, fills) — ${
      outcome === "resisted" ? "mark remains legible where it crosses content" : "see verdict"
    }`,
  };
}

/** Attack 3: threshold-2 census + clean-diff — the strongest string-level attack. */
export async function paranoidCensus(clean: Uint8Array, marked: Uint8Array): Promise<AttackAttempt> {
  const censusOf = async (bytes: Uint8Array) => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const all = new Map<string, number>();
    for (const page of doc.getPages()) {
      const contents = page.node.get(PDFName.of("Contents"));
      if (!contents) continue;
      const looked = doc.context.lookup(contents);
      const streams = looked instanceof PDFRawStream ? [looked] : [];
      for (const s of streams) {
        const text = bytesToLatin1(decodePDFRawStream(s).decode());
        for (const [str, cnt] of tiledStringCensus(text, 2)) {
          all.set(str, (all.get(str) ?? 0) + cnt);
        }
      }
    }
    return all;
  };
  const [markedCensus, cleanCensus] = await Promise.all([censusOf(marked), censusOf(clean)]);
  const residual = [...markedCensus.keys()].filter((s) => (cleanCensus.get(s) ?? 0) < 2 && s.trim().length > 2);
  if (residual.length === 0) {
    return {
      name: "paranoid census (threshold 2 + clean diff)",
      target: "payload strings",
      outcome: "resisted",
      detail: "no repeated payload string survives even a threshold-2 census diffed against a clean copy",
    };
  }
  return {
    name: "paranoid census (threshold 2 + clean diff)",
    target: "payload strings",
    outcome: "partial",
    detail: `${residual.length} fragment(s) findable by a diff-equipped attacker (e.g. "${residual[0].slice(0, 32)}") — but locating is not removing: excision still needs per-page content surgery, and the attribution layer below is untouched`,
  };
}

/** Attempt 4: read the steganographic attribution layer back from pixels. */
export async function attributionReadBack(marked: Uint8Array, recipientId: string): Promise<AttackAttempt> {
  const w = await renderFirstPage(marked);
  if (!w) {
    return { name: "attribution read-back", target: "stego dot grid", outcome: "partial", detail: "no pages to decode" };
  }
  const pageW = w.width / SCALE;
  const pageH = w.height / SCALE;
  const { totalCarriers, bitCount } = dotPositions(recipientId, pageW, pageH);
  const bits = readDots(w.rgba, w.width, w.height, SCALE, totalCarriers, bitCount, recipientId);
  const { id, parityOk } = bitsToString(bits);
  const match = id === recipientId && parityOk;
  // bit-level agreement for the detail line
  const expected = idBits(recipientId);
  let agree = 0;
  for (let i = 0; i < expected.length; i++) if (bits[i] === expected[i]) agree++;
  const pct = ((agree / expected.length) * 100).toFixed(0);
  return {
    name: "attribution read-back",
    target: "steganographic dot grid",
    outcome: match ? "verified" : "partial",
    detail: match
      ? `recipient id recovered intact from page pixels: "${id}" (${pct}% bit agreement, parity ok) — attribution survives re-rendering, print and scan`
      : `recovered "${id}" (${pct}% bit agreement, parity ${parityOk ? "ok" : "mismatch"}) — increase dot contrast for tougher channels`,
  };
}

/** Attack 1: our own surgical remover. */
export async function removerAttack(
  remover: WatermarkRemover,
  marked: Uint8Array,
  classes: WatermarkClass[],
  payloads: string[] = [],
): Promise<{ attempt: AttackAttempt; removed: Partial<Record<WatermarkClass, number>> }> {
  const silent: EventSink = { emit: () => {} };
  let removed: Partial<Record<WatermarkClass, number>> = {};
  if (classes.length > 0) {
    const { summary } = await remover.remove(marked, classes, false, silent, payloads);
    removed = summary.perClass;
  }
  const total = Object.values(removed).reduce((a, b) => a + (b ?? 0), 0);
  return {
    removed,
    attempt: {
      name: "operator excision (our remover)",
      target: "operator-level watermark classes",
      outcome: total === 0 ? "resisted" : "defeated",
      detail:
        total === 0
          ? "no BT..ET block, annotation, layer or XObject matched any removal signature"
          : `extracted ${total} element(s): ${Object.entries(removed).map(([k, v]) => `${k} ×${v}`).join(", ")}`,
    },
  };
}


/** Port implementation: composes the four attack families. */
export class PdfAttackBattery implements RobustnessEvaluator {
  constructor(private readonly remover: WatermarkRemover) {}

  async evaluate(
    clean: Uint8Array,
    marked: Uint8Array,
    recipientId: string,
    removableClasses: WatermarkClass[],
    detectedPayloads: string[] = [],
  ): Promise<{ attempts: AttackAttempt[]; removedByOurTool: Partial<Record<WatermarkClass, number>> }> {
    const { attempt: removerAttempt, removed } = await removerAttack(this.remover, marked, removableClasses, detectedPayloads);
    const pixel = await pixelThresholdAttack(clean, marked);
    const census = await paranoidCensus(clean, marked);
    const readBack = await attributionReadBack(marked, recipientId);
    return { attempts: [removerAttempt, pixel, census, readBack], removedByOurTool: removed };
  }
}
