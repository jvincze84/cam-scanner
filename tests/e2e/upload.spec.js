import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { test, expect, openApp, importImages } from './helpers.js';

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

test('the upload location only accepts new PDF files @chromium', async ({ request }, info) => {
  const name = `upload/api-${info.project.name}-${Date.now()}.pdf`;
  expect((await request.put(name, { data: 'x' })).status()).toBe(201);
  expect((await request.put(name, { data: 'y' })).status()).toBe(409);
  expect((await request.get(name)).ok()).toBe(false);
  expect((await request.delete(name)).ok()).toBe(false);
  for (const bad of ['upload/a.html', 'upload/.hidden.pdf', 'upload/sub/a.pdf', 'upload/..%2Fa.pdf', 'js/a.pdf', 'upload/']) {
    expect((await request.put(bad, { data: 'x' })).ok(), bad).toBe(false);
  }
  expect((await request.get('upload/')).ok()).toBe(false);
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
