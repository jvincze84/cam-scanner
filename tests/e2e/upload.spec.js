import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { test, expect, openApp, importImages, waitForServiceWorker, cacheEntries } from './helpers.js';

// The app container's upload volume, mounted read-only into the test container.
const stored = async (name) => (await PDFDocument.load(await readFile(`/uploads/${name}`))).getPageCount();

async function createPdf(page, name) {
  await openApp(page);
  await importImages(page, 'portrait.png', 'portrait.png');
  await page.locator('#home-export').click();
  await page.locator('#export-name').fill(name);
  await page.locator('#export-create').click();
  await expect(page.locator('#export-upload')).toBeEnabled();
}

test.describe(() => {
  // The browser logs the expected 409 of a taken name.
  test.use({ allowedErrors: /status of 409/ });

  test('upload stores the PDF on the server and never overwrites', async ({ page }, info) => {
    const base = `Számla ${info.project.name} #1 ${Date.now()}`;
    await createPdf(page, base);
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toHaveText(`Uploaded to the server as ${base}.pdf`);
    await expect(page.locator('#export-upload')).toBeDisabled();
    expect(await stored(`${base}.pdf`)).toBe(2);

    await page.locator('#export-name').fill(`${base}.pdf`); // any option change -> new PDF
    await page.locator('#export-create').click();
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toHaveText(`Uploaded to the server as ${base}-2.pdf`);
    expect(await stored(`${base}-2.pdf`)).toBe(2);
  });
});

test('upload shows a progress bar on a slow connection @chromium', async ({ page, context }, info) => {
  const name = `progress-${info.project.name}-${Date.now()}`;
  await createPdf(page, name);
  await expect(page.locator('#export-status')).toContainText(/KB|MB/, { timeout: 30000 }); // PDF ready
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  // ~40 KB/s: the PDF of two pages takes a few seconds.
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 40 * 1024 });
  await page.locator('#export-upload').click();
  const bar = page.locator('#export-progress');
  await expect(bar).toBeVisible();
  await expect.poll(() => bar.evaluate((b) => b.value), { timeout: 15000 }).toBeGreaterThan(0.2);
  expect(await bar.evaluate((b) => b.value)).toBeLessThan(1);
  await expect(page.locator('#export-status')).toContainText(/Uploading… \d+ % of/);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await expect(page.locator('#export-status')).toHaveText(`Uploaded to the server as ${name}.pdf`, { timeout: 30000 });
  await expect(bar).toBeHidden();
});

test('the upload location: list, read, add and delete PDF files, nothing else @chromium', async ({ request }, info) => {
  const name = `upload/api-${info.project.name}-${Date.now()}.pdf`;
  expect((await request.put(name, { data: 'x' })).status()).toBe(201);
  expect((await request.put(name, { data: 'y' })).status()).toBe(409);
  const file = await request.get(name);
  expect(await file.text()).toBe('x');
  expect(file.headers()).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment', 'cache-control': 'no-store' });
  const listing = await (await request.get('upload/')).json();
  expect(listing.map((e) => `upload/${e.name}`)).toContain(name);
  for (const bad of ['upload/a.html', 'upload/.hidden.pdf', 'upload/sub/a.pdf', 'upload/..%2Fa.pdf', 'js/a.pdf', 'upload/']) {
    expect((await request.put(bad, { data: 'x' })).ok(), bad).toBe(false);
  }
  for (const bad of ['upload/', 'upload/sub/a.pdf', 'js/main.js', 'index.html']) {
    expect((await request.delete(bad)).ok(), bad).toBe(false);
  }
  expect((await request.delete(name)).status()).toBe(204);
  expect((await request.get(name)).status()).toBe(404);
  expect((await request.delete(name)).status()).toBe(404);
});

test.describe(() => {
  // page.route does not see requests of a service-worker controlled page in every engine.
  test.use({ allowedErrors: /Failed to load resource/, serviceWorkers: 'block' });

  test('a server error is reported and can be retried', async ({ page }) => {
    await page.route('**/upload/**', (route) => route.fulfill({ status: 500 }));
    await createPdf(page, 'failing');
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toContainText('refused the file (500)');
    await expect(page.locator('#export-upload')).toBeEnabled();
  });
});

test('browse the uploaded files and download one', async ({ page }, info) => {
  const base = `Browse ${info.project.name} #2 ${Date.now()}`;
  await createPdf(page, base);
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toContainText('Uploaded to the server');
  await page.locator('#export-close').click();

  await page.locator('#menu-button').click();
  await page.locator('#menu-uploads').click();
  const row = page.locator('#files li', { hasText: base });
  await expect(row).toContainText('KB');
  const [download] = await Promise.all([page.waitForEvent('download'), row.getByRole('button', { name: 'Download' }).click()]);
  expect(download.suggestedFilename()).toBe(`${base}.pdf`);
  expect((await PDFDocument.load(await readFile(await download.path()))).getPageCount()).toBe(2);
  await page.goBack();
  await expect(page.locator('#grid .tile[data-page-id]')).toHaveCount(2);
});

test('delete an uploaded file, only after confirmation', async ({ page }, info) => {
  const name = `delete ${info.project.name} #3 ${Date.now()}.pdf`;
  await openApp(page);
  await page.evaluate((n) => fetch(`upload/${encodeURIComponent(n)}`, { method: 'PUT', body: 'x' }), name);
  await page.locator('#empty-browse').click();
  const row = page.locator('#files li', { hasText: name });
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('#confirm-dialog')).toContainText(name);
  await page.locator('#confirm-dialog [value="cancel"]').click();
  await expect(row).toBeVisible();
  expect(await readFile(`/uploads/${name}`, 'utf8')).toBe('x');

  await row.getByRole('button', { name: 'Delete' }).click();
  await page.locator('#confirm-dialog [value="ok"]').click();
  await expect(row).toHaveCount(0);
  await expect(readFile(`/uploads/${name}`)).rejects.toThrow('ENOENT');
});

test('the file list is never cached by the service worker @chromium', async ({ page }) => {
  await openApp(page);
  await waitForServiceWorker(page);
  const name = `cache-${Date.now()}.pdf`;
  await page.locator('#empty-browse').click();
  await expect(page.locator('#files-status')).not.toHaveText('Loading…');
  await page.evaluate((n) => fetch(`upload/${n}`, { method: 'PUT', body: 'x' }), name);
  await page.locator('#files-refresh').click();
  await expect(page.locator('#files li', { hasText: name })).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#files li', { hasText: name }).getByRole('button', { name: 'Download' }).click()]);
  expect(download.suggestedFilename()).toBe(name);
  expect((await cacheEntries(page)).filter((e) => e.url.startsWith('/upload/'))).toEqual([]);
});

test.describe(() => {
  test.use({ allowedErrors: /Failed to load resource/, serviceWorkers: 'block' });

  test('empty list and server error', async ({ page }) => {
    let status = 200;
    await page.route('**/upload/', (route) => route.fulfill({ status, contentType: 'application/json', body: '[]' }));
    await openApp(page);
    await page.locator('#empty-browse').click();
    await expect(page.locator('#files-status')).toHaveText('Nothing has been uploaded yet.');
    status = 500;
    await page.locator('#files-refresh').click();
    await expect(page.locator('#files-status')).toHaveText('The server returned an error.');
  });
});
