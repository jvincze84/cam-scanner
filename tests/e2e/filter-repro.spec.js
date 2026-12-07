// tests/run.sh filter [photo…]: the page filters on real (already cropped) pages (SPEC §14.1).
// Writes output/filter-<name>.jpg: original | enhance | gray | bw side by side, and prints timings.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { test, expect, openApp } from './helpers.js';

const dir = 'repro/filter';
const photos = process.env.REPRO
  ? process.env.REPRO.split(',').filter(Boolean)
  : existsSync(dir)
    ? readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).map((f) => `${dir}/${f}`)
    : [];

test('filter', async ({ page }) => {
  test.setTimeout(60000 + photos.length * 20000);
  expect(photos.length, `no photos: put cropped pages into tests/${dir}/ or pass a path`).toBeGreaterThan(0);
  await openApp(page);
  for (const path of photos) {
    const b64 = readFileSync(path).toString('base64');
    const type = extname(path).toLowerCase() === '.png' ? 'image/png' : 'image/jpeg';
    const r = await page.evaluate(async ({ b64, type }) => {
      const load = (p) => import(new URL(p, location.href).href);
      const [{ imageDataFrom }, detector, config] = await Promise.all(['js/image.js', 'js/detector.js', 'js/config.js'].map(load));
      if (!(await detector.ready(60000))) throw new Error(`detector ${detector.getState()}`);
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });
      const tiles = [];
      const ms = {};
      for (const mode of ['original', 'enhance', 'gray', 'bw']) {
        const { imageData } = await imageDataFrom(blob, config.MAX_STORE_SIDE);
        const started = performance.now();
        const out = mode === 'original' ? imageData : await detector.filter(imageData, mode);
        ms[mode] = Math.round(performance.now() - started);
        tiles.push(out);
      }
      const h = 1100;
      const w = Math.round((tiles[0].width * h) / tiles[0].height);
      const canvas = new OffscreenCanvas(w * tiles.length, h);
      const ctx = canvas.getContext('2d');
      for (const [i, t] of tiles.entries()) {
        const c = new OffscreenCanvas(t.width, t.height);
        c.getContext('2d').putImageData(t, 0, 0);
        ctx.drawImage(c, i * w, 0, w, h);
      }
      const out = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.85 });
      const buf = new Uint8Array(await out.arrayBuffer());
      let bin = '';
      for (let j = 0; j < buf.length; j += 0x8000) bin += String.fromCharCode(...buf.subarray(j, j + 0x8000));
      return { jpg: btoa(bin), ms, size: `${tiles[0].width}x${tiles[0].height}` };
    }, { b64, type });
    const name = basename(path, extname(path));
    writeFileSync(`output/filter-${name}.jpg`, Buffer.from(r.jpg, 'base64'));
    console.log(`${name} ${r.size} ms ${JSON.stringify(r.ms)}`);
  }
});
