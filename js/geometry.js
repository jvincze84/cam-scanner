// Pure geometry (no DOM) – unit tested in Node.
// Points are {x, y}. A quad is 4 points ordered TL, TR, BR, BL (clockwise on screen, y down).
import { A4, MAX_STORE_SIDE, MIN_QUAD_SCORE, MIN_QUAD_AREA, BLUR_MAX_ANISOTROPY, BLUR_MIN_ENERGY } from './config.js';

export function normalizeRotation(deg) {
  return (((Math.round(deg / 90) * 90) % 360) + 360) % 360;
}

export function rotatedSize(width, height, rotation) {
  return normalizeRotation(rotation) % 180 === 0 ? { width, height } : { width: height, height: width };
}

// Largest rectangle with the source aspect inside the box, centred.
export function fitRect(srcW, srcH, boxW, boxH) {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

// Size that fits within maxSide on the long side; never enlarges.
export function scaleToFit(width, height, maxSide) {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// PDF page size and image placement (points, origin bottom-left).
export function pdfPageLayout(imgW, imgH, pageSize) {
  if (pageSize === 'fit') {
    const scale = A4.height / Math.max(imgW, imgH);
    const w = imgW * scale;
    const h = imgH * scale;
    return { page: [w, h], image: { x: 0, y: 0, width: w, height: h } };
  }
  const landscape = imgW > imgH;
  const page = landscape ? [A4.height, A4.width] : [A4.width, A4.height];
  const r = fitRect(imgW, imgH, page[0], page[1]);
  return { page, image: { x: r.x, y: r.y, width: r.w, height: r.h } };
}

// ---------------------------------------------------------------- [P2] quads

export const FULL_QUAD = Object.freeze([
  Object.freeze({ x: 0, y: 0 }),
  Object.freeze({ x: 1, y: 0 }),
  Object.freeze({ x: 1, y: 1 }),
  Object.freeze({ x: 0, y: 1 }),
]);

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

export const toPoints = (arrays) => arrays.map(([x, y]) => ({ x, y }));
export const toArrays = (quad) => quad.map((p) => [p.x, p.y]);

// TL, TR, BR, BL for any input order: clockwise around the centroid, starting at min(x + y).
export function orderCorners(points) {
  const cx = points.reduce((s, p) => s + p.x, 0) / points.length;
  const cy = points.reduce((s, p) => s + p.y, 0) / points.length;
  const sorted = points
    .map((p) => ({ x: p.x, y: p.y }))
    .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let start = 0;
  sorted.forEach((p, i) => {
    if (p.x + p.y < sorted[start].x + sorted[start].y) start = i;
  });
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

// Positive for a clockwise (on screen) quad.
export function signedArea(quad) {
  let sum = 0;
  quad.forEach((p, i) => {
    const q = quad[(i + 1) % quad.length];
    sum += p.x * q.y - q.x * p.y;
  });
  return sum / 2;
}

export const quadArea = (quad) => Math.abs(signedArea(quad));

// Strictly convex, in either direction. Self-intersecting quads are not convex.
export function isConvex(quad) {
  if (quad.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const c = cross(quad[i], quad[(i + 1) % 4], quad[(i + 2) % 4]);
    if (!Number.isFinite(c) || c === 0) return false;
    if (sign && Math.sign(c) !== sign) return false;
    sign = Math.sign(c);
  }
  return true;
}

// Degrees at TL, TR, BR, BL.
export function interiorAngles(quad) {
  return quad.map((p, i) => {
    const a = quad[(i + 3) % 4];
    const b = quad[(i + 1) % 4];
    const v1 = { x: a.x - p.x, y: a.y - p.y };
    const v2 = { x: b.x - p.x, y: b.y - p.y };
    const cos = (v1.x * v2.x + v1.y * v2.y) / (Math.hypot(v1.x, v1.y) * Math.hypot(v2.x, v2.y));
    return (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
  });
}

// A quad the warp can use: convex, clockwise (TL..BL, so not mirrored), not degenerate.
// minArea is relative to width * height (normalized quads: the unit square).
export function isValidQuad(quad, { width = 1, height = 1, minArea = 0.02 } = {}) {
  if (!Array.isArray(quad) || quad.length !== 4) return false;
  if (!quad.every((p) => Number.isFinite(p?.x) && Number.isFinite(p?.y))) return false;
  return isConvex(quad) && signedArea(quad) >= minArea * width * height;
}

// 0..1: how much a quad looks like a photographed sheet of paper (SPEC §6.2).
export function scoreQuad(quad, imgW, imgH) {
  if (quad.length !== 4 || !isConvex(quad)) return 0;
  const ordered = orderCorners(quad);
  const area = quadArea(ordered) / (imgW * imgH);
  if (area < MIN_QUAD_AREA || area > 0.97) return 0; // too small, or the image frame itself
  // Keeps rising up to 85 %: of two convincing outlines (the sheet and a table on it) the larger wins.
  const areaScore = 0.5 + 0.5 * Math.min(1, (area - MIN_QUAD_AREA) / (0.85 - MIN_QUAD_AREA));
  // Perspective keeps the angles of a sheet roughly within 60°..120°.
  const anglePenalty = interiorAngles(ordered).reduce((s, a) => s + Math.max(0, Math.abs(a - 90) - 30) / 30, 0);
  const angleScore = Math.max(0, 1 - anglePenalty);
  const [tl, tr, br, bl] = ordered;
  const w = (dist(tl, tr) + dist(bl, br)) / 2;
  const h = (dist(tl, bl) + dist(tr, br)) / 2;
  const ratio = Math.min(w, h) / Math.max(w, h);
  const aspectScore = ratio < 0.2 ? 0 : Math.min(1, ratio / 0.4);
  // Corners stuck to the image border usually mean the paper continues outside the frame.
  const margin = 2;
  const onBorder = ordered.filter((p) => p.x <= margin || p.y <= margin || p.x >= imgW - 1 - margin || p.y >= imgH - 1 - margin).length;
  return Math.max(0, areaScore * angleScore * aspectScore - 0.1 * onBorder);
}

// Brightness difference (0..255, median map) across a side at which it surely separates paper
// from background. Folds, table borders and shadow lines inside a sheet stay well below.
const SIDE_CONTRAST_FULL = 30;
// Saturation (0..255) by which one side's inner strip may exceed the least saturated one.
const SIDE_SAT_TOLERANCE = 25;
// Background inside a side (D35): its inner strip is busier than the smoothest side's by more than
// SIDE_TEX_TOLERANCE (full at + SIDE_TEX_RANGE) AND darker than the brightest side's by more than
// SIDE_LUM_TOLERANCE (full at + SIDE_LUM_RANGE). Text close to the edge is busy but still bright.
const SIDE_TEX_TOLERANCE = 6;
const SIDE_TEX_RANGE = 12;
const SIDE_LUM_TOLERANCE = 40;
const SIDE_LUM_RANGE = 30;
// Inside the sheet (D35): the strip outside a side is smooth (as smooth as the smoothest inner
// strip + SIDE_TEX_TOLERANCE) and brighter than the one inside by more than SIDE_OUT_TOLERANCE
// (full at + SIDE_LUM_RANGE), and the inner strip is darker than the brightest side's by more
// than SIDE_IN_TOLERANCE: the side is the edge of a grey print (a header box) with the paper
// margin beyond it.
const SIDE_OUT_TOLERANCE = 15;
const SIDE_IN_TOLERANCE = 20;

// 0..1 per side from the worker's measurements: edge support (a real edge under the side) times
// a contrast factor (different things on the two sides). Sides on the photo border have no
// contrast measurement (null) and keep their support.
export function sideQuality(support, contrast) {
  // Inside a sheet every side has paper next to it: grey/white. One side much more saturated than
  // the others means a strip of (coloured) desk was included there.
  const sats = (contrast ?? []).filter((c) => Number.isFinite(c?.sat)).map((c) => c.sat);
  const minSat = sats.length ? Math.min(...sats) : 0;
  // The paper margin is smooth and bright; a patterned cloth is busy and greyer. A side whose inner
  // strip is both lies outside the sheet (a table border below it, a stack of sheets beside it).
  const texs = (contrast ?? []).filter((c) => Number.isFinite(c?.tex)).map((c) => c.tex);
  const minTex = texs.length ? Math.min(...texs) : 0;
  const lums = (contrast ?? []).filter((c) => Number.isFinite(c?.lum)).map((c) => c.lum);
  const maxLum = lums.length ? Math.max(...lums) : 0;
  return support.map((s, i) => {
    const c = contrast?.[i];
    if (!c) return s;
    const colour = Math.max(0, (c.sat ?? minSat) - minSat - SIDE_SAT_TOLERANCE);
    const busy = Math.min(1, Math.max(0, (c.tex ?? minTex) - minTex - SIDE_TEX_TOLERANCE) / SIDE_TEX_RANGE);
    const deficit = maxLum - (c.lum ?? maxLum);
    const dark = Math.min(1, Math.max(0, deficit - SIDE_LUM_TOLERANCE) / SIDE_LUM_RANGE);
    const smoothOut = Number.isFinite(c.outTex) && c.outTex <= minTex + SIDE_TEX_TOLERANCE;
    const brighterOut = smoothOut && Number.isFinite(c.out) && Number.isFinite(c.lum) ? Math.min(1, Math.max(0, c.out - c.lum - SIDE_OUT_TOLERANCE) / SIDE_LUM_RANGE) : 0;
    const inner = brighterOut * Math.min(1, Math.max(0, deficit - SIDE_IN_TOLERANCE) / SIDE_LUM_RANGE);
    const desk = Math.max(0.2, 1 - colour / SIDE_SAT_TOLERANCE) * (1 - 0.8 * busy * dark) * (1 - 0.6 * inner);
    const separation = Number.isFinite(c.bright) ? 0.1 + 0.9 * Math.min(1, c.bright / SIDE_CONTRAST_FULL) : 1;
    return s * desk * separation;
  });
}

// 0..1: an outline without real edges under it (texture, a hull around clutter) or with a side
// inside the paper (a fold) loses. The weakest side counts as much as the average.
export function supportFactor(support, contrast = null) {
  if (!Array.isArray(support) || support.length !== 4) return 1;
  const q = sideQuality(support, contrast);
  const mean = q.reduce((s, v) => s + v, 0) / 4;
  return 0.5 * mean + 0.5 * Math.min(...q);
}

// Worker candidates [{points: [[x,y]×4], source, support}] -> scored, ordered, best first.
export function rankQuads(candidates, imgW, imgH) {
  return candidates
    .map(({ points, source, support, contrast }) => {
      const quad = orderCorners(toPoints(points));
      return { quad, source, support, contrast, score: scoreQuad(quad, imgW, imgH) * supportFactor(support, contrast) };
    })
    .sort((a, b) => b.score - a.score);
}

// -> {quad (px, ordered), score, source} or null when nothing is convincing.
export function pickBestQuad(candidates, imgW, imgH, minScore = MIN_QUAD_SCORE) {
  const [best] = rankQuads(candidates, imgW, imgH);
  return best && best.score >= minScore ? best : null;
}

export const normalizeQuad = (quad, width, height) => quad.map((p) => ({ x: p.x / width, y: p.y / height }));
export const denormalizeQuad = (quad, width, height) => quad.map((p) => ({ x: p.x * width, y: p.y * height }));

// Normalized point of the unrotated image <-> normalized point of the view rotated clockwise (SPEC §6.5).
export function toView({ x, y }, rotation) {
  switch (normalizeRotation(rotation)) {
    case 90: return { x: 1 - y, y: x };
    case 180: return { x: 1 - x, y: 1 - y };
    case 270: return { x: y, y: 1 - x };
    default: return { x, y };
  }
}

export function fromView({ x, y }, rotation) {
  switch (normalizeRotation(rotation)) {
    case 90: return { x: y, y: 1 - x };
    case 180: return { x: 1 - x, y: 1 - y };
    case 270: return { x: 1 - y, y: x };
    default: return { x, y };
  }
}

// Whole quads also need re-ordering: after a 90° turn the original BL is the visible TL.
export function quadToView(quad, rotation) {
  const k = normalizeRotation(rotation) / 90;
  return [0, 1, 2, 3].map((i) => toView(quad[(i - k + 4) % 4], rotation));
}

export function quadFromView(quad, rotation) {
  const k = normalizeRotation(rotation) / 90;
  return [0, 1, 2, 3].map((i) => fromView(quad[(i + k) % 4], rotation));
}

export function isFullQuad(quad, tolerance = 0.002) {
  return quad.every((p, i) => Math.abs(p.x - FULL_QUAD[i].x) <= tolerance && Math.abs(p.y - FULL_QUAD[i].y) <= tolerance);
}

const PAPER_RATIOS = [Math.SQRT2, 11 / 8.5]; // A-series, US Letter

// Snaps to a paper aspect when within tolerance; keeps the long side.
export function snapAspect(width, height, tolerance = 0.03) {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const ratio = long / short;
  const target = PAPER_RATIOS.find((r) => Math.abs(ratio - r) / r <= tolerance);
  if (!target) return { width, height };
  const snapped = Math.round(long / target);
  return width >= height ? { width: long, height: snapped } : { width: snapped, height: long };
}

// Output size of the warp for a pixel quad (SPEC §6.3).
export function outputSize(quad, { maxSide = MAX_STORE_SIDE, snap = true } = {}) {
  const [tl, tr, br, bl] = quad;
  let width = Math.max(dist(tl, tr), dist(bl, br));
  let height = Math.max(dist(tl, bl), dist(tr, br));
  const scale = Math.min(1, maxSide / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));
  return snap ? snapAspect(width, height) : { width, height };
}

// Per-corner exponential moving average (live overlay smoothing).
export function emaQuad(prev, next, alpha = 0.5) {
  if (!prev) return next.map((p) => ({ x: p.x, y: p.y }));
  return next.map((p, i) => ({ x: prev[i].x + alpha * (p.x - prev[i].x), y: prev[i].y + alpha * (p.y - prev[i].y) }));
}

// Motion blur (SPEC §6.6): shaking smears a photo along one axis, so the gradient energy of one
// direction nearly vanishes. sharpness = {energy, anisotropy} from the worker.
export const isBlurry = (sharpness) =>
  Boolean(sharpness) && sharpness.energy >= BLUR_MIN_ENERGY && sharpness.anisotropy < BLUR_MAX_ANISOTROPY;
