import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { test, expect, openApp, importImages, waitForServiceWorker, cacheEntries, pagesReady } from './helpers.js';

// The app container's upload volume, mounted read-only into the test container.
const stored = async (name) => (await PDFDocument.load(await readFile(`/uploads/${name}`))).getPageCount();
// The editable copy (SPEC §7.4): a ZIP with document.json; returns its page list.
async function storedCopy(name) {
  const bytes = await readFile(`/uploads/${name}`);
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  const text = bytes.toString('latin1');
  const start = text.indexOf('{\n  "format"');
  return JSON.parse(text.slice(start, text.indexOf('\n}', start) + 2)).pages;
}
const uploaded = (name) => `Uploaded to the server as ${name}.pdf (editable copy: ${name}.zip)`;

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

  test('upload stores the PDF and its editable copy on the server and never overwrites', async ({ page }, info) => {
    const base = `Számla ${info.project.name} #1 ${Date.now()}`;
    await createPdf(page, base);
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toHaveText(uploaded(base));
    await expect(page.locator('#export-upload')).toBeDisabled();
    expect(await stored(`${base}.pdf`)).toBe(2);
    expect((await storedCopy(`${base}.zip`)).map((p) => p.file)).toEqual(['page-001.jpg', 'page-002.jpg']);

    await page.locator('#export-name').fill(`${base}.pdf`); // any option change -> new PDF
    await page.locator('#export-create').click();
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toHaveText(uploaded(`${base}-2`));
    expect(await stored(`${base}-2.pdf`)).toBe(2);
    expect(await storedCopy(`${base}-2.zip`)).toHaveLength(2);
  });

  test('a left-over ZIP of the same name moves both files to the next number', async ({ page }, info) => {
    const base = `leftover ${info.project.name} ${Date.now()}`;
    await openApp(page);
    await page.evaluate((n) => fetch(`upload/${encodeURIComponent(n)}`, { method: 'PUT', body: 'old' }), `${base}.zip`);
    await importImages(page, 'portrait.png');
    await page.locator('#home-export').click();
    await page.locator('#export-name').fill(base);
    await page.locator('#export-create').click();
    await page.locator('#export-upload').click();
    await expect(page.locator('#export-status')).toHaveText(uploaded(`${base}-2`));
    await expect(readFile(`/uploads/${base}.pdf`)).rejects.toThrow('ENOENT'); // stored, then removed again
    expect(await readFile(`/uploads/${base}.zip`, 'utf8')).toBe('old');
    expect(await storedCopy(`${base}-2.zip`)).toHaveLength(1);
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
  await expect(page.locator('#export-status')).toHaveText(uploaded(name), { timeout: 30000 });
  await expect(bar).toBeHidden();
});

test('the upload location: list, read, add and delete PDF and ZIP files, nothing else @chromium', async ({ request }, info) => {
  const zip = `upload/api-${info.project.name}-${Date.now()}.zip`;
  expect((await request.put(zip, { data: 'PK' })).status()).toBe(201);
  expect((await request.put(zip, { data: 'PK2' })).status()).toBe(409);
  expect((await request.get(zip)).headers()).toMatchObject({ 'content-type': 'application/zip', 'cache-control': 'no-store' });
  expect((await request.delete(zip)).status()).toBe(204);
  const name = `upload/api-${info.project.name}-${Date.now()}.pdf`;
  expect((await request.put(name, { data: 'x' })).status()).toBe(201);
  expect((await request.put(name, { data: 'y' })).status()).toBe(409);
  const file = await request.get(name);
  expect(await file.text()).toBe('x');
  expect(file.headers()).toMatchObject({ 'content-type': 'application/pdf', 'content-disposition': 'attachment', 'cache-control': 'no-store' });
  const listing = await (await request.get('upload/')).json();
  expect(listing.map((e) => `upload/${e.name}`)).toContain(name);
  for (const bad of ['upload/a.html', 'upload/a.jpg', 'upload/.hidden.pdf', 'upload/.hidden.zip', 'upload/sub/a.pdf', 'upload/..%2Fa.pdf', 'js/a.pdf', 'upload/']) {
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

test('Import the editable copy: the document comes back with its pages, rotation, filter and name', async ({ page }, info) => {
  const base = `Reimport ${info.project.name} ${Date.now()}`;
  await createPdf(page, base); // two pages
  await page.locator('#export-close').click();
  const state = () => page.evaluate(async () => {
    const { store } = await import(new URL('js/store.js', location.href).href);
    return store.getPages().map((p) => ({ rotation: p.rotation, filter: p.filter, corners: p.corners }));
  });
  await page.locator('#grid .tile[data-page-id]').nth(1).click();
  await page.locator('#rotate-right').click();
  await page.locator('#preview[data-rotation="90"]').waitFor();
  await page.goBack();
  await pagesReady(page);
  const before = await state();
  expect(before[1].rotation).toBe(90);
  await page.locator('#home-export').click();
  await page.locator('#export-name').fill(base);
  await page.locator('#export-create').click();
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toHaveText(uploaded(base));
  await page.locator('#export-close').click();

  await page.locator('#menu-button').click();
  await page.locator('#menu-uploads').click();
  const row = page.locator('#files li', { hasText: `${base}.pdf` });
  await expect(row).toContainText('editable');
  await row.getByRole('button', { name: 'Import' }).click();
  // There are pages: ask first. Cancel keeps everything.
  await expect(page.locator('#confirm-dialog')).toContainText(`Discard the 2 pages you have now and import ${base}.zip?`);
  await page.locator('#confirm-dialog [value="cancel"]').click();
  await expect(page.locator('[data-screen="uploads"]')).toBeVisible();
  await row.getByRole('button', { name: 'Import' }).click();
  await page.locator('#confirm-dialog [value="ok"]').click();

  await expect(page.locator('[data-screen="home"]')).toBeVisible();
  await expect(page.locator('#toast')).toContainText(`${base}.zip: 2 pages imported`);
  await expect(page.locator('#grid .tile[data-page-id]')).toHaveCount(2);
  await expect(page.locator('#doc-name')).toHaveText(base);
  await pagesReady(page);
  expect(await state()).toEqual(before);
  await page.locator('#home-export').click();
  await expect(page.locator('#export-name')).toHaveValue(`${base}.pdf`);
});

test('Import shows a progress bar while the copy downloads and the pages are prepared @chromium', async ({ page, context }, info) => {
  const base = `Import progress ${info.project.name} ${Date.now()}`;
  await createPdf(page, base);
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toHaveText(uploaded(base));
  await page.locator('#export-close').click();
  await page.locator('#menu-button').click();
  await page.locator('#menu-uploads').click();
  const row = page.locator('#files li', { hasText: `${base}.pdf` });
  await expect(row).toContainText('editable');

  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 30 * 1024, uploadThroughput: -1 });
  await row.getByRole('button', { name: 'Import' }).click();
  await page.locator('#confirm-dialog [value="ok"]').click();
  const bar = row.locator('progress');
  await expect(bar).toBeVisible();
  await expect(row.locator('.file-progress-text')).toContainText(/Downloading… \d+ % of \d+ KB/);
  await expect.poll(() => bar.evaluate((b) => b.value), { timeout: 15000 }).toBeGreaterThan(0.1);
  expect(await bar.evaluate((b) => b.value)).toBeLessThan(0.7); // the download is 70 % of the bar
  await expect(row.getByRole('button', { name: 'Loading…' })).toBeDisabled();
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await expect(page.locator('#toast')).toContainText(`${base}.zip: 2 pages imported`, { timeout: 30000 });
  await expect(page.locator('#grid .tile[data-page-id]')).toHaveCount(2);
});

test.describe(() => {
  test.use({ allowedErrors: /Failed to load resource/ });

  test('a ZIP that is not an editable copy is refused and the current pages stay', async ({ page }, info) => {
    const name = `foreign ${info.project.name} ${Date.now()}.zip`;
    await openApp(page);
    await page.evaluate((n) => fetch(`upload/${encodeURIComponent(n)}`, { method: 'PUT', body: 'not a zip file at all, really not' }), name);
    await importImages(page, 'portrait.png');
    await page.locator('#menu-button').click();
    await page.locator('#menu-uploads').click();
    const row = page.locator('#files li', { hasText: name });
    await expect(row.getByRole('button', { name: 'Download' })).toHaveCount(0); // a ZIP alone: Import and Delete
    await row.getByRole('button', { name: 'Import' }).click();
    await page.locator('#confirm-dialog [value="ok"]').click();
    await expect(page.locator('#toast')).toContainText('This file cannot be imported: not a zip file.');
    await page.goBack();
    await expect(page.locator('#grid .tile[data-page-id]')).toHaveCount(1);
  });
});

test('deleting a document removes its PDF and its editable copy', async ({ page }, info) => {
  const base = `delete both ${info.project.name} ${Date.now()}`;
  await openApp(page);
  for (const ext of ['pdf', 'zip']) await page.evaluate((n) => fetch(`upload/${encodeURIComponent(n)}`, { method: 'PUT', body: 'x' }), `${base}.${ext}`);
  await page.locator('#empty-browse').click();
  const row = page.locator('#files li', { hasText: base });
  await expect(row).toHaveCount(1);
  await row.getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('#confirm-dialog')).toContainText(`Delete ${base}.pdf and its editable copy ${base}.zip`);
  await page.locator('#confirm-dialog [value="ok"]').click();
  await expect(row).toHaveCount(0);
  for (const ext of ['pdf', 'zip']) await expect(readFile(`/uploads/${base}.${ext}`)).rejects.toThrow('ENOENT');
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
