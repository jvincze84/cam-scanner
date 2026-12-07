import { statSync } from 'node:fs';
import { test, expect, openApp, importImages, waitForServiceWorker, cacheEntries } from './helpers.js';

// The Drive copy (SPEC §7.3) is off in the e2e containers: drive/status.json and the two actions are
// answered by the test, the way the server would. The script itself is tested by `tests/run.sh drive`.
test.use({ allowedErrors: /Failed to load resource/, serviceWorkers: 'block' });

async function createPdf(page, name) {
  await openApp(page);
  await importImages(page, 'portrait.png', 'portrait.png');
  await page.locator('#home-export').click();
  await page.locator('#export-name').fill(name);
  await page.locator('#export-create').click();
  await expect(page.locator('#export-upload')).toBeEnabled();
}

const configured = (page, on = true) => page.route('**/drive/status.json', (route) => route.fulfill({ json: { configured: on } }));
const log = (...lines) => lines.join('\n') + '\n';
// The server's job protocol: POST starts a job (answers its id), the log is polled as a text file.
const job = (page, _unused, ...lines) => page.route('**/drive/log/job1.txt', (route) => route.fulfill({ contentType: 'text/plain', body: log(...lines) }));

test('without the Drive copy there is no Google Drive button', async ({ page }, info) => {
  await createPdf(page, `nodrive-${info.project.name}-${Date.now()}`);
  await expect(page.locator('#export-upload')).toBeVisible({ timeout: 30000 }); // PDF ready
  await expect(page.locator('#export-drive')).toBeHidden();
  await page.locator('#export-close').click();
  await page.locator('#menu-button').click();
  const answered = page.waitForResponse('**/drive/status.json');
  await page.locator('#menu-uploads').click();
  await answered; // the screen knows by now that there is no Drive copy
  await expect(page.locator('#files-sync')).toBeHidden();
});

test('"not configured" shows no button either', async ({ page }, info) => {
  await configured(page, false);
  await createPdf(page, `unconfigured-${info.project.name}-${Date.now()}`);
  await expect(page.locator('#export-upload')).toBeVisible({ timeout: 30000 });
  await expect(page.locator('#export-drive')).toBeHidden();
});

test('Save to Google Drive: uploads this one PDF, copies it, shows the log', async ({ page }, info) => {
  const base = `Drive ${info.project.name} ${Date.now()}`;
  await configured(page);
  let copied = null;
  await page.route('**/drive/copy?*', (route) => {
    copied = { method: route.request().method(), name: new URL(route.request().url()).searchParams.get('name') };
    route.fulfill({ json: { id: 'job1' } });
  });
  await job(page, null, 'Copying x to Google Drive…', 'INFO  : x.pdf: Copied (new)', '::done ok');
  let puts = 0;
  page.on('request', (r) => r.method() === 'PUT' && puts++);

  await createPdf(page, base);
  await expect(page.locator('#export-log')).toBeHidden();
  await page.locator('#export-drive').click();
  await expect(page.locator('#export-status')).toHaveText(`Saved to Google Drive as ${base}.pdf`, { timeout: 15000 });
  await expect(page.locator('#export-log')).toBeVisible();
  const text = await page.locator('#export-log').innerText();
  expect(text).toContain(`Uploading ${base}.pdf and ${base}.zip to the server…`);
  expect(text).toContain(`On the server as ${base}.pdf and ${base}.zip.`);
  expect(text).toContain('INFO  : x.pdf: Copied (new)');
  expect(text).not.toContain('::done');
  expect(copied).toEqual({ method: 'POST', name: `${base}.pdf` });
  expect(puts).toBe(2); // the PDF and its editable copy
  await expect(page.locator('#export-upload')).toBeDisabled(); // it is on the server now
  await expect(page.locator('#export-drive')).toBeDisabled();

  await page.locator('#export-name').fill(`${base}.pdf`); // any option change -> new PDF, log gone
  await expect(page.locator('#export-log')).toBeHidden();
});

test('after Upload, Save to Google Drive does not upload again', async ({ page }, info) => {
  const base = `Drive2 ${info.project.name} ${Date.now()}`;
  await configured(page);
  await page.route('**/drive/copy?*', (route) => route.fulfill({ json: { id: 'job1' } }));
  await job(page, null, '::done ok');
  let puts = 0;
  page.on('request', (r) => r.method() === 'PUT' && puts++);
  await createPdf(page, base);
  await page.locator('#export-upload').click();
  await expect(page.locator('#export-status')).toHaveText(`Uploaded to the server as ${base}.pdf (editable copy: ${base}.zip)`);
  await page.locator('#export-drive').click();
  await expect(page.locator('#export-status')).toHaveText(`Saved to Google Drive as ${base}.pdf`, { timeout: 15000 });
  expect(puts).toBe(2); // the PDF and its editable copy
});

test('a refused request (400) is reported with its reason', async ({ page }, info) => {
  await configured(page);
  await page.route('**/drive/copy?*', (route) => route.fulfill({ status: 400, json: { error: 'bad file name' } }));
  await createPdf(page, `Drive5 ${info.project.name} ${Date.now()}`);
  await page.locator('#export-drive').click();
  await expect(page.locator('#export-status')).toContainText('the copy to Google Drive failed: bad file name', { timeout: 15000 });
});

test('a failed Drive copy is reported with the log and can be retried', async ({ page }, info) => {
  const base = `Drive3 ${info.project.name} ${Date.now()}`;
  await configured(page);
  await page.route('**/drive/copy?*', (route) => route.fulfill({ json: { id: 'job1' } }));
  await job(page, null, 'ERROR : token expired', '::done error rclone failed (exit 1)');
  await createPdf(page, base);
  await page.locator('#export-drive').click();
  await expect(page.locator('#export-status')).toContainText('the copy to Google Drive failed: rclone failed (exit 1)', { timeout: 15000 });
  await expect(page.locator('#export-log')).toContainText('ERROR : token expired');
  await expect(page.locator('#export-drive')).toBeEnabled();
  await expect(page.locator('#export-upload')).toBeDisabled(); // the PDF is on the server
});

test('a log that cannot be fetched counts as a lost connection', async ({ page }, info) => {
  await configured(page);
  await page.route('**/drive/copy?*', (route) => route.fulfill({ json: { id: 'job1' } }));
  await page.route('**/drive/log/job1.txt', (route) => route.fulfill({ status: 404 }));
  await createPdf(page, `Drive4 ${info.project.name} ${Date.now()}`);
  await page.locator('#export-drive').click();
  await expect(page.locator('#export-status')).toContainText('the connection was lost', { timeout: 15000 });
});

test('Browse uploaded: copy all to Google Drive, with the log', async ({ page }) => {
  await configured(page);
  let request = null;
  await page.route('**/drive/sync', async (route) => {
    request = route.request().method();
    await route.fulfill({ json: { id: 'job1' } });
  });
  await job(page, null, 'Copying the uploaded PDFs…', 'INFO  : a.pdf: Copied (new)', '::done ok');
  await openApp(page);
  await page.locator('#empty-browse').click();
  await expect(page.locator('#files-drive')).toBeVisible();
  await expect(page.locator('#files-log')).toBeHidden();
  await page.locator('#files-sync').click();
  await expect(page.locator('#files-sync-status')).toHaveText('Everything on the server is on Google Drive now.');
  await expect(page.locator('#files-log')).toContainText('INFO  : a.pdf: Copied (new)');
  await expect(page.locator('#files-sync')).toBeEnabled();
  expect(request).toBe('POST');
});

test('Browse uploaded: a failed copy of everything is reported', async ({ page }) => {
  await configured(page);
  await page.route('**/drive/sync', (route) => route.fulfill({ json: { id: 'job1' } }));
  await job(page, null, 'ERROR : quota', '::done error rclone failed (exit 1)');
  await openApp(page);
  await page.locator('#empty-browse').click();
  await page.locator('#files-sync').click();
  await expect(page.locator('#files-sync-status')).toHaveText('The copy to Google Drive failed: rclone failed (exit 1).');
  await expect(page.locator('#files-log')).toContainText('ERROR : quota');
});

test.describe(() => {
  test.use({ serviceWorkers: 'allow' });

  // The service worker answers app files cache-first: the status must never end up there,
  // or the first answer ("not configured") would stay for ever.
  test('the service worker never caches drive/status.json @chromium', async ({ page }, info) => {
    await openApp(page);
    await waitForServiceWorker(page);
    await page.reload();
    await page.evaluate(() => fetch('drive/status.json').then((r) => r.text()));
    await createPdf(page, `swdrive-${info.project.name}-${Date.now()}`);
    expect((await cacheEntries(page)).filter((e) => e.url.startsWith('/drive/'))).toEqual([]);
  });
});
