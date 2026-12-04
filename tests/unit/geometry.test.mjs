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
