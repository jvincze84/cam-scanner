// Behind the fake authenticating proxy (tests/authproxy/). SPEC §14.1 "Auth suite".
import { test, expect, openApp, importImages, openCamera, waitForServiceWorker, cacheEntries, expectCleanCache } from './helpers.js';
import { forward } from '../forward.mjs';

// Expired sessions and a dead network inevitably log failed requests.
test.use({ allowedErrors: /Failed to load resource|CORS policy|Failed to fetch/ });

async function signIn(page, url = './') {
  await page.goto(url);
  await expect(page).toHaveURL(/localhost:8081/);
  await page.locator('#signin').click();
  await page.locator('html[data-ready]').waitFor();
}

test('1. the manifest is fetched with the session cookie', async ({ page }) => {
  await signIn(page);
  const cdp = await page.context().newCDPSession(page);
  const result = await cdp.send('Page.getAppManifest');
  expect(result.errors).toEqual([]);
  expect(JSON.parse(result.data).name).toBe('Cam Scanner');
});

test('2. the cache never holds login pages or redirects', async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  expectCleanCache(await cacheEntries(page));
  await context.clearCookies();
  await page.evaluate(() => fetch('icons/icon.svg').catch(() => {}));
  const after = await cacheEntries(page);
  expectCleanCache(after);
  expect(after.map((e) => e.url)).not.toContain('/icons/icon.svg');
});

test('3. expired session: reload leads to the login page and back', async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  await context.clearCookies();
  await page.reload();
  await expect(page).toHaveURL(/localhost:8081/);
  await page.locator('#signin').click();
  await page.locator('html[data-ready]').waitFor();
  await expect(page).toHaveURL('http://localhost:8080/');
});

test('4. session expiring while open: banner and unsaved-pages warning', async ({ page, context }) => {
  await page.clock.install();
  await signIn(page);
  await waitForServiceWorker(page);
  await importImages(page, 'portrait.png', 'portrait.png');
  await context.clearCookies();
  await page.clock.fastForward(61000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const banner = page.locator('[data-banner="session"]');
  await expect(banner).toContainText('session has expired');
  await banner.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('#confirm-dialog')).toContainText('2 unsaved pages');
  await page.locator('#confirm-dialog [value="cancel"]').click();
  await expect(page.locator('#grid .tile[data-page-id]')).toHaveCount(2);
  await banner.getByRole('button', { name: 'Sign in' }).click();
  await page.locator('#confirm-dialog [value="ok"]').click();
  await expect(page).toHaveURL(/localhost:8081/);
});

test('5. offline after the first load: starts from cache, camera opens', async ({ page }) => {
  const link = await forward(8095, 'authproxy', 8080);
  try {
    await signIn(page, 'http://localhost:8095/');
    await waitForServiceWorker(page);
  } finally {
    await link.close();
  }
  await openApp(page, 'http://localhost:8095/');
  await openCamera(page);
});

test('6. a new deployment: update banner, reload, new version', async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  const old = await page.locator('#version').textContent();
  await context.addCookies([{ name: 'deploy', value: '2', url: 'http://localhost:8080/' }]);
  await openApp(page);
  // Until the user accepts the update the old version stays consistent.
  await expect(page.locator('#version')).toHaveText(old);
  const banner = page.locator('[data-banner="update"]');
  await banner.getByRole('button', { name: 'Reload' }).click();
  await expect(page.locator('#version')).toHaveText(/-v2$/);
  await expect(banner).toBeHidden();
  const names = await page.evaluate(() => caches.keys());
  // The app cache is replaced; the opencv.js runtime cache (same file) survives the update.
  const app = names.filter((n) => !n.startsWith('cam-scanner-opencv-'));
  expect(app).toHaveLength(1);
  expect(app[0]).toMatch(/-v2$/);
  expect(names.length - app.length).toBeLessThanOrEqual(1);
});

test('7. upload works with a session and is refused when it expired', async ({ page, context }) => {
  await signIn(page);
  await importImages(page, 'portrait.png');
  await page.locator('#home-export').click();
  await page.locator('#export-name').fill(`auth-${Date.now()}`);
  await page.locator('#export-create').click();
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toContainText('Uploaded to the server');
  await page.locator('#export-name').fill(`auth-expired-${Date.now()}`);
  await page.locator('#export-create').click();
  await expect(page.locator('#export-upload')).toBeEnabled();
  await context.clearCookies();
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toContainText('session has expired');
  await expect(page.locator('[data-banner="session"]')).toBeVisible();
});

test('8. the file list behind the proxy: works with a session, banner when it expired', async ({ page, context }) => {
  await signIn(page);
  await waitForServiceWorker(page);
  await page.locator('#empty-browse').click();
  await expect(page.locator('#files-status')).not.toHaveText('Loading…');
  const name = `auth-delete-${Date.now()}.pdf`;
  await page.evaluate((n) => fetch(`upload/${n}`, { method: 'PUT', body: 'x' }), name);
  await page.locator('#files-refresh').click();
  const row = page.locator('#files li', { hasText: name });
  await expect(row).toBeVisible();
  await context.clearCookies();
  await row.getByRole('button', { name: 'Delete' }).click();
  await page.locator('#confirm-dialog [value="ok"]').click();
  await expect(page.locator('#toast')).toContainText('session has expired');
  await expect(row).toBeVisible();
  await page.locator('#files-refresh').click();
  await expect(page.locator('#files-status')).toHaveText('Your session has expired.');
  await expect(page.locator('[data-banner="session"]')).toBeVisible();
});

test.describe(() => {
  // No service worker: the route below must see the worker's request for opencv.js.
  test.use({ serviceWorkers: 'block', allowedErrors: /Failed to load resource|CORS policy|Failed to fetch|detector\.unavailable|importScripts|NetworkError/ });

  test('9. session expired before the scanner loads: unavailable + session banner, no crash', async ({ page, context }) => {
    await context.route('**/vendor/opencv.js', async (route) => {
      await context.clearCookies(); // the session ends just now
      await route.continue();
    });
    await signIn(page);
    await expect(page.locator('html[data-scanner="unavailable"]')).toBeAttached({ timeout: 30000 });
    await expect(page.locator('[data-banner="session"]')).toBeVisible();
    await expect(page.locator('#toast')).toContainText('Scanner unavailable');
    await expect(page.locator('[data-screen="home"]')).toBeVisible();
  });
});
