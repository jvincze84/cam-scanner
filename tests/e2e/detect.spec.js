// Detection accuracy on the synthetic photos (tests/fixtures/detect, PLAN2 §8).
// easy: every corner within 2 % of the image diagonal. hard: logged; null or a valid quad.
import { readFileSync } from 'node:fs';
import { test, expect, openApp } from './helpers.js';

const dir = new URL('../fixtures/detect/', import.meta.url);
const fixtures = JSON.parse(readFileSync(new URL('fixtures.json', dir), 'utf8'));

test('paper detection on the synthetic fixtures', async ({ page }) => {
  test.skip(test.info().project.name === 'chromium-iphone', 'same engine as chromium-pixel');
  test.setTimeout(120000);
  await openApp(page);
  const rows = [];
  for (const f of fixtures) {
    const b64 = readFileSync(new URL(f.file, dir)).toString('base64');
    const r = await page.evaluate(async (b64) => {
      const load = (p) => import(new URL(p, location.href).href);
      const [{ imageDataFrom }, detector, { pickBestQuad, isValidQuad }, { DETECT_SIDE }] = await Promise.all(
        ['js/image.js', 'js/detector.js', 'js/geometry.js', 'js/config.js'].map(load),
      );
      if (!(await detector.ready(60000))) throw new Error(`detector ${detector.getState()}`);
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type: 'image/jpeg' });
      const { imageData, scale } = await imageDataFrom(blob, DETECT_SIDE);
      const { width, height } = imageData;
      const started = performance.now();
      const { candidates } = await detector.detect(imageData);
      const ms = Math.round(performance.now() - started);
      const best = pickBestQuad(candidates, width, height);
      return {
        ms,
        candidates: candidates.length,
        best: best && {
          score: best.score,
          source: best.source,
          valid: isValidQuad(best.quad, { width, height }),
          quad: best.quad.map((p) => [p.x / scale, p.y / scale]),
        },
      };
    }, b64);
    const diagonal = Math.hypot(f.width, f.height);
    const error = r.best ? Math.max(...r.best.quad.map(([x, y], i) => Math.hypot(x - f.corners[i][0], y - f.corners[i][1]))) / diagonal : null;
    rows.push({
      file: f.file,
      difficulty: f.difficulty,
      result: r.best ? `${r.best.source} ${r.best.score.toFixed(2)}` : 'null',
      'max corner error': error === null ? '-' : `${(error * 100).toFixed(2)} %`,
      candidates: r.candidates,
      ms: r.ms,
    });
    if (f.difficulty === 'easy') {
      expect.soft(r.best, `${f.file}: no quad found`).not.toBeNull();
      if (r.best) expect.soft(error, `${f.file}: corner error`).toBeLessThan(0.02);
    } else if (r.best) {
      expect.soft(r.best.valid, `${f.file}: invalid quad`).toBe(true);
    }
  }
  console.table(rows);
});
