import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRotation, rotatedSize, fitRect, scaleToFit, pdfPageLayout } from '../../js/geometry.js';

test('normalizeRotation', () => {
  assert.deepEqual([0, 90, -90, 360, 450, -270].map(normalizeRotation), [0, 90, 270, 0, 90, 90]);
});

test('rotatedSize swaps for 90 and 270', () => {
  assert.deepEqual(rotatedSize(4, 3, 90), { width: 3, height: 4 });
  assert.deepEqual(rotatedSize(4, 3, 180), { width: 4, height: 3 });
  assert.deepEqual(rotatedSize(4, 3, -90), { width: 3, height: 4 });
});

test('fitRect centres', () => {
  assert.deepEqual(fitRect(200, 100, 100, 100), { x: 0, y: 25, w: 100, h: 50 });
});

test('scaleToFit never enlarges', () => {
  assert.deepEqual(scaleToFit(4000, 3000, 3000), { width: 3000, height: 2250 });
  assert.deepEqual(scaleToFit(100, 50, 3000), { width: 100, height: 50 });
});

test('pdfPageLayout A4 follows the image orientation', () => {
  assert.deepEqual(pdfPageLayout(1000, 2000, 'a4').page, [595.28, 841.89]);
  const l = pdfPageLayout(2000, 1000, 'a4');
  assert.deepEqual(l.page, [841.89, 595.28]);
  assert.ok(Math.abs(l.image.width - 841.89) < 1e-6);
  assert.ok(l.image.y > 0);
});

test('pdfPageLayout fit has the image aspect', () => {
  const l = pdfPageLayout(1600, 900, 'fit');
  assert.ok(Math.abs(l.page[0] - 841.89) < 1e-6);
  assert.ok(Math.abs(l.page[0] / l.page[1] - 16 / 9) < 1e-6);
});

// ---------------------------------------------------------------- [P2]
import {
  orderCorners, isConvex, quadArea, interiorAngles, scoreQuad, pickBestQuad, rankQuads, supportFactor, sideQuality, isBlurry, normalizeQuad, denormalizeQuad,
  toView, fromView, quadToView, quadFromView, outputSize, snapAspect, isValidQuad, emaQuad, signedArea, isFullQuad, FULL_QUAD,
} from '../../js/geometry.js';

const P = (x, y) => ({ x, y });
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);
const closeQuad = (a, b, eps = 1e-9) => a.forEach((p, i) => (close(p.x, b[i].x, eps), close(p.y, b[i].y, eps)));
const rotate = (p, deg, c = P(500, 400)) => {
  const r = (deg * Math.PI) / 180;
  return P(c.x + (p.x - c.x) * Math.cos(r) - (p.y - c.y) * Math.sin(r), c.y + (p.x - c.x) * Math.sin(r) + (p.y - c.y) * Math.cos(r));
};
const paper = [P(300, 150), P(700, 170), P(720, 650), P(280, 630)]; // TL TR BR BL, mild perspective

test('orderCorners from any input order', () => {
  const perms = [[0, 1, 2, 3], [2, 0, 3, 1], [3, 2, 1, 0], [1, 3, 0, 2]];
  for (const perm of perms) assert.deepEqual(orderCorners(perm.map((i) => paper[i])), paper);
});

test('orderCorners for rotated quads (up to ±40°)', () => {
  for (const deg of [-40, -25, -10, 5, 20, 40]) {
    const turned = paper.map((p) => rotate(p, deg));
    assert.deepEqual(orderCorners([turned[2], turned[0], turned[3], turned[1]]), turned, `${deg}°`);
  }
});

test('convex, concave and self-intersecting quads', () => {
  assert.equal(isConvex(paper), true);
  assert.equal(isConvex([...paper].reverse()), true); // counter-clockwise is still convex
  assert.equal(isConvex([P(0, 0), P(10, 0), P(3, 3), P(0, 10)]), false); // concave
  assert.equal(isConvex([P(0, 0), P(10, 10), P(10, 0), P(0, 10)]), false); // bow tie
  assert.equal(isConvex([P(0, 0), P(5, 0), P(10, 0), P(0, 10)]), false); // degenerate
});

test('isValidQuad: convex, clockwise, minimum area', () => {
  assert.equal(isValidQuad(FULL_QUAD), true);
  assert.equal(isValidQuad([...FULL_QUAD].reverse()), false); // mirrored
  assert.equal(isValidQuad([P(0, 0), P(1, 1), P(1, 0), P(0, 1)]), false);
  assert.equal(isValidQuad([P(0.5, 0.5), P(0.6, 0.5), P(0.6, 0.6), P(0.5, 0.6)]), false); // 1 %
  assert.equal(isValidQuad([P(0, 0), P(NaN, 0), P(1, 1), P(0, 1)]), false);
  assert.equal(isValidQuad(paper, { width: 1000, height: 800 }), true);
});

test('area and angles', () => {
  close(quadArea(FULL_QUAD), 1);
  assert.ok(signedArea(FULL_QUAD) > 0);
  interiorAngles(FULL_QUAD).forEach((a) => close(a, 90, 1e-6));
  const sum = interiorAngles(paper).reduce((s, a) => s + a, 0);
  close(sum, 360, 1e-6);
});

test('scoreQuad: good paper scores high, small / thin / frame-sized quads score 0', () => {
  assert.ok(scoreQuad(paper, 1000, 800) > 0.5); // a quarter of the photo; larger sheets score higher
  assert.equal(scoreQuad([P(400, 300), P(500, 300), P(500, 400), P(400, 400)], 1000, 800), 0); // 1.25 % of the image
  assert.equal(scoreQuad([P(0, 0), P(999, 0), P(999, 799), P(0, 799)], 1000, 800), 0); // the frame
  assert.equal(scoreQuad([P(0, 300), P(1000, 300), P(1000, 480), P(0, 480)], 1000, 800), 0); // too thin
  assert.equal(scoreQuad([P(300, 150), P(700, 650), P(700, 150), P(300, 650)], 1000, 800), 0); // bow tie
  // A sheet touching the border scores lower than the same sheet inside.
  const touching = paper.map((p) => P(p.x - 280, p.y)); // BL on the border, same size
  assert.ok(scoreQuad(touching, 1000, 800) < scoreQuad(paper, 1000, 800));
});

test('pickBestQuad chooses the best candidate or null', () => {
  const arr = (q) => q.map((p) => [p.x, p.y]);
  const small = [P(10, 10), P(60, 10), P(60, 60), P(10, 60)];
  const best = pickBestQuad([{ points: arr(small), source: 'canny' }, { points: arr([...paper].reverse()), source: 'otsu' }], 1000, 800);
  assert.equal(best.source, 'otsu');
  assert.deepEqual(best.quad, paper);
  assert.equal(pickBestQuad([{ points: arr(small), source: 'canny' }], 1000, 800), null);
  assert.equal(pickBestQuad([], 1000, 800), null);
  // Edge support: the same outline without real edges under one side loses.
  const ranked = rankQuads([
    { points: arr(paper), source: 'weak', support: [1, 1, 0.2, 1] },
    { points: arr(paper), source: 'strong', support: [1, 1, 0.9, 1] },
  ], 1000, 800);
  assert.equal(ranked[0].source, 'strong');
});

test('supportFactor: edges, contrast across the side, colour inside', () => {
  const even = { bright: 60, busy: 5, sat: 10 };
  close(supportFactor([1, 1, 1, 1], [even, even, even, even]), 1);
  close(supportFactor(null), 1); // no measurement (old worker): neutral
  // A fold: strong edge, but paper on both sides (low brightness difference).
  const fold = { bright: 10, busy: 3, sat: 10 };
  assert.ok(supportFactor([1, 1, 1, 1], [even, fold, even, even]) < 0.75);
  // A strip of coloured desk inside one side.
  const desk = { bright: 60, busy: 5, sat: 90 };
  assert.ok(supportFactor([1, 1, 1, 1], [even, desk, even, even]) < 0.7);
  // A side at the photo border (no outside to compare): support only.
  const border = { bright: null, busy: null, sat: 12 };
  close(supportFactor([1, 1, 1, 1], [even, border, even, even]), 1);
  const q = sideQuality([1, 0.5, 1, 1], [even, even, even, even]);
  assert.deepEqual(q, [1, 0.5, 1, 1]);
});

test('sideQuality: a side with background inside, or inside the sheet (D35)', () => {
  // Paper margin inside every side: smooth (tex) and bright (lum); lace outside (outTex).
  const edge = { bright: 45, busy: 15, sat: 15, tex: 1, lum: 224, out: 190, outTex: 16 };
  close(supportFactor([1, 1, 1, 1], [edge, edge, edge, edge]), 1);
  // The table border below the sheet: lace inside (busy and grey), the dark floor outside.
  const table = { bright: 105, busy: 23, sat: 30, tex: 24, lum: 131, out: 30, outTex: 1 };
  assert.ok(sideQuality([1, 1, 1, 1], [edge, edge, table, edge])[2] < 0.3);
  // Dense text next to the edge: busy, but still bright -> no penalty.
  const text = { ...edge, tex: 22, lum: 192 };
  close(sideQuality([1, 1, 1, 1], [edge, edge, edge, text])[3], 1);
  // The top of a grey header box: grey inside, smooth bright paper margin outside.
  const box = { bright: 46, busy: 0, sat: 25, tex: 1, lum: 185, out: 231, outTex: 1 };
  assert.ok(sideQuality([1, 1, 1, 1], [box, edge, edge, edge])[0] < 0.7);
  // The real top edge just above that box: grey box inside too, but lace outside -> kept.
  const top = { bright: 42, busy: 12, sat: 31, tex: 3, lum: 142, out: 184, outTex: 15 };
  close(sideQuality([1, 1, 1, 1], [top, edge, edge, edge])[0], 1);
  // Old workers without tex / lum: neutral.
  const old = { bright: 45, busy: 15, sat: 15 };
  close(sideQuality([1, 1, 1, 1], [old, old, old, old])[0], 1);
});

test('rankQuads: of two convincing outlines the larger one wins (sheet vs. table on it)', () => {
  const arr = (q) => q.map((p) => [p.x, p.y]);
  const sheet = [P(100, 80), P(900, 80), P(900, 720), P(100, 720)];
  const table = [P(250, 250), P(750, 250), P(750, 550), P(250, 550)];
  const support = [1, 1, 1, 1];
  const ranked = rankQuads([{ points: arr(table), source: 'table', support }, { points: arr(sheet), source: 'sheet', support }], 1000, 800);
  assert.equal(ranked[0].source, 'sheet');
});

test('normalize / denormalize', () => {
  const n = normalizeQuad(paper, 1000, 800);
  closeQuad(n, [P(0.3, 0.1875), P(0.7, 0.2125), P(0.72, 0.8125), P(0.28, 0.7875)]);
  closeQuad(denormalizeQuad(n, 1000, 800), paper, 1e-9);
});

test('fromView(toView(p)) == p for every rotation', () => {
  for (const rotation of [0, 90, 180, 270, -90, 450]) {
    for (const p of [P(0.1, 0.2), P(0.9, 0.05), P(0.5, 0.5), P(0, 1)]) {
      const back = fromView(toView(p, rotation), rotation);
      close(back.x, p.x);
      close(back.y, p.y);
    }
  }
  assert.deepEqual(toView(P(0.1, 0.2), 90), { x: 0.8, y: 0.1 });
  assert.deepEqual(toView(P(0.1, 0.2), 270), { x: 0.2, y: 1 - 0.1 });
});

test('quadToView keeps TL top-left in the view, quadFromView inverts it', () => {
  const q = normalizeQuad(paper, 1000, 800);
  for (const rotation of [0, 90, 180, 270]) {
    const view = quadToView(q, rotation);
    assert.deepEqual(view, orderCorners(view), `${rotation}°: view quad is ordered`);
    assert.ok(view[0].x < 0.5 && view[0].y < 0.5, `${rotation}°: TL is top-left`);
    assert.ok(view[2].x > 0.5 && view[2].y > 0.5, `${rotation}°: BR is bottom-right`);
    closeQuad(quadFromView(view, rotation), q);
    assert.ok(isValidQuad(view));
  }
});

test('isFullQuad', () => {
  assert.equal(isFullQuad(FULL_QUAD), true);
  assert.equal(isFullQuad(quadToView(FULL_QUAD, 90)), true);
  assert.equal(isFullQuad([P(0.01, 0), P(1, 0), P(1, 1), P(0, 1)]), false);
});

test('outputSize of a known rectangle, limited to maxSide', () => {
  assert.deepEqual(outputSize([P(10, 10), P(410, 10), P(410, 310), P(10, 310)], { snap: false }), { width: 400, height: 300 });
  assert.deepEqual(outputSize([P(0, 0), P(6000, 0), P(6000, 3000), P(0, 3000)], { snap: false }), { width: 3000, height: 1500 });
  // the longer of the opposite sides wins
  assert.deepEqual(outputSize([P(0, 0), P(100, 0), P(110, 200), P(-10, 200)], { snap: false }), { width: 120, height: 200 });
});

test('snapAspect: A4 and Letter within 3 %, others untouched', () => {
  assert.deepEqual(snapAspect(1000, 1400), { width: 990, height: 1400 }); // 1.400 ≈ √2
  assert.deepEqual(snapAspect(1430, 1000), { width: 1430, height: 1011 });
  assert.deepEqual(snapAspect(850, 1110), { width: 858, height: 1110 }); // Letter
  assert.deepEqual(snapAspect(1000, 1000), { width: 1000, height: 1000 });
  assert.deepEqual(snapAspect(1000, 1600), { width: 1000, height: 1600 });
});

test('emaQuad', () => {
  const a = [P(0, 0), P(10, 0), P(10, 10), P(0, 10)];
  const b = [P(2, 2), P(12, 2), P(12, 12), P(2, 12)];
  assert.deepEqual(emaQuad(null, b), b);
  assert.deepEqual(emaQuad(a, b, 0.5), [P(1, 1), P(11, 1), P(11, 11), P(1, 11)]);
});

test('isBlurry: one gradient direction nearly gone = shaken photo', () => {
  assert.equal(isBlurry({ energy: 31, anisotropy: 0.04 }), true); // the shaken page from a real test
  assert.equal(isBlurry({ energy: 116, anisotropy: 0.135 }), false); // a sharp page full of table rules
  assert.equal(isBlurry({ energy: 7, anisotropy: 0.01 }), false); // almost blank: nothing to judge
  assert.equal(isBlurry(undefined), false);
});
