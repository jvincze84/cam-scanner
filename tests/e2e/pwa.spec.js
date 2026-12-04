import { test, expect, openApp, waitForServiceWorker, cacheEntries, expectCleanCache } from './helpers.js';
import { forward } from '../forward.mjs';

test('manifest and icons @chromium', async ({ page, request }) => {
  await openApp(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('crossorigin', 'use-credentials');
  const manifest = await (await request.get('manifest.webmanifest')).json();
  expect(manifest).toMatchObject({ name: 'Cam Scanner', start_url: './', scope: './', display: 'standalone' });
  for (const icon of [...manifest.icons.map((i) => i.src), 'icons/apple-touch-icon.png']) {
    const res = await request.get(icon);
    expect(res.headers()['content-type'], icon).toBe('image/png');
  }
  const cdp = await page.context().newCDPSession(page);
  const result = await cdp.send('Page.getAppManifest');
  expect(result.errors).toEqual([]);
});

test('service worker controls the app and caches only valid responses @chromium', async ({ page }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  await page.reload();
  expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
  const entries = await cacheEntries(page);
  expectCleanCache(entries);
  expect(entries.map((e) => e.url)).toContain('/vendor/pdf-lib.min.js');
});

test.describe(() => {
  test.use({ allowedErrors: /Failed to load resource/ });

  test('starts offline after the first visit @chromium', async ({ page }, info) => {
    // A private forwarder that can really be shut down (also affects the service worker).
    const port = 8100 + info.parallelIndex;
    const link = await forward(port, 'app', 8080);
    const url = `http://localhost:${port}/`;
    try {
      await openApp(page, url);
      await waitForServiceWorker(page);
    } finally {
      await link.close();
    }
    await openApp(page, url);
    await page.locator('#home-scan').click();
    await expect(page.locator('#shutter')).toBeEnabled();
  });
});
