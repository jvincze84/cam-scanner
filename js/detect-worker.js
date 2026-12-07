// Paper detection, perspective warp and filters with OpenCV.js (classic worker: importScripts).
// Protocol: docs/SPEC.md §8. Every cv.Mat is deleted in finally blocks (WASM memory).
/* global cv */
'use strict';

const started = Date.now();
let ready = null;

function errorText(error) {
  // OpenCV throws plain numbers (pointers to a C++ exception).
  if (typeof error === 'number' && self.cv?.exceptionFromPtr) {
    try {
      return `cv: ${cv.exceptionFromPtr(error).msg}`;
    } catch {
      // fall through
    }
  }
  return String(error?.message ?? error);
}

// 4.10.0 uses the old Emscripten Module.then(), which passes the (still thenable) module to
// its callback: `await cv` would never settle. Newer builds expose a real Promise.
function cvReady() {
  return new Promise((resolve) => {
    if (self.cv?.Mat) return resolve();
    if (typeof self.cv?.then === 'function') {
      self.cv.then((mod) => {
        if (mod?.Mat) self.cv = mod;
        resolve();
      });
    } else self.cv.onRuntimeInitialized = () => resolve();
  });
}

try {
  importScripts('../vendor/opencv.js');
  if (!self.cv) throw new Error('opencv.js did not define cv');
  ready = cvReady().then(() => {
    postMessage({ type: 'ready', loadMs: Date.now() - started, version: cv.getBuildInformation ? '4.x' : '' });
  });
} catch (error) {
  // A redirect to a login page (expired session), a network error, out of memory…
  postMessage({ type: 'loadError', message: errorText(error) });
}

// Keeps track of Mats so one finally block can free them all.
function scope(fn) {
  const mats = [];
  const track = (m) => (mats.push(m), m);
  try {
    return fn(track);
  } finally {
    for (const m of mats) {
      try {
        m.delete();
      } catch {
        // already deleted
      }
    }
  }
}

// Detection (SPEC §6.2). Candidates come from several maps (text removed by closing, median for
// patterned backgrounds, saturation for coloured desks, texture): contours simplified to 4 corners
// via the convex hull, plus intersections of long straight (Hough) lines. Each plausible candidate
// gets per-side measurements: edge support (a consistent edge under the side) and the contrast /
// inner saturation across it. Scoring and selection happen on the main thread (geometry.js).
// Tuned on real photos with tests/run.sh repro (tests/repro/truth.json).
const MAX_CONTOURS = 6; // per map, largest first
const MIN_CONTOUR_AREA = 0.1; // contour area / image area (the scoring minimum is MIN_QUAD_AREA)
const MAX_CONTOUR_AREA = 0.985; // the frame itself
const APPROX_EPS = [0.01, 0.02, 0.035, 0.05, 0.08];
const SUPPORT_SAMPLES = 48; // per side
const SUPPORT_GRADIENT = 32; // Sobel response (along the side normal) that counts as an edge
const SUPPORT_SAMPLES_COARSE = 12;
const MAX_CANDIDATES = 40; // fully measured and sent to the main thread
const MIN_AREA = 0.15; // = MIN_QUAD_AREA in config.js (classic worker: no imports)
const MIN_ANGLE = 45; // interior angles; geometry.js scores 60..120 as fully plausible

// Convex, large enough, no extreme angles. Cheap filter before the edge measurements.
function plausible(points, imageArea) {
  let sign = 0;
  let twice = 0;
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = points[i];
    const [bx, by] = points[(i + 1) % 4];
    const [cx, cy] = points[(i + 2) % 4];
    const cross = (bx - ax) * (cy - by) - (by - ay) * (cx - bx);
    if (cross === 0 || (sign && Math.sign(cross) !== sign)) return false;
    sign = Math.sign(cross);
    const v1x = ax - bx;
    const v1y = ay - by;
    const v2x = cx - bx;
    const v2y = cy - by;
    const cos = (v1x * v2x + v1y * v2y) / (Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y) || 1);
    const angle = (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI;
    if (angle < MIN_ANGLE || angle > 180 - MIN_ANGLE) return false;
    twice += ax * by - bx * ay;
  }
  return Math.abs(twice) / 2 >= MIN_AREA * imageArea;
}

// Contour -> 4 corners, or null. The convex hull ignores dents (shadows, a finger, folded corners).
function quadFromContour(c, track) {
  const hull = track(new cv.Mat());
  cv.convexHull(c, hull, false, true);
  const perimeter = cv.arcLength(hull, true);
  for (const eps of APPROX_EPS) {
    const approx = track(new cv.Mat());
    cv.approxPolyDP(hull, approx, eps * perimeter, true);
    if (approx.rows === 4) {
      const d = approx.data32S;
      return [[d[0], d[1]], [d[2], d[3]], [d[4], d[5]], [d[6], d[7]]];
    }
    if (approx.rows < 4) return null;
  }
  return null;
}

function contourCandidates(binary, source, mode, imageArea, out, track) {
  const contours = track(new cv.MatVector());
  const hierarchy = track(new cv.Mat());
  cv.findContours(binary, contours, hierarchy, mode, cv.CHAIN_APPROX_SIMPLE);
  const list = [];
  for (let i = 0; i < contours.size(); i++) {
    const c = track(contours.get(i));
    const area = cv.contourArea(c);
    if (area >= MIN_CONTOUR_AREA * imageArea && area <= MAX_CONTOUR_AREA * imageArea) list.push({ c, area });
  }
  list.sort((a, b) => b.area - a.area);
  for (const { c } of list.slice(0, MAX_CONTOURS)) {
    const points = quadFromContour(c, track);
    if (points) out.push({ points, source });
  }
}

// The paper may continue outside the photo: a white frame closes such outlines.
function frame(edges) {
  cv.rectangle(edges, new cv.Point(0, 0), new cv.Point(edges.cols - 1, edges.rows - 1), new cv.Scalar(255), 1);
}

// 0..1 per side: share of sample points with a strong gradient across the side (searched a few
// pixels to both sides). A side lying on the photo border counts as half supported.
function sideSupport(points, grads, width, height, samples = SUPPORT_SAMPLES) {
  const reach = Math.max(2, Math.round(Math.max(width, height) / 120));
  const margin = 3;
  return points.map((a, i) => {
    const b = points[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const nx = -(b[1] - a[1]) / len;
    const ny = (b[0] - a[0]) / len;
    const onBorder =
      (a[0] <= margin && b[0] <= margin) || (a[1] <= margin && b[1] <= margin) ||
      (a[0] >= width - 1 - margin && b[0] >= width - 1 - margin) || (a[1] >= height - 1 - margin && b[1] >= height - 1 - margin);
    if (onBorder) return 0.5;
    // A real sheet edge has the same polarity all along (one side brighter / greyer); texture and
    // clutter flip randomly. Hits are counted per sign, the better sign wins.
    let pos = 0;
    let neg = 0;
    let total = 0;
    for (let s = 1; s < samples; s++) {
      const t = 0.05 + (0.9 * s) / samples; // corners are often rounded or out of focus
      const px = a[0] + (b[0] - a[0]) * t;
      const py = a[1] + (b[1] - a[1]) * t;
      if (px < 1 || py < 1 || px > width - 2 || py > height - 2) continue;
      total++;
      let bestPos = 0;
      let bestNeg = 0;
      for (let k = -reach; k <= reach; k++) {
        const x = Math.round(px + nx * k);
        const y = Math.round(py + ny * k);
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const idx = y * width + x;
        for (const { gx, gy, sign } of grads) {
          const v = sign * (gx[idx] * nx + gy[idx] * ny);
          if (v > bestPos) bestPos = v;
          if (-v > bestNeg) bestNeg = -v;
        }
      }
      if (bestPos >= SUPPORT_GRADIENT) pos++;
      if (bestNeg >= SUPPORT_GRADIENT) neg++;
    }
    return total ? Math.max(pos, neg) / total : 0;
  });
}

// Straight-line candidates: long Hough segments, grouped into near-horizontal and near-vertical,
// every pair × pair intersected. Finds the sheet when its outline touches clutter or a patterned
// background and never closes into one contour.
const LINES_PER_GROUP = 8;
const LINE_MAX_TILT = 30; // degrees from the photo axes (perspective of a sheet seen from above)
function lineCandidates(edges, width, height, out, track, keep) {
  const short = Math.min(width, height);
  const segs = track(new cv.Mat());
  cv.HoughLinesP(edges, segs, 1, Math.PI / 180, Math.round(short * 0.15), short * 0.2, Math.max(width, height) * 0.02);
  const d = segs.data32S;
  const groups = { h: [], v: [] };
  const diag = Math.hypot(width, height);
  for (let i = 0; i < segs.rows; i++) {
    const [x1, y1, x2, y2] = [d[i * 4], d[i * 4 + 1], d[i * 4 + 2], d[i * 4 + 3]];
    const len = Math.hypot(x2 - x1, y2 - y1);
    let angle = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
    if (angle < 0) angle += 180;
    const horizontal = angle < 45 || angle > 135;
    const tilt = horizontal ? Math.min(angle, 180 - angle) : Math.abs(angle - 90);
    if (tilt > LINE_MAX_TILT) continue;
    const line = { x1, y1, x2, y2, len, angle, mx: (x1 + x2) / 2, my: (y1 + y2) / 2 };
    const group = groups[horizontal ? 'h' : 'v'];
    // Same line as a longer one already kept (thick dilated edges give parallel duplicates)?
    const same = group.find((o) => {
      const da = Math.min(Math.abs(o.angle - angle), 180 - Math.abs(o.angle - angle));
      return da < 4 && distanceToLine(o, line.mx, line.my) < diag * 0.012;
    });
    if (!same) group.push(line);
    else if (len > same.len) Object.assign(same, line);
  }
  const pick = (g) => g.sort((a, b) => b.len - a.len).slice(0, LINES_PER_GROUP);
  const hs = pick(groups.h);
  const vs = pick(groups.v);
  if (keep) {
    const vis = track(cv.Mat.zeros(height, width, cv.CV_8U));
    for (const l of [...groups.h, ...groups.v]) cv.line(vis, new cv.Point(l.x1, l.y1), new cv.Point(l.x2, l.y2), new cv.Scalar(90), 1);
    for (const l of [...hs, ...vs]) cv.line(vis, new cv.Point(l.x1, l.y1), new cv.Point(l.x2, l.y2), new cv.Scalar(255), 3);
    keep('lines (kept: thick)', vis);
  }
  const slack = 0.02 * Math.max(width, height);
  const clamp = (p) => [Math.min(width - 1, Math.max(0, p[0])), Math.min(height - 1, Math.max(0, p[1]))];
  for (let a = 0; a < hs.length; a++) {
    for (let b = a + 1; b < hs.length; b++) {
      const [top, bottom] = hs[a].my < hs[b].my ? [hs[a], hs[b]] : [hs[b], hs[a]];
      for (let c = 0; c < vs.length; c++) {
        for (let e = c + 1; e < vs.length; e++) {
          const [left, right] = vs[c].mx < vs[e].mx ? [vs[c], vs[e]] : [vs[e], vs[c]];
          const pts = [intersect(top, left), intersect(top, right), intersect(bottom, right), intersect(bottom, left)];
          if (pts.some((p) => !p || p[0] < -slack || p[1] < -slack || p[0] > width - 1 + slack || p[1] > height - 1 + slack)) continue;
          out.push({ points: pts.map(clamp), source: 'lines' });
        }
      }
    }
  }
}

function distanceToLine(l, x, y) {
  const dx = l.x2 - l.x1;
  const dy = l.y2 - l.y1;
  return Math.abs(dy * x - dx * y + l.x2 * l.y1 - l.y2 * l.x1) / (Math.hypot(dx, dy) || 1);
}

function intersect(l1, l2) {
  const d = (l1.x1 - l1.x2) * (l2.y1 - l2.y2) - (l1.y1 - l1.y2) * (l2.x1 - l2.x2);
  if (Math.abs(d) < 1e-9) return null;
  const a = l1.x1 * l1.y2 - l1.y1 * l1.x2;
  const b = l2.x1 * l2.y2 - l2.y1 * l2.x2;
  return [(a * (l2.x1 - l2.x2) - (l1.x1 - l1.x2) * b) / d, (a * (l2.y1 - l2.y2) - (l1.y1 - l1.y2) * b) / d];
}

// Per side: how different the strips just inside and just outside are (brightness of the median
// map, busyness of the texture map). A sheet edge separates paper from background; a fold, a table
// border or a shadow line has paper on both sides. Also the saturation just inside (a coloured
// strip inside one side only = a piece of desk included). Returns [{bright, busy, sat}];
// bright/busy are null for a side at the photo border.
function sideContrast(points, median, texture, sat, width, height) {
  const off = Math.max(3, Math.round(Math.hypot(width, height) * 0.02));
  const cx = points.reduce((s, p) => s + p[0], 0) / 4;
  const cy = points.reduce((s, p) => s + p[1], 0) / 4;
  const md = median.data;
  const tx = texture.data;
  const sd = sat.data;
  const at = (arr, x, y) => arr[Math.min(height - 1, Math.max(0, Math.round(y))) * width + Math.min(width - 1, Math.max(0, Math.round(x)))];
  const mid = (v) => v.sort((a, b) => a - b)[v.length >> 1] ?? 0;
  return points.map((a, i) => {
    const b = points[(i + 1) % 4];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    let nx = -(b[1] - a[1]) / len;
    let ny = (b[0] - a[0]) / len;
    // Normal pointing inwards (towards the centroid).
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    if ((cx - mx) * nx + (cy - my) * ny < 0) (nx = -nx), (ny = -ny);
    const inB = [];
    const outB = [];
    const inT = [];
    const outT = [];
    const inS = [];
    for (let s = 1; s < 24; s++) {
      const t = 0.1 + (0.8 * s) / 24;
      const px = a[0] + (b[0] - a[0]) * t;
      const py = a[1] + (b[1] - a[1]) * t;
      const ix = px + nx * off;
      const iy = py + ny * off;
      inS.push(at(sd, ix, iy));
      const ox = px - nx * off;
      const oy = py - ny * off;
      if (ox < 0 || oy < 0 || ox > width - 1 || oy > height - 1) continue; // outside the photo
      inB.push(at(md, ix, iy));
      outB.push(at(md, ox, oy));
      inT.push(at(tx, ix, iy));
      outT.push(at(tx, ox, oy));
    }
    // A side at (or beyond) the photo border: nothing outside to compare with.
    if (inB.length < 6) return { bright: null, busy: null, sat: mid(inS) };
    return { bright: Math.abs(mid(inB) - mid(outB)), busy: Math.abs(mid(inT) - mid(outT)), sat: mid(inS) };
  });
}

// Motion blur check on the middle of the photo (usually paper): gradient energy along x and y.
// Text has edges in every direction; shaking smears them along one axis (SPEC §6.6).
// -> {energy, anisotropy (min/max of the two energies, 1 = even)}
function sharpness(gray, track) {
  const w = gray.cols;
  const h = gray.rows;
  const roi = track(gray.roi(new cv.Rect(Math.round(w * 0.2), Math.round(h * 0.2), Math.round(w * 0.6), Math.round(h * 0.6))));
  const gx = track(new cv.Mat());
  const gy = track(new cv.Mat());
  cv.Sobel(roi, gx, cv.CV_32F, 1, 0, 3);
  cv.Sobel(roi, gy, cv.CV_32F, 0, 1, 3);
  let ex = 0;
  let ey = 0;
  const dx = gx.data32F;
  const dy = gy.data32F;
  for (let i = 0; i < dx.length; i++) {
    ex += dx[i] * dx[i];
    ey += dy[i] * dy[i];
  }
  ex /= dx.length;
  ey /= dy.length;
  return { energy: Math.round(Math.sqrt((ex + ey) / 2)), anisotropy: Number((Math.min(ex, ey) / (Math.max(ex, ey) || 1)).toFixed(3)) };
}

// ImageData -> {candidates: [{points: [[x,y]×4], source, support: [0..1 ×4]}]}.
// debug: also returns the intermediate grey maps (tests/run.sh repro --maps).
function detect(image, debug = false) {
  return scope((track) => {
    const raw = [];
    const maps = [];
    const keep = (name, m) => debug && maps.push({ name, width: m.cols, height: m.rows, data: new Uint8Array(m.data) });
    const { width, height } = image;
    const area = width * height;
    const src = track(cv.matFromImageData(image));
    const rgb = track(new cv.Mat());
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    const gray = track(new cv.Mat());
    cv.cvtColor(rgb, gray, cv.COLOR_RGB2GRAY);
    const hsv = track(new cv.Mat());
    cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
    const planes = track(new cv.MatVector());
    cv.split(hsv, planes);
    const sat = track(planes.get(1));

    // Text, table lines and thin texture disappear: dark details on bright paper are closed,
    // the paper becomes one flat bright area. Kernel ~1/60 of the long side.
    const k = Math.max(3, Math.round(Math.max(width, height) / 60)) | 1;
    const kernel = track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
    const k3 = track(cv.Mat.ones(3, 3, cv.CV_8U));
    const clean = track(new cv.Mat());
    cv.morphologyEx(gray, clean, cv.MORPH_CLOSE, kernel);
    cv.GaussianBlur(clean, clean, new cv.Size(5, 5), 0);
    // Saturation: paper is grey/white, desks are often coloured (wood). Opened = small coloured
    // details (stamps, logos) removed the same way.
    const satClean = track(new cv.Mat());
    cv.morphologyEx(sat, satClean, cv.MORPH_OPEN, kernel);
    cv.GaussianBlur(satClean, satClean, new cv.Size(5, 5), 0);

    // Median: patterned backgrounds (lace, tiles) turn into a flat grey, paper edges stay sharp.
    const median = track(new cv.Mat());
    cv.medianBlur(gray, median, k);
    keep('median', median);

    const lineEdges = track(cv.Mat.zeros(height, width, cv.CV_8U));
    for (const [img, source, thresholds] of [
      [clean, 'canny', [[40, 120], [12, 36]]],
      [median, 'canny', [[20, 60]]],
      [satClean, 'sat', [[30, 90], [10, 30]]],
    ]) {
      for (const [low, high] of thresholds) {
        const edges = track(new cv.Mat());
        cv.Canny(img, edges, low, high);
        if (low >= 20) cv.bitwise_or(lineEdges, edges, lineEdges); // the noisy low passes would slow Hough down
        cv.dilate(edges, edges, k3);
        frame(edges);
        keep(`${source} ${low}/${high}`, edges);
        contourCandidates(edges, source, cv.RETR_LIST, area, raw, track);
      }
    }

    keep('line edges', lineEdges);
    // Slightly thickened: a wrinkled sheet's edge wanders a pixel or two, which splits the votes.
    cv.dilate(lineEdges, lineEdges, k3);
    lineCandidates(lineEdges, width, height, raw, track, debug ? keep : null);

    // Texture: patterned backgrounds are busy, the paper margin is smooth. The smooth region's
    // outline is the sheet (text makes holes in it, which RETR_EXTERNAL ignores).
    const texture = track(new cv.Mat());
    cv.absdiff(gray, median, texture);
    cv.blur(texture, texture, new cv.Size(k, k));
    keep('texture', texture);
    const smooth = track(new cv.Mat());
    cv.threshold(texture, smooth, 0, 255, cv.THRESH_BINARY_INV + cv.THRESH_OTSU);
    cv.morphologyEx(smooth, smooth, cv.MORPH_OPEN, kernel);
    keep('smooth', smooth);
    contourCandidates(smooth, 'texture', cv.RETR_EXTERNAL, area, raw, track);

    // Brightness / saturation regions, both polarities (white paper on a dark desk, or the inverse;
    // grey paper on a coloured desk, or a tinted form on a grey cloth).
    keep('clean', clean);
    keep('saturation', satClean);
    for (const [img, source] of [[clean, 'otsu'], [median, 'otsu'], [satClean, 'sat']]) {
      for (const type of [cv.THRESH_BINARY, cv.THRESH_BINARY_INV]) {
        const bin = track(new cv.Mat());
        cv.threshold(img, bin, 0, 255, type + cv.THRESH_OTSU);
        // Opening cuts thin bridges between the sheet and similar-looking background patches.
        cv.morphologyEx(bin, bin, cv.MORPH_OPEN, kernel);
        keep(`${source} otsu`, bin);
        contourCandidates(bin, source, cv.RETR_EXTERNAL, area, raw, track);
      }
    }

    // Gradients for the edge support (saturation counts inverted: paper is the unsaturated side).
    const grads = [[clean, 1], [median, 1], [satClean, -1]].map(([img, sign]) => {
      const gx = track(new cv.Mat());
      const gy = track(new cv.Mat());
      cv.Sobel(img, gx, cv.CV_16S, 1, 0, 3);
      cv.Sobel(img, gy, cv.CV_16S, 0, 1, 3);
      return { gx: gx.data16S, gy: gy.data16S, sign };
    });

    // Plausible shapes only (the main thread scores them properly), near-duplicates (the same
    // outline found by several maps) once.
    const unique = [];
    const tol = Math.max(width, height) * 0.01;
    for (const c of raw) {
      if (!plausible(c.points, area)) continue;
      const dup = unique.some((o) => c.points.every((p) => o.points.some((q) => Math.abs(p[0] - q[0]) <= tol && Math.abs(p[1] - q[1]) <= tol)));
      if (!dup) unique.push(c);
    }
    // Two passes: a coarse support for all, the full measurement for the most promising ones.
    for (const c of unique) {
      const coarse = sideSupport(c.points, grads, width, height, SUPPORT_SAMPLES_COARSE);
      c.coarse = coarse.reduce((a, b) => a + b, 0) / 4 + Math.min(...coarse);
    }
    unique.sort((a, b) => b.coarse - a.coarse);
    const candidates = unique.slice(0, MAX_CANDIDATES).map(({ points, source }) => ({
      points,
      source,
      support: sideSupport(points, grads, width, height),
      contrast: sideContrast(points, median, texture, satClean, width, height),
    }));
    const sharp = sharpness(gray, track);
    return debug ? { candidates, sharpness: sharp, maps } : { candidates, sharpness: sharp };
  });
}

// Full-resolution ImageData + pixel corners (TL, TR, BR, BL) -> straightened ImageData.
function warp(image, corners, outW, outH) {
  return scope((track) => {
    const src = track(cv.matFromImageData(image));
    const from = track(cv.matFromArray(4, 1, cv.CV_32FC2, corners.flat()));
    const to = track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, outW, 0, outW, outH, 0, outH]));
    const m = track(cv.getPerspectiveTransform(from, to));
    const dst = track(new cv.Mat());
    cv.warpPerspective(src, dst, m, new cv.Size(outW, outH), cv.INTER_LINEAR, cv.BORDER_REPLICATE, new cv.Scalar());
    // Copy out of the WASM heap before the Mat is freed.
    return new ImageData(new Uint8ClampedArray(dst.data), outW, outH);
  });
}

// ---- Filters (SPEC §6.6) ----------------------------------------------------------------------
// Illumination: the paper brightness is estimated per pixel and divided out, which removes
// shadows (the phone's, a hand's), uneven light and the colour cast of the lamp, while text,
// lines, stamps and coloured print keep their contrast.
//  - The estimate works on V = max(R, G, B): coloured print is bright in its own channel, so a
//    blue logo is not mistaken for shadow.
//  - Morphological closing with a disc of FILTER_BG_KERNEL of the long side (on a 400 px copy)
//    removes everything dark that is smaller than the disc (text, rules, signatures) but keeps
//    the position of a shadow's edge; a blur hides the disc's steps.
//  - The paper colour (white balance) is the mean colour of the paper pixels, adjusted locally
//    within ±FILTER_TINT (shadows are bluish under daylight).
const FILTER_SMALL = 200; // px: the background is smooth; a larger copy makes the closing slow
const FILTER_BG_KERNEL = 0.07;
const FILTER_TINT = 0.25;
const FILTER_PAPER_GAIN = 1.08; // paper slightly above 255: its texture and noise turn white
const FILTER_BLACK_PERCENTILE = 0.01;
const FILTER_MAX_BLACK = 110;
const FILTER_BW_C = 22; // ink must be this much darker than the local mean
const FILTER_BW_BLACK = 60; // always black below this

function paperBackground(rgb, track) {
  const { rows, cols } = rgb;
  const f = Math.min(1, FILTER_SMALL / Math.max(rows, cols));
  const size = new cv.Size(Math.max(1, Math.round(cols * f)), Math.max(1, Math.round(rows * f)));
  const small = track(new cv.Mat());
  cv.resize(rgb, small, size, 0, 0, cv.INTER_AREA);
  const ch = track(new cv.MatVector());
  cv.split(small, ch);
  const rgbSmall = [0, 1, 2].map((i) => track(ch.get(i)));
  const v = track(new cv.Mat());
  cv.max(rgbSmall[0], rgbSmall[1], v);
  cv.max(v, rgbSmall[2], v);
  const k = Math.max(3, Math.round(Math.max(size.width, size.height) * FILTER_BG_KERNEL)) | 1;
  const disc = track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(k, k)));
  const close = (m) => {
    const out = track(new cv.Mat());
    cv.morphologyEx(m, out, cv.MORPH_CLOSE, disc);
    // Only a light blur: a strong one lowers a narrow sunlit band between two shadows, the
    // channels then clip at different points and the band turns yellow.
    const soft = Math.max(3, Math.round(k / 3)) | 1;
    cv.GaussianBlur(out, out, new cv.Size(soft, soft), 0);
    return out;
  };
  const bgV = close(v);
  const bgC = rgbSmall.map(close);
  // Global paper colour from the pixels close to the estimate.
  // (Mat.data creates a new view on every access: read it once.)
  const bgVd = bgV.data;
  const vd = v.data;
  const cd = rgbSmall.map((m) => m.data);
  const sums = [0, 0, 0];
  let vsum = 0;
  for (let i = 0; i < bgVd.length; i++) {
    const level = bgVd[i];
    if (level < 30 || vd[i] < level * 0.92) continue;
    for (let c = 0; c < 3; c++) sums[c] += cd[c][i];
    vsum += vd[i];
  }
  const balance = vsum ? sums.map((x) => Math.max(0.2, x / vsum)) : [1, 1, 1];
  // Local paper colour: the closing per channel follows a tinted shadow (skylight in the shadow,
  // lamp light outside), limited to ±FILTER_TINT around the global colour, so a large coloured
  // area (a logo band) is not mistaken for paper.
  const full = [];
  for (let c = 0; c < 3; c++) {
    const local = bgC[c].data;
    const out = track(new cv.Mat(size.height, size.width, cv.CV_8U));
    const od = out.data;
    const lo = balance[c] * (1 - FILTER_TINT);
    const hi = balance[c] * (1 + FILTER_TINT);
    for (let i = 0; i < local.length; i++) {
      const level = Math.max(16, bgVd[i]);
      const ratio = Math.min(hi, Math.max(lo, local[i] / level));
      od[i] = Math.min(255, Math.max(16, level * ratio));
    }
    const up = track(new cv.Mat());
    cv.resize(out, up, new cv.Size(cols, rows), 0, 0, cv.INTER_LINEAR);
    full.push(up);
  }
  return full;
}

// Darkest 1 % → 0 (never more than FILTER_MAX_BLACK, a page without text stays as it is).
function blackPoint(grey) {
  const hist = new Uint32Array(256);
  const step = Math.max(1, Math.floor(grey.length / 200000));
  let n = 0;
  for (let i = 0; i < grey.length; i += step) hist[grey[i]]++, n++;
  let acc = 0;
  for (let x = 0; x < 256; x++) {
    acc += hist[x];
    if (acc >= n * FILTER_BLACK_PERCENTILE) return Math.min(x, FILTER_MAX_BLACK);
  }
  return 0;
}

function stretch(mat, black) {
  if (black <= 0) return;
  const alpha = 255 / (255 - black);
  mat.convertTo(mat, -1, alpha, -black * alpha);
}

// mode: 'enhance' (colour), 'gray', 'bw'. Returns RGBA ImageData of the same size.
function filter(image, mode) {
  return scope((track) => {
    const src = track(cv.matFromImageData(image));
    const rgb = track(new cv.Mat());
    cv.cvtColor(src, rgb, cv.COLOR_RGBA2RGB);
    const bg = paperBackground(rgb, track);
    const ch = track(new cv.MatVector());
    cv.split(rgb, ch);
    const out = track(new cv.MatVector());
    for (let i = 0; i < 3; i++) {
      const c = track(ch.get(i));
      const d = track(new cv.Mat());
      cv.divide(c, bg[i], d, 255 * FILTER_PAPER_GAIN, -1);
      out.push_back(d);
    }
    const flat = track(new cv.Mat());
    cv.merge(out, flat);
    const result = track(new cv.Mat());
    if (mode === 'enhance') {
      const grey = track(new cv.Mat());
      cv.cvtColor(flat, grey, cv.COLOR_RGB2GRAY);
      stretch(flat, blackPoint(grey.data));
      cv.cvtColor(flat, result, cv.COLOR_RGB2RGBA);
    } else {
      const grey = track(new cv.Mat());
      cv.cvtColor(flat, grey, cv.COLOR_RGB2GRAY);
      stretch(grey, blackPoint(grey.data));
      if (mode === 'bw') {
        // On the flattened page a local threshold only has to separate ink from paper: darker
        // than the surroundings (text, also on a grey table cell – the cell itself turns white),
        // or very dark. The slight blur keeps the halftone dots of grey cells from turning to noise.
        const block = Math.max(15, Math.round(Math.max(grey.rows, grey.cols) / 40)) | 1;
        const soft = track(new cv.Mat());
        cv.GaussianBlur(grey, soft, new cv.Size(3, 3), 0);
        const local = track(new cv.Mat());
        cv.adaptiveThreshold(soft, local, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY, block, FILTER_BW_C);
        const dark = track(new cv.Mat());
        cv.threshold(soft, dark, FILTER_BW_BLACK, 255, cv.THRESH_BINARY);
        cv.bitwise_and(local, dark, grey);
      }
      cv.cvtColor(grey, result, cv.COLOR_GRAY2RGBA);
    }
    return new ImageData(new Uint8ClampedArray(result.data), image.width, image.height);
  });
}

self.onmessage = async ({ data: msg }) => {
  const { id } = msg;
  try {
    if (!ready) throw new Error('OpenCV is not loaded');
    await ready;
    if (msg.type === 'detect') postMessage({ id, ok: true, result: detect(msg.image, msg.debug) });
    else if (msg.type === 'warp') {
      const result = warp(msg.image, msg.corners, msg.outW, msg.outH);
      postMessage({ id, ok: true, result }, [result.data.buffer]);
    } else if (msg.type === 'filter') {
      const result = filter(msg.image, msg.filter);
      postMessage({ id, ok: true, result }, [result.data.buffer]);
    } else throw new Error(`unknown message type ${msg.type}`);
  } catch (error) {
    postMessage({ id, ok: false, error: errorText(error) });
  }
};
