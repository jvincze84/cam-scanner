// PLAN2 §8: paper detection, live outline, corner editor, settings, failure, export, offline.
import { test, expect, openApp, tiles, thumbSize, shoot, openCamera, importImages, exportPdf, pagesReady, waitForServiceWorker } from './helpers.js';
import { forward } from '../forward.mjs';

const A4_RATIO = 1 / Math.SQRT2; // width / height of a portrait sheet
const PAPER = 'detect/easy-wood-portrait.jpg'; // 1200x1600, A4 sheet in mild perspective

const aspect = async (locator) => {
  const s = await thumbSize(locator);
  return s.width / s.height;
};

// The store's view of a page (no image data).
const pageState = (page, index = 0) =>
  page.evaluate(async (i) => {
    const { store } = await import(new URL('js/store.js', location.href).href);
    const p = store.getPages()[i];
    return { corners: p.corners, detectedCorners: p.detectedCorners, processed: Boolean(p.processed), status: p.status, rotation: p.rotation };
  }, index);

const scannerReady = (page) => expect(page.locator('html[data-scanner="ready"]')).toBeAttached({ timeout: 30000 });

async function openCrop(page, index = 0) {
  await tiles(page).nth(index).click();
  await expect(page.locator('#crop')).toBeEnabled();
  await page.locator('#crop').click();
  await page.locator('#crop-stage[data-ready]').waitFor();
}

const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

async function drag(page, from, to) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await expect(page.locator('#loupe')).toBeVisible();
  await page.mouse.up();
  await expect(page.locator('#loupe')).toBeHidden();
}

test.beforeEach(async ({ page }) => openApp(page));

test('1. live outline: off by default, shows the paper when enabled in Settings @camera', async ({ page }) => {
  await scannerReady(page);
  await openCamera(page);
  const overlay = page.locator('#camera-overlay');
  await page.waitForTimeout(1500); // several live intervals
  await expect(overlay).toBeHidden();
  await page.goBack();
  await page.locator('#menu-button').click();
  await page.locator('#menu-settings').click();
  const toggle = page.locator('#setting-liveoutline');
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await page.locator('#settings-close').click();
  expect(await page.evaluate(() => localStorage.getItem('liveOutline'))).toBe('1');
  await openCamera(page);
  await expect(overlay).toBeVisible({ timeout: 10000 });
  const points = (await overlay.locator('polygon').getAttribute('points')).trim().split(/\s+/);
  expect(points).toHaveLength(4);
  await expect(overlay).toHaveAttribute('viewBox', '0 0 1280 720');
  await page.goBack();
  await expect(overlay).toBeHidden();
});

test('2. a photo is straightened: thumbnail has the paper aspect @camera', async ({ page }) => {
  await shoot(page, 1);
  await pagesReady(page);
  const state = await pageState(page);
  expect(state).toMatchObject({ processed: true, status: 'ready' });
  expect(state.corners).toHaveLength(4);
  expect(state.detectedCorners).toEqual(state.corners);
  expect(Math.abs((await aspect(tiles(page).first())) / A4_RATIO - 1)).toBeLessThan(0.05);
});

test('2b. a shaken photo is flagged as blurry (tile badge, editor note)', async ({ page }) => {
  await importImages(page, 'detect/shaken-wood-portrait.jpg', PAPER);
  await pagesReady(page);
  const badges = page.locator('#grid .tile[data-page-id] .tile-badge');
  await expect(badges.nth(0)).toBeVisible();
  await expect(badges.nth(0)).toHaveClass(/warn/);
  await expect(badges.nth(1)).toBeHidden();
  await tiles(page).first().click();
  await expect(page.locator('#preview-status')).toContainText('blurry');
  await expect(page.locator('#preview-status')).toHaveClass(/warn/);
});

test('3. corner editor: dragging a corner and Apply changes the crop', async ({ page }) => {
  await importImages(page, PAPER);
  await pagesReady(page);
  const before = await aspect(tiles(page).first());
  await openCrop(page);
  const stage = await page.locator('#crop-stage').boundingBox();
  // TL handle to the top-left corner of the image: the top edge gets longer.
  await drag(page, await center(page.locator('.crop-handle[data-corner="0"]')), { x: stage.x + 2, y: stage.y + stage.height * 0.3 });
  await expect(page.locator('#crop-apply')).toBeEnabled();
  await page.locator('#crop-apply').click();
  await expect(page.locator('[data-screen="page"]')).toBeVisible();
  await page.locator('#page-back').click();
  await pagesReady(page);
  const after = await aspect(tiles(page).first());
  expect(Math.abs(after / before - 1)).toBeGreaterThan(0.08);
  const state = await pageState(page);
  expect(state.corners[0].x).toBeLessThan(0.02);
  expect(state.corners).not.toEqual(state.detectedCorners);
});

test('3b. an invalid (crossed) quad cannot be applied', async ({ page }) => {
  await importImages(page, PAPER);
  await pagesReady(page);
  await openCrop(page);
  // TL far to the right of TR: the outline crosses itself.
  const tr = await page.locator('.crop-handle[data-corner="1"]').boundingBox();
  await drag(page, await center(page.locator('.crop-handle[data-corner="0"]')), { x: tr.x + tr.width + 40, y: tr.y + 60 });
  await expect(page.locator('#crop-svg')).toHaveClass(/invalid/);
  await expect(page.locator('#crop-apply')).toBeDisabled();
  await expect(page.locator('#crop-status')).toBeVisible();
  await page.locator('#crop-reset').click();
  await expect(page.locator('#crop-apply')).toBeEnabled();
  await page.locator('#crop-cancel').click();
  await expect(page.locator('[data-screen="page"]')).toBeVisible();
});

test('4. rotated page: the visible TL handle is top-left in the editor', async ({ page }) => {
  await importImages(page, PAPER);
  await pagesReady(page);
  await tiles(page).first().click();
  await page.locator('#rotate-right').click();
  await expect(page.locator('#preview')).toHaveAttribute('data-rotation', '90');
  await page.locator('#crop').click();
  await page.locator('#crop-stage[data-ready]').waitFor();
  const stage = await page.locator('#crop-stage').boundingBox();
  expect(stage.width).toBeGreaterThan(stage.height); // portrait sheet turned sideways
  const tl = await center(page.locator('.crop-handle[data-corner="0"]'));
  const br = await center(page.locator('.crop-handle[data-corner="2"]'));
  expect(tl.x).toBeLessThan(stage.x + stage.width / 2);
  expect(tl.y).toBeLessThan(stage.y + stage.height / 2);
  expect(br.x).toBeGreaterThan(stage.x + stage.width / 2);
  expect(br.y).toBeGreaterThan(stage.y + stage.height / 2);
  // Apply without changes keeps the stored (unrotated) corners.
  const { corners } = await pageState(page);
  await page.locator('#crop-apply').click();
  const after = await pageState(page);
  after.corners.forEach((p, i) => {
    expect(p.x).toBeCloseTo(corners[i].x, 3);
    expect(p.y).toBeCloseTo(corners[i].y, 3);
  });
});

test('5. Full image removes the crop', async ({ page }) => {
  await importImages(page, PAPER);
  await pagesReady(page);
  await openCrop(page);
  await page.locator('#crop-full').click();
  await page.locator('#page-back').click();
  await pagesReady(page);
  expect(await pageState(page)).toMatchObject({ corners: null, processed: false, status: 'ready' });
  expect(await aspect(tiles(page).first())).toBeCloseTo(1200 / 1600, 2);
  // Reset in the editor brings the detected corners back.
  await openCrop(page);
  await page.locator('#crop-reset').click();
  await page.locator('#crop-apply').click();
  await page.locator('#page-back').click();
  await pagesReady(page);
  const state = await pageState(page);
  expect(state.corners).toEqual(state.detectedCorners);
  expect(state.processed).toBe(true);
});

test('6. Auto crop off: a new shot is not cropped @camera', async ({ page }) => {
  await page.locator('#menu-button').click();
  await page.locator('#menu-settings').click();
  const toggle = page.locator('#setting-autocrop');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.locator('#settings-close').click();
  await expect(page.locator('#settings-dialog')).toBeHidden();
  expect(await page.evaluate(() => localStorage.getItem('autoCrop'))).toBe('0');
  await shoot(page, 1);
  await pagesReady(page);
  expect(await pageState(page)).toMatchObject({ corners: null, processed: false });
  expect(await aspect(tiles(page).first())).toBeCloseTo(1280 / 720, 2);
});

test.describe(() => {
  test.use({ serviceWorkers: 'block', allowedErrors: /detector\.unavailable|Failed to load resource|ERR_FAILED|Load failed|importScripts|NetworkError|access control/ });

  test('7. scanner unavailable: the app keeps working without it', async ({ page, context }) => {
    await context.route('**/vendor/opencv.js', (route) => route.abort());
    await openApp(page);
    await expect(page.locator('#toast')).toContainText('Scanner unavailable');
    await expect(page.locator('html[data-scanner="unavailable"]')).toBeAttached();
    await importImages(page, PAPER, 'portrait.png');
    await pagesReady(page);
    expect(await pageState(page)).toMatchObject({ corners: null, status: 'ready' });
    await tiles(page).first().click();
    await expect(page.locator('#crop')).toBeDisabled();
    await page.locator('#page-back').click();
    const { sizes } = await exportPdf(page, { pageSize: 'fit' });
    expect(sizes).toHaveLength(2);
    await page.locator('#export-close').click();
    await page.locator('#menu-button').click();
    await page.locator('#menu-settings').click();
    await expect(page.locator('#scanner-state')).toHaveText('Unavailable');
    await expect(page.locator('#scanner-retry')).toBeVisible();
    await page.locator('#settings-close').click();
    await page.locator('#menu-button').click();
    await page.locator('#menu-diagnostics').click();
    await expect(page.locator('#diag-content')).toContainText('"state": "unavailable"');
  });
});

test('8. the PDF gets the straightened pages', async ({ page }) => {
  await importImages(page, PAPER);
  // No waiting: the export itself waits for the processing queue.
  const { sizes } = await exportPdf(page, { pageSize: 'fit' });
  expect(Math.abs(sizes[0].width / sizes[0].height / A4_RATIO - 1)).toBeLessThan(0.01);
});

test.describe(() => {
  test.use({ allowedErrors: /Failed to load resource/ });

test('9. detection works offline after the first load @chromium', async ({ page }, info) => {
  const port = 8150 + info.parallelIndex;
  const link = await forward(port, 'app', 8080);
  const url = `http://localhost:${port}/`;
  try {
    await openApp(page, url);
    await waitForServiceWorker(page);
    await scannerReady(page);
    // opencv.js is cached at runtime (not precached) in its own cache.
    await expect
      .poll(() => page.evaluate(async () => (await caches.keys()).some((k) => k.startsWith('cam-scanner-opencv-'))), { timeout: 20000 })
      .toBe(true);
    await expect
      .poll(async () => page.evaluate(async () => {
        const name = (await caches.keys()).find((k) => k.startsWith('cam-scanner-opencv-'));
        return (await (await caches.open(name)).keys()).length;
      }), { timeout: 20000 })
      .toBe(1);
  } finally {
    await link.close();
  }
  await openApp(page, url);
  await scannerReady(page);
  await importImages(page, PAPER);
  await pagesReady(page);
  expect(await pageState(page)).toMatchObject({ processed: true, status: 'ready' });
});
});

test('processing updates do not cancel a running drag', async ({ page }) => {
  await importImages(page, 'portrait.png', 'portrait.png');
  await pagesReady(page);
  const from = await center(tiles(page).nth(0));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await expect(page.locator('.tile-ghost')).toBeVisible();
  // A page arriving and being processed in the background while the finger is down.
  await importImages(page, PAPER).catch(() => {}); // the grid is not rebuilt until the drop
  await page.waitForTimeout(1500);
  await expect(page.locator('.tile-ghost')).toBeVisible();
  const to = await center(tiles(page).nth(1));
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await expect(tiles(page)).toHaveCount(3);
  await expect(page.locator('.tile-ghost')).toHaveCount(0);
});

// Paper brightness (90th percentile of grey) in two boxes of the straightened page: in the light
// (top left of hard-shadow.jpg) and in the shadow (bottom right). Also the share of pixels that
// are neither black nor white (B&W check).
const imageStats = (page, key, index = 0) =>
  page.evaluate(
    async ({ key, index }) => {
      const { store } = await import(new URL('js/store.js', location.href).href);
      const blob = store.getPages()[index][key];
      if (!blob) return null;
      const bmp = await createImageBitmap(blob);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const { width: w, height: h } = c;
      const d = g.getImageData(0, 0, w, h).data;
      const box = (x0, y0) => {
        const v = [];
        for (let y = Math.round(y0 * h); y < (y0 + 0.2) * h; y += 2)
          for (let x = Math.round(x0 * w); x < (x0 + 0.2) * w; x += 2) {
            const i = (y * w + x) * 4;
            v.push((d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10);
          }
        v.sort((a, b) => a - b);
        return v[Math.floor(v.length * 0.9)];
      };
      let mid = 0;
      for (let i = 0; i < d.length; i += 4) if (d[i] > 30 && d[i] < 225) mid++;
      return { light: box(0.02, 0.02), shadow: box(0.75, 0.75), mid: mid / (d.length / 4) };
    },
    { key, index },
  );

// Brightness percentiles (grey) of a box of the filtered page: x0, y0, x1, y1 relative.
const boxPercentiles = (page, [x0, y0, x1, y1]) =>
  page.evaluate(
    async ({ x0, y0, x1, y1 }) => {
      const { store } = await import(new URL('js/store.js', location.href).href);
      const bmp = await createImageBitmap(store.getPages()[0].filtered);
      const c = new OffscreenCanvas(bmp.width, bmp.height);
      const g = c.getContext('2d');
      g.drawImage(bmp, 0, 0);
      const { width: w, height: h } = c;
      const d = g.getImageData(0, 0, w, h).data;
      const v = [];
      for (let y = Math.round(y0 * h); y < y1 * h; y += 2)
        for (let x = Math.round(x0 * w); x < x1 * w; x += 2) {
          const i = (y * w + x) * 4;
          v.push((d[i] * 3 + d[i + 1] * 6 + d[i + 2]) / 10);
        }
      v.sort((a, b) => a - b);
      const at = (q) => Math.round(v[Math.floor(v.length * q)]);
      return { p10: at(0.1), p30: at(0.3), p50: at(0.5), p90: at(0.9) };
    },
    { x0, y0, x1, y1 },
  );

const pageFilter = (page, index = 0) =>
  page.evaluate(async (i) => {
    const p = (await import(new URL('js/store.js', location.href).href)).store.getPages()[i];
    return { filter: p.filter, filtered: Boolean(p.filtered), status: p.status };
  }, index);

test('10. filters: Enhanced (default) removes the shadow, B&W, apply to all, default setting', async ({ page }) => {
  await importImages(page, 'detect/hard-shadow.jpg', PAPER);
  await pagesReady(page);
  expect(await pageFilter(page)).toEqual({ filter: 'enhance', filtered: true, status: 'ready' });
  const before = await imageStats(page, 'processed');
  const after = await imageStats(page, 'filtered');
  expect(before.shadow / before.light).toBeLessThan(0.8); // the fixture has a real shadow
  expect(after.shadow / after.light).toBeGreaterThan(0.93);
  expect(after.light).toBeGreaterThan(240); // white paper

  // Editor: B&W -> only black and white pixels; Original -> no filtered image.
  await tiles(page).first().click();
  await expect(page.locator('#filters [data-filter="enhance"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('#filters [data-filter="bw"]').click();
  await expect(page.locator('#filters [data-filter="bw"]')).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => pageFilter(page), { timeout: 15000 }).toEqual({ filter: 'bw', filtered: true, status: 'ready' });
  expect((await imageStats(page, 'filtered')).mid).toBeLessThan(0.03); // JPEG edges only
  await page.locator('#filter-all').click();
  await expect(page.locator('#toast')).toContainText('2 pages');
  await expect.poll(() => pageFilter(page, 1), { timeout: 15000 }).toEqual({ filter: 'bw', filtered: true, status: 'ready' });
  await page.locator('#filters [data-filter="original"]').click();
  await expect.poll(() => pageFilter(page), { timeout: 15000 }).toEqual({ filter: 'original', filtered: false, status: 'ready' });

  // Settings: new pages get the chosen default.
  await page.locator('#page-back').click();
  await page.locator('#menu-button').click();
  await page.locator('#menu-settings').click();
  await expect(page.locator('#setting-filter')).toHaveValue('enhance');
  await page.locator('#setting-filter').selectOption('gray');
  await page.locator('#settings-close').click();
  await importImages(page, PAPER);
  await pagesReady(page);
  expect(await pageFilter(page, 2)).toEqual({ filter: 'gray', filtered: true, status: 'ready' });
});

test('10b. Enhanced keeps a grey header box with white lettering (print, not shadow – D36)', async ({ page }) => {
  await importImages(page, 'detect/hard-header-box.jpg');
  await pagesReady(page);
  expect(await pageFilter(page)).toEqual({ filter: 'enhance', filtered: true, status: 'ready' });
  const box = await boxPercentiles(page, [0.08, 0.06, 0.92, 0.19]);
  const paper = await boxPercentiles(page, [0.955, 0.3, 0.99, 0.6]);
  expect(paper.p50).toBeGreaterThan(240);
  expect(box.p50 / paper.p50).toBeLessThan(0.93); // still grey
  expect(box.p50 - box.p10).toBeLessThan(15); // evenly grey, not whitened in patches
  expect(box.p90 - box.p50).toBeGreaterThan(15); // the lettering stays lighter
});

test('10c. Enhanced removes a faint shadow over dense text (not taken for a printed fill – D36)', async ({ page }) => {
  await importImages(page, 'detect/hard-faint-shadow.jpg');
  await pagesReady(page);
  expect(await pageFilter(page)).toEqual({ filter: 'enhance', filtered: true, status: 'ready' });
  const lit = await boxPercentiles(page, [0.75, 0.03, 0.95, 0.2]);
  const shaded = await boxPercentiles(page, [0.03, 0.78, 0.25, 0.97]);
  expect(lit.p90).toBeGreaterThan(240);
  expect(shaded.p90 / lit.p90).toBeGreaterThan(0.98);
});

test('11. "Hold still" shows until the camera has the picture @camera', async ({ page }) => {
  // A slow takePhoto() like on real phones (0.5–1 s).
  await page.evaluate(() => {
    if (!window.ImageCapture) return;
    const take = ImageCapture.prototype.takePhoto;
    ImageCapture.prototype.takePhoto = function (...args) {
      return new Promise((r) => setTimeout(r, 800)).then(() => take.apply(this, args));
    };
  });
  await openCamera(page);
  await page.locator('#shutter').click();
  await expect(page.locator('#camera-hold')).toBeVisible();
  await expect(page.locator('#shutter')).toHaveClass(/capturing/);
  await expect(page.locator('#camera-hold')).toBeHidden({ timeout: 5000 });
  await expect(page.locator('#shutter')).not.toHaveClass(/capturing/);
  await expect(page.locator('#camera-count')).toHaveText('1');
});
