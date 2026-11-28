import type { Box, Corridors, Hand, Hazard } from '../core/types';
import { OBSTACLE_CLASSES, TRAFFIC_CLASSES, type ResolvedTarget } from './labels';

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function toLuma(rgba: Uint8ClampedArray, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  return out;
}

/** Mean absolute gradient (|dx| + |dy|) over a pixel rectangle. */
function edgeDensity(l: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number): number {
  let sum = 0;
  let n = 0;
  for (let y = Math.max(1, y0); y < y1; y++) {
    const row = y * w;
    for (let x = Math.max(1, x0); x < x1; x++) {
      const i = row + x;
      sum += Math.abs(l[i] - l[i - 1]) + Math.abs(l[i] - l[i - w]);
      n++;
    }
  }
  return n ? sum / n : 0;
}

function stats(l: Uint8Array, w: number, x0: number, y0: number, x1: number, y1: number) {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const v = l[y * w + x];
      sum += v;
      sq += v * v;
      n++;
    }
  }
  const mean = n ? sum / n : 0;
  return { mean, std: n ? Math.sqrt(Math.max(0, sq / n - mean * mean)) : 0 };
}

const CORRIDORS = [
  ['left', 0, 1 / 3],
  ['center', 1 / 3, 2 / 3],
  ['right', 2 / 3, 1],
] as const;

/** How close a detected object is, from its apparent size and how low it sits in the frame. */
export function boxCloseness(b: Box): number {
  const bottom = b.y + b.h / 2;
  if (bottom < 0.45) return 0;
  return clamp01(b.h * 0.85 + Math.max(0, bottom - 0.6) * 0.6);
}

/**
 * Monocular heuristics (web apps cannot read the iPhone LiDAR):
 *  - detected objects in each third of the frame -> closeness
 *  - edge clutter in the lower frame -> generic obstacle
 *  - dark band at the bottom centre under a bright scene -> drop-off / stairs
 *  - featureless view filling the frame -> wall right in front
 *  - vehicles in the centre -> traffic
 */
export function analyzeCorridors(l: Uint8Array, w: number, h: number, boxes: Box[]): Corridors {
  const all = stats(l, w, 0, 0, w, h);
  if (all.mean < 18) return { left: 0, center: 0, right: 0, obscured: true };

  const result: Corridors = { left: 0, center: 0, right: 0, hazard: null };
  const nearestScore = { left: 0, center: 0, right: 0 };
  const nearestLabel: Record<string, string | undefined> = {};
  let traffic: string | null = null;

  for (const b of boxes) {
    if (!OBSTACLE_CLASSES.has(b.label)) continue;
    const c = boxCloseness(b);
    if (c <= 0) continue;
    const bx0 = b.x - b.w / 2;
    const bx1 = b.x + b.w / 2;
    for (const [key, a, z] of CORRIDORS) {
      const overlap = Math.min(bx1, z) - Math.max(bx0, a);
      if (overlap <= 0.04) continue;
      if (c > result[key]) result[key] = c;
      if (c > nearestScore[key]) {
        nearestScore[key] = c;
        nearestLabel[key] = b.label;
      }
    }
    if (TRAFFIC_CLASSES.has(b.label) && b.x > 0.25 && b.x < 0.75 && c >= 0.3) traffic = b.label;
  }

  const y0 = Math.floor(h * 0.4);
  for (const [key, a, z] of CORRIDORS) {
    const e = edgeDensity(l, w, Math.floor(a * w), y0, Math.floor(z * w), h);
    result[key] = Math.max(result[key], clamp01((e - 14) / 30) * 0.8);
  }

  result.nearest = nearestLabel.center ?? nearestLabel.left ?? nearestLabel.right;

  let hazard: Hazard | null = null;
  if (traffic) {
    hazard = 'traffic';
    result.nearest = traffic;
  } else {
    const upper = stats(l, w, 0, 0, w, Math.floor(h * 0.5));
    let dark = 0;
    let n = 0;
    const threshold = Math.min(50, upper.mean * 0.4);
    for (let y = Math.floor(h * 0.75); y < h; y++) {
      for (let x = Math.floor(w * 0.3); x < Math.floor(w * 0.7); x++) {
        if (l[y * w + x] < threshold) dark++;
        n++;
      }
    }
    if (upper.mean > 65 && dark / n > 0.58) hazard = 'drop-off';
    else if (all.std < 14 && edgeDensity(l, w, 0, 0, w, h) < 4) hazard = 'wall';
  }

  if (hazard) {
    result.hazard = hazard;
    result.center = 1;
  }
  return result;
}

const GRID_X = 12;
const GRID_Y = 9;

const overlaps = (b: Box, cx: number, cy: number, pad = 0) =>
  Math.abs(cx - b.x) <= b.w / 2 + pad && Math.abs(cy - b.y) <= b.h / 2 + pad;

/**
 * Best-guess location for objects the detector doesn't know (keys, wallet, …):
 * the most visually distinct patch of the frame, ignoring the hand and known objects.
 */
export function findSalientObject(
  l: Uint8Array,
  w: number,
  h: number,
  label: string,
  exclude: Box[] = [],
  hand: Hand | null = null
): Box | null {
  const cw = w / GRID_X;
  const ch = h / GRID_Y;
  const energy = new Float32Array(GRID_X * GRID_Y);
  for (let gy = 0; gy < GRID_Y; gy++) {
    for (let gx = 0; gx < GRID_X; gx++) {
      const cx = (gx + 0.5) / GRID_X;
      const cy = (gy + 0.5) / GRID_Y;
      if (exclude.some((b) => overlaps(b, cx, cy))) continue;
      if (hand && Math.hypot(cx - hand.x, cy - hand.y) < Math.max(0.14, hand.span * 0.8)) continue;
      energy[gy * GRID_X + gx] = edgeDensity(
        l, w,
        Math.floor(gx * cw), Math.floor(gy * ch),
        Math.floor((gx + 1) * cw), Math.floor((gy + 1) * ch)
      );
    }
  }

  const sorted = Array.from(energy).filter((v) => v > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const median = sorted[Math.floor(sorted.length / 2)];
  let best = 0;
  for (let i = 1; i < energy.length; i++) if (energy[i] > energy[best]) best = i;
  const peak = energy[best];
  if (peak < 10 || peak < median * 1.8) return null;

  const bx = best % GRID_X;
  const by = Math.floor(best / GRID_X);
  let sx = 0;
  let sy = 0;
  let sw = 0;
  let cells = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const x = bx + dx;
      const y = by + dy;
      if (x < 0 || y < 0 || x >= GRID_X || y >= GRID_Y) continue;
      const e = energy[y * GRID_X + x];
      if (e < median * 1.3) continue;
      sx += (x + 0.5) * e;
      sy += (y + 0.5) * e;
      sw += e;
      cells++;
    }
  }
  const span = Math.sqrt(cells);
  return {
    x: sx / sw / GRID_X,
    y: sy / sw / GRID_Y,
    w: span / GRID_X,
    h: span / GRID_Y,
    label,
    score: clamp01(peak / 60),
    tentative: true,
  };
}

/**
 * Picks the object to guide toward. Known classes only ever match their own class
 * (or a visually related one, flagged tentative) — never an unrelated object.
 */
export function selectTarget(
  query: ResolvedTarget,
  boxes: Box[],
  salient: () => Box | null
): Box | null {
  if (query.coco) {
    const pick = (cands: Box[]) => cands.sort((a, b) => b.score - a.score)[0];
    const exact = pick(boxes.filter((b) => b.label === query.coco));
    if (exact) return { ...exact, label: query.label };
    const related = pick(boxes.filter((b) => query.related.includes(b.label as never)));
    if (related) return { ...related, label: query.label, tentative: true };
    return null;
  }
  return salient();
}
