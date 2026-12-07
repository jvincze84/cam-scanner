import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';

// Every test fails on console errors / uncaught exceptions unless listed in `allowedErrors`.
export const test = base.extend({
  allowedErrors: [null, { option: true }], // a RegExp
  consoleErrors: [
    async ({ context, allowedErrors }, use) => {
      const errors = [];
      const watch = (page) => {
        page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
        page.on('console', (m) => m.type() === 'error' && errors.push(`console: ${m.text()} ${m.location().url}`));
      };
      context.pages().forEach(watch);
      context.on('page', watch);
      await use(errors);
      expect(errors.filter((e) => !allowedErrors?.test(e))).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const fixture = (name) => fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));

// Phase 1 behaviour: pages are neither cropped nor filtered automatically (exact sizes and
// colours in assertions, no OpenCV load).
// try: about:blank has no localStorage, and a throwing init script stops the others in WebKit.
export const disableAutoCrop = (page) =>
  page.addInitScript(() => {
    try {
      localStorage.setItem('autoCrop', '0');
      localStorage.setItem('filter', 'original');
    } catch {
      // not the app's origin
    }
  });

// Resolves when the background processing (detect + warp) of every page is done.
export const pagesReady = (page) =>
  expect(page.locator('#grid .tile.processing')).toHaveCount(0, { timeout: 30000 });

export async function openApp(page, url = './') {
  await page.goto(url);
  await page.locator('html[data-ready]').waitFor();
}

export const tiles = (page) => page.locator('#grid .tile[data-page-id]');
export const pageIds = (page) => tiles(page).evaluateAll((els) => els.map((e) => e.dataset.pageId));
export const thumbSize = (locator) =>
  locator.locator('img').evaluate(async (img) => {
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight };
  });

export async function openCamera(page) {
  await page.locator('#home-scan').click();
  await expect(page.locator('#shutter')).toBeEnabled();
}

export async function shoot(page, count) {
  await openCamera(page);
  for (let i = 0; i < count; i++) await page.locator('#shutter').click();
  await expect(page.locator('#camera-count')).toHaveText(String(count));
  await expect(page.locator('#camera-thumb')).not.toHaveClass(/busy/);
  await page.locator('#camera-done').click();
  await expect(tiles(page).first()).toBeVisible();
}

export async function importImages(page, ...names) {
  const before = await tiles(page).count();
  await page.locator('#import-input').setInputFiles(names.map(fixture));
  // Decoding is slow in WebKit while other tests compile OpenCV in parallel.
  await expect(tiles(page)).toHaveCount(before + names.length, { timeout: 5000 + names.length * 1500 });
}

export async function exportPdf(page, { pageSize = 'a4' } = {}) {
  await page.locator('#home-export').click();
  await page.locator(`input[name="pageSize"][value="${pageSize}"]`).check({ force: true });
  await page.locator('#export-create').click();
  // The export waits for background processing (OpenCV load + detection) to finish (D25).
  await expect(page.locator('#export-download')).toBeVisible({ timeout: 20000 });
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#export-download').click()]);
  const pdf = await PDFDocument.load(await readFile(await download.path()));
  return { name: download.suggestedFilename(), pdf, sizes: pdf.getPages().map((p) => p.getSize()) };
}

export async function waitForServiceWorker(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.waitForFunction(() => navigator.serviceWorker.controller);
}

export const cacheEntries = (page) =>
  page.evaluate(async () => {
    const out = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) {
        const res = await cache.match(request);
        out.push({ url: new URL(request.url).pathname, status: res.status, redirected: res.redirected, type: res.headers.get('content-type') });
      }
    }
    return out;
  });

export function expectCleanCache(entries) {
  expect(entries.length).toBeGreaterThan(20);
  for (const e of entries) {
    expect(e, e.url).toMatchObject({ status: 200, redirected: false });
    if (/\.(js|css|png|webmanifest)$/.test(e.url)) expect(e.type, e.url).not.toContain('text/html');
  }
}
