// tests/run.sh repro [photo…]: paper detection on real photos (SPEC §14.1 "Repro").
// Writes output/repro-<name>.png with every candidate (thin, coloured by strategy) and the chosen
// quad (thick green), and prints the scores.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { basename, extname } from 'node:path';
import { test, expect, openApp } from './helpers.js';

const photos = process.env.REPRO
  ? process.env.REPRO.split(',').filter(Boolean)
  : readdirSync('repro').filter((f) => /\.(jpe?g|png|webp|heic)$/i.test(f)).map((f) => `repro/${f}`);

// Optional hand-annotated corners (normalized TL TR BR BL per file name): the IoU of the chosen
// quad is printed, so tuning can be measured (tests/repro/README.md).
const debugMaps = process.env.REPRO_MAPS === '1';
const truth = existsSync('repro/truth.json') ? JSON.parse(readFileSync('repro/truth.json', 'utf8')) : {};

test('repro', async ({ page }) => {
  const summary = [];
  test.setTimeout(60000 + photos.length * 15000);
  expect(photos.length, 'no photos: put them into tests/repro/ or pass a path').toBeGreaterThan(0);
  await openApp(page);
  for (const path of photos) {
    const b64 = readFileSync(path).toString('base64');
    const type = { '.png': 'image/png', '.webp': 'image/webp' }[extname(path).toLowerCase()] ?? 'image/jpeg';
    // undefined: not annotated; null: no sheet in the photo (choosing anything is wrong).
    const expected = basename(path) in truth ? truth[basename(path)] : undefined;
    const r = await page.evaluate(async ({ b64, type, expected, debugMaps }) => {
      const load = (p) => import(new URL(p, location.href).href);
      const [{ imageDataFrom, loadBitmap, drawScaled }, detector, { rankQuads }, config] = await Promise.all(
        ['js/image.js', 'js/detector.js', 'js/geometry.js', 'js/config.js'].map(load),
      );
      if (!(await detector.ready(60000))) throw new Error(`detector ${detector.getState()}`);
      const blob = new Blob([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], { type });
      const { imageData, scale } = await imageDataFrom(blob, config.DETECT_SIDE);
      const { width, height } = imageData;
      const started = performance.now();
      const { candidates, sharpness, maps = [] } = await detector.detect(imageData, { debug: debugMaps });
      const ms = Math.round(performance.now() - started);
      // Intermediate maps side by side (grey), one PNG.
      let mapsPng = null;
      if (maps.length) {
        const mc = new OffscreenCanvas(maps[0].width * maps.length, maps[0].height + 24);
        const mx = mc.getContext('2d');
        maps.forEach((m, i) => {
          const rgba = new ImageData(m.width, m.height);
          for (let j = 0; j < m.data.length; j++) rgba.data.set([m.data[j], m.data[j], m.data[j], 255], j * 4);
          mx.putImageData(rgba, i * m.width, 24);
          mx.fillStyle = '#fff';
          mx.font = '16px sans-serif';
          mx.fillText(m.name, i * m.width + 4, 17);
        });
        const blob = await mc.convertToBlob({ type: 'image/png' });
        const buf = new Uint8Array(await blob.arrayBuffer());
        let bin = '';
        for (let j = 0; j < buf.length; j += 0x8000) bin += String.fromCharCode(...buf.subarray(j, j + 0x8000));
        mapsPng = btoa(bin);
      }
      const ranked = rankQuads(candidates, width, height);
      const chosen = ranked[0]?.score >= config.MIN_QUAD_SCORE ? ranked[0] : null;

      // Drawing: the photo (EXIF applied) at most 1400 px.
      const bitmap = await loadBitmap(blob);
      const canvas = drawScaled(bitmap, 1400);
      const f = canvas.width / (bitmap.width * scale); // detect px -> drawing px
      bitmap.close?.();
      const ctx = canvas.getContext('2d');
      const colors = { canny: '#00d5ff', otsu: '#ff3df2', sat: '#ffd600', lines: '#ff8a00', texture: '#9dff00' };
      const path = (quad) => {
        ctx.beginPath();
        quad.forEach((p, i) => (i ? ctx.lineTo(p.x * f, p.y * f) : ctx.moveTo(p.x * f, p.y * f)));
        ctx.closePath();
      };
      ctx.font = 'bold 18px sans-serif';
      ranked.slice(0, 8).forEach((c, i) => {
        ctx.strokeStyle = colors[c.source] ?? '#fff';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        path(c.quad);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = ctx.strokeStyle;
        ctx.fillText(`#${i + 1} ${c.source} ${c.score.toFixed(2)}`, c.quad[0].x * f + 6, c.quad[0].y * f + 22 + i * 20);
      });
      if (chosen) {
        ctx.strokeStyle = '#21e07a';
        ctx.lineWidth = 6;
        path(chosen.quad);
        ctx.stroke();
      }
      // IoU against the annotation, by rasterizing both quads (normalized coordinates).
      let iou = null;
      let topIou = null;
      let bestPossible = null;
      const iouOf = (quad) => {
        const n = 400;
        const c2 = new OffscreenCanvas(n, n);
        const g = c2.getContext('2d');
        const fill = (pts, color) => {
          g.fillStyle = color;
          g.beginPath();
          pts.forEach(([x, y], i) => (i ? g.lineTo(x * n, y * n) : g.moveTo(x * n, y * n)));
          g.closePath();
          g.fill();
        };
        g.globalCompositeOperation = 'lighter';
        fill(expected, '#ff0000');
        if (quad) fill(quad.map((p) => [p.x / width, p.y / height]), '#00ff00');
        const d = g.getImageData(0, 0, n, n).data;
        let inter = 0;
        let union = 0;
        for (let i = 0; i < d.length; i += 4) {
          const a = d[i] > 127;
          const b = d[i + 1] > 127;
          if (a && b) inter++;
          if (a || b) union++;
        }
        return union ? inter / union : 0;
      };
      if (expected === null) {
        iou = chosen ? 0 : 1;
        topIou = iou;
      } else if (expected) {
        iou = iouOf(chosen?.quad);
        topIou = ranked[0] ? iouOf(ranked[0].quad) : 0;
        // Is the right outline among the candidates at all (generation vs. ranking problem)?
        ranked.forEach((c, i) => {
          const v = iouOf(c.quad);
          if (!bestPossible || v > bestPossible.iou) bestPossible = { iou: v, rank: i + 1, score: c.score, support: c.support };
        });
        ctx.strokeStyle = '#ff2222';
        ctx.lineWidth = 2;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        expected.forEach(([x, y], i) => (i ? ctx.lineTo(x * canvas.width, y * canvas.height) : ctx.moveTo(x * canvas.width, y * canvas.height)));
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
      }
      ctx.fillStyle = 'rgba(0,0,0,0.7)';
      ctx.fillRect(0, 0, canvas.width, 34);
      ctx.fillStyle = chosen ? '#21e07a' : '#ff5a4f';
      const iouText = iou === null ? '' : `  IoU ${iou.toFixed(3)}`;
      ctx.fillText((chosen ? `chosen: ${chosen.source} ${chosen.score.toFixed(3)} (min ${config.MIN_QUAD_SCORE})` : `no quad (min score ${config.MIN_QUAD_SCORE})`) + iouText, 10, 24);
      return {
        png: canvas.toDataURL('image/png').split(',')[1],
        ms,
        size: `${Math.round(width / scale)}x${Math.round(height / scale)}`,
        candidates: ranked.map((c) => ({
          source: c.source,
          score: Number(c.score.toFixed(3)),
          support: c.support ? c.support.map((v) => v.toFixed(2)).join(' ') : '-',
          contrast: c.contrast ? c.contrast.map((v) => (v ? `${v.bright ?? 'edge'}/${v.busy ?? '-'}/${v.sat}/${v.tex}/${v.lum}/${v.out ?? '-'}/${v.outTex ?? '-'}` : '-')).join(' ') : '-',
          corners: c.quad.map((p) => [Math.round(p.x / scale), Math.round(p.y / scale)]),
        })),
        chosen: Boolean(chosen),
        source: chosen?.source ?? null,
        mapsPng,
        score: chosen ? Number(chosen.score.toFixed(3)) : null,
        iou,
        topIou,
        bestPossible,
        sharpness,
        topScore: ranked[0] ? Number(ranked[0].score.toFixed(3)) : null,
      };
    }, { b64, type, expected, debugMaps });
    const out = `output/repro-${basename(path, extname(path))}.png`;
    writeFileSync(out, Buffer.from(r.png, 'base64'));
    if (r.mapsPng) writeFileSync(out.replace('.png', '-maps.png'), Buffer.from(r.mapsPng, 'base64'));
    console.log(`\n${path} (${r.size}, detect ${r.ms} ms) -> ${out}: ${r.chosen ? 'quad chosen' : 'no quad'}`);
    console.table(r.candidates.slice(0, 8).map((c) => ({ ...c, corners: JSON.stringify(c.corners) })));
    summary.push({ photo: basename(path), chosen: r.source ?? '-', score: r.score ?? '-', iou: r.iou === null ? '-' : Number(r.iou.toFixed(3)), 'top score': r.topScore ?? '-', 'top iou': r.topIou === null ? '-' : Number(r.topIou.toFixed(3)), sharp: r.sharpness ? `${r.sharpness.energy} / ${r.sharpness.anisotropy}` : '-', 'best iou (rank, score, support)': r.bestPossible ? `${r.bestPossible.iou.toFixed(2)} (#${r.bestPossible.rank}, ${r.bestPossible.score.toFixed(2)}, ${r.bestPossible.support?.map((v) => v.toFixed(2)).join(' ')})` : '-', ms: r.ms });
  }
  console.log('\nSummary (IoU: chosen quad vs tests/repro/truth.json)');
  console.table(summary);
  const ious = summary.map((s) => s.iou).filter((v) => typeof v === 'number');
  if (ious.length) console.log(`mean IoU ${(ious.reduce((a, b) => a + b, 0) / ious.length).toFixed(3)}, IoU >= 0.9: ${ious.filter((v) => v >= 0.9).length}/${ious.length}`);
});
