/**
 * Forensic steganography helpers — shared by the embedder (write) and the
 * attack battery (read-back verification).
 *
 * The dot grid is a printer-MIC-style channel: a PRNG-shuffled cell order,
 * bit=1 encoded as a pale-yellow micro-dot. Using a DEDICATED seed
 * (`id + ":dots"`) decouples it from the visible tiles' jitter consumption,
 * so a verifier can re-derive the exact grid from the recipient id alone.
 * All coordinates are in PDF user units (points) — render-scale independent.
 */

export function fnv1a(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DOT_CELL_PT = 26;
export const DOT_REPS = 3;

export function idBits(id: string): number[] {
  const bits: number[] = [1, 0, 1, 0, 1, 1, 0, 0]; // sync prefix
  for (const c of id) {
    const code = c.charCodeAt(0) & 0xff;
    for (let b = 7; b >= 0; b--) bits.push((code >> b) & 1);
  }
  let parity = 0;
  for (const c of id) parity ^= c.charCodeAt(0) & 0xff;
  for (let b = 7; b >= 0; b--) bits.push((parity >> b) & 1);
  return bits;
}

export function bitsToString(bits: number[]): { id: string; parityOk: boolean } {
  const SYNC = [1, 0, 1, 0, 1, 1, 0, 0];
  for (let i = 0; i < SYNC.length; i++) if (bits[i] !== SYNC[i]) return { id: "", parityOk: false };
  const payload = bits.slice(SYNC.length); // N data bytes + 1 parity byte
  const byteCount = Math.floor(payload.length / 8) - 1;
  if (byteCount < 0) return { id: "", parityOk: false };
  const chars: number[] = [];
  for (let i = 0; i < byteCount; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | payload[i * 8 + b];
    chars.push(v);
  }
  let pv = 0;
  for (let b = 0; b < 8; b++) pv = (pv << 1) | (payload[byteCount * 8 + b] ?? 0);
  let expected = 0;
  for (const c of chars) expected ^= c;
  return { id: String.fromCharCode(...chars), parityOk: pv === expected };
}

/** The shuffled cell centers (user units) that CARRY a dot for this id. */
export function dotPositions(
  id: string,
  pageW: number,
  pageH: number,
): { dots: Array<[number, number]>; totalCarriers: number; bitCount: number } {
  const bits = idBits(id);
  const rng = mulberry32(fnv1a(`${id}:dots`));
  const cols = Math.floor(pageW / DOT_CELL_PT);
  const rows = Math.floor(pageH / DOT_CELL_PT);
  const cells = cols * rows;
  const order = [...Array(cells).keys()];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const dots: Array<[number, number]> = [];
  const totalCarriers = Math.min(order.length, bits.length * DOT_REPS);
  for (let k = 0; k < totalCarriers; k++) {
    if (!bits[k % bits.length]) continue;
    const idx = order[k];
    dots.push([(idx % cols) * DOT_CELL_PT + DOT_CELL_PT / 2, Math.floor(idx / cols) * DOT_CELL_PT + DOT_CELL_PT / 2]);
  }
  return { dots, totalCarriers, bitCount: bits.length };
}

/**
 * Read the grid back from a page RENDER (RGBA bytes): for each carrier cell
 * in shuffled order, vote dot/no-dot by "pale yellow" evidence near the
 * center, majority across the 3 repetitions. Works for both profiles —
 * vector rects and raster-burned dots converge in pixel space.
 */
export function readDots(
  rgba: Uint8Array,
  imgW: number,
  imgH: number,
  scale: number,
  carrierCount: number,
  bitCount: number,
  id: string,
): number[] {
  const rng = mulberry32(fnv1a(`${id}:dots`));
  const cell = DOT_CELL_PT * scale;
  const cols = Math.floor(imgW / cell);
  const rows = Math.floor(imgH / cell);
  const order = [...Array(cols * rows).keys()];
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const votes: Array<{ one: number; zero: number }> = Array.from({ length: bitCount }, () => ({ one: 0, zero: 0 }));
  const carriers = Math.min(order.length, carrierCount);
  for (let k = 0; k < carriers; k++) {
    const idx = order[k];
    const cx = Math.round((idx % cols) * cell + cell / 2);
    const cy = Math.round(Math.floor(idx / cols) * cell + cell / 2);
    let yellow = 0;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const p = ((cy + dy) * imgW + (cx + dx)) * 4;
        if (p < 0 || p + 2 >= rgba.length) continue;
        const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
        // pale yellow evidence: red≈green, both clearly above blue
        if ((r + g) / 2 - b > 18 && Math.abs(r - g) < 28) yellow++;
      }
    }
    if (yellow >= 2) votes[k % bitCount].one++;
    else votes[k % bitCount].zero++;
  }
  return votes.map((v) => (v.one > v.zero ? 1 : 0));
}
