// Named app states for screenshots / reproducing user reports: tests/run.sh shot <name>
import { openApp, importImages, tiles, shoot, openCamera, pagesReady } from './helpers.js';

async function withPages(page) {
  await openApp(page);
  await importImages(page, 'portrait.png', 'exif6.jpg', 'portrait.png');
  await pagesReady(page); // no spinners from the background processing
}

async function editorRotated(page) {
  await withPages(page);
  await tiles(page).nth(1).click();
  await page.locator('#rotate-right').click();
  await page.locator('#preview[data-rotation="90"]').waitFor();
}

async function exportDialog(page) {
  await withPages(page);
  await page.locator('#home-export').click();
}

// [P2] Pages that went through detection + warp.
async function scanned(page) {
  await openApp(page);
  await importImages(page, 'detect/easy-grey-portrait.jpg', 'detect/easy-wood-landscape.jpg', 'portrait.png');
  await pagesReady(page);
}

async function crop(page) {
  await scanned(page);
  await tiles(page).first().click();
  await page.locator('#crop:not([disabled])').click();
  await page.locator('#crop-stage[data-ready]').waitFor();
}

const call = (page, fn) => page.evaluate(async (name) => (await import(new URL('js/pwa.js', location.href).href))[name](), fn);

async function mockDrive(page, lines) {
  await page.route('**/drive/status.json', (route) => route.fulfill({ json: { configured: true } }));
  await page.route('**/drive/copy?*', (route) => route.fulfill({ json: { id: 'demo' } }));
  await page.route('**/drive/sync', (route) => route.fulfill({ json: { id: 'demo' } }));
  await page.route('**/drive/log/demo.txt', (route) => route.fulfill({ contentType: 'text/plain', body: lines.join('\n') + '\n' }));
}

export const scenarios = {
  empty: openApp,
  grid3: withPages,
  dragging: async (page) => {
    await withPages(page);
    const box = await tiles(page).first().boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.locator('.tile-ghost').waitFor();
    const target = await tiles(page).nth(1).boundingBox();
    await page.mouse.move(target.x + target.width / 2 + 25, target.y + target.height / 2 + 40, { steps: 5 });
  },
  menu: async (page) => {
    await withPages(page);
    await page.locator('#menu-button').click();
  },
  'editor-rotated': editorRotated,
  'delete-undo': async (page) => {
    await withPages(page);
    await tiles(page).first().click();
    await page.locator('#preview[data-rotation]').waitFor();
    await page.locator('#delete').click();
    await page.locator('#preview[data-rotation]').waitFor();
  },
  'export-dialog': exportDialog,
  uploads: async (page) => {
    await openApp(page);
    await page.evaluate(async () => {
      for (const name of ['2026-12-04_18-45-39.pdf', '2026-12-04_18-45-39.zip', 'A rather long file name of an invoice from the electricity company.pdf']) {
        await fetch(`upload/${encodeURIComponent(name)}`, { method: 'PUT', body: new Uint8Array(183000) });
      }
    });
    await page.locator('#empty-browse').click();
    await page.locator('#files li').first().waitFor();
  },
  'export-done': async (page) => {
    await exportDialog(page);
    await page.locator('#export-create').click();
    await page.locator('#export-download').waitFor();
  },
  'export-uploading': async (page) => {
    await exportDialog(page);
    await page.locator('#export-create').click();
    await page.locator('#export-upload:not([hidden])').waitFor();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 20 * 1024 });
    await page.locator('#export-upload').click();
    await page.waitForFunction(() => document.querySelector('#export-progress').value > 0.3, null, { timeout: 30000 });
  },
  // Google Drive copy (SPEC §7.3): the server side is answered by the scenario.
  'export-drive-log': async (page) => {
    await mockDrive(page, ['Uploading 2026-12-06_18-07-21.pdf and 2026-12-06_18-07-21.zip to the server…', 'On the server as 2026-12-06_18-07-21.pdf and 2026-12-06_18-07-21.zip.', 'Copying 2026-12-06_18-07-21.pdf to Google Drive…', 'INFO  : 2026-12-06_18-07-21.pdf: Copied (new)', 'INFO  :  753.5 KiB / 753.5 KiB, 100%, 753.5 KiB/s, ETA 0s', '::done ok']);
    await exportDialog(page);
    await page.locator('#export-create').click();
    await page.locator('#export-drive:not([hidden])').waitFor();
    await page.locator('#export-drive').click();
    await page.locator('#export-status', { hasText: 'Saved to Google Drive' }).waitFor();
  },
  'uploads-drive-log': async (page) => {
    await mockDrive(page, ['Copying the uploaded PDFs that are not on Google Drive yet…', 'INFO  : 2026-12-04_18-45-39.pdf: Copied (new)', 'INFO  : A rather long file name of an invoice from the electricity company.pdf: Copied (new)', 'INFO  :  366 KiB / 366 KiB, 100%, 183 KiB/s, ETA 0s', '::done ok']);
    await openApp(page);
    await page.evaluate(async () => {
      for (const name of ['2026-12-04_18-45-39.pdf', 'A rather long file name of an invoice from the electricity company.pdf']) {
        await fetch(`upload/${encodeURIComponent(name)}`, { method: 'PUT', body: new Uint8Array(183000) });
      }
    });
    await page.locator('#empty-browse').click();
    await page.locator('#files li').first().waitFor();
    await page.locator('#files-sync').click();
    await page.locator('#files-sync-status', { hasText: 'on Google Drive now' }).waitFor();
  },
  // Import of an editable copy on a slow connection: the progress inside the row (SPEC §7.4).
  'uploads-importing': async (page) => {
    await openApp(page);
    await page.evaluate(async () => {
      const { createZip } = await import(new URL('js/zip.js', location.href).href);
      const doc = { format: 'cam-scanner-document', version: 1, pages: [{ file: 'page-001.jpg' }] };
      const zip = await createZip([{ name: 'document.json', data: JSON.stringify(doc) }, { name: 'page-001.jpg', data: new Uint8Array(400000) }]);
      for (const [name, body] of [['2026-12-07_14-04-12.pdf', new Uint8Array(183000)], ['2026-12-07_14-04-12.zip', zip]]) {
        await fetch(`upload/${encodeURIComponent(name)}`, { method: 'PUT', body });
      }
    });
    await page.locator('#empty-browse').click();
    const row = page.locator('#files li', { hasText: '2026-12-07_14-04-12.pdf' });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: 40 * 1024, uploadThroughput: -1 });
    await row.getByRole('button', { name: 'Import' }).click();
    await page.waitForFunction(() => document.querySelector('#files progress')?.value > 0.25, null, { timeout: 30000 });
  },
  camera: async (page) => {
    await openApp(page);
    await shoot(page, 2);
    await openCamera(page);
    await page.locator('#shutter').click();
    await page.locator('#camera-thumb:not(.busy) img[src]').waitFor();
    await page.waitForTimeout(400); // flash animation
  },
  'camera-denied': async (page) => {
    await page.addInitScript(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    });
    await openApp(page);
    await page.locator('#home-scan').click();
    await page.locator('#camera-system').waitFor();
  },
  diagnostics: async (page) => {
    await openApp(page);
    await page.locator('#menu-button').click();
    await page.locator('#menu-diagnostics').click();
    await page.locator('#diag-content h2').first().waitFor();
  },
  'session-expired': async (page) => {
    await withPages(page);
    await call(page, 'showSessionBanner');
  },
  'unsaved-warning': async (page) => {
    await withPages(page);
    await call(page, 'showSessionBanner');
    await page.locator('[data-banner="session"] button').first().click();
  },
  'update-available': async (page) => {
    await openApp(page);
    await call(page, 'showUpdateBanner');
  },
  scanned,
  crop,
  'crop-invalid': async (page) => {
    await crop(page);
    // Drag TL past TR and keep the finger down: red outline, loupe, Apply disabled.
    const tl = await page.locator('.crop-handle[data-corner="0"]').boundingBox();
    const tr = await page.locator('.crop-handle[data-corner="1"]').boundingBox();
    await page.mouse.move(tl.x + tl.width / 2, tl.y + tl.height / 2);
    await page.mouse.down();
    await page.mouse.move(tr.x + 60, tr.y + 120, { steps: 6 });
    await page.locator('#loupe').waitFor();
  },
  'camera-overlay': async (page) => {
    await openApp(page);
    await page.locator('html[data-scanner="ready"]').waitFor({ state: 'attached', timeout: 30000 });
    await page.evaluate(() => localStorage.setItem('liveOutline', '1')); // off by default
    await openCamera(page);
    await page.locator('#camera-overlay:not([hidden])').waitFor({ state: 'attached' });
    await page.waitForTimeout(600); // smoothing settles
  },
  'grid-processing': async (page) => {
    await scanned(page);
    await page.evaluate(async () => {
      const { store } = await import(new URL('js/store.js', location.href).href);
      const [a, b, c] = store.doc.pageIds;
      store.updatePage(a, { status: 'processing' });
      store.updatePage(b, { status: 'error' });
      if (c) store.updatePage(c, { blurry: true });
    });
  },
  'editor-blurry': async (page) => {
    await scanned(page);
    await page.evaluate(async () => {
      const { store } = await import(new URL('js/store.js', location.href).href);
      store.updatePage(store.doc.pageIds[0], { blurry: true });
    });
    await tiles(page).first().click();
    await page.locator('#preview[data-rotation]').waitFor();
  },
  'editor-filter': async (page) => {
    await openApp(page);
    await importImages(page, 'detect/hard-shadow.jpg');
    await pagesReady(page);
    await tiles(page).first().click();
    await page.locator('#preview[data-rotation]').waitFor();
  },
  'camera-hold': async (page) => {
    await openApp(page);
    await page.evaluate(() => {
      if (window.ImageCapture) ImageCapture.prototype.takePhoto = () => new Promise(() => {}); // never done
    });
    await openCamera(page);
    await page.locator('#shutter').click();
    await page.locator('#camera-hold:not([hidden])').waitFor();
  },
  'editor-processing': async (page) => {
    await scanned(page);
    await tiles(page).nth(1).click();
    await page.locator('#preview[data-rotation]').waitFor();
    await page.evaluate(async () => {
      const { store } = await import(new URL('js/store.js', location.href).href);
      store.updatePage(store.doc.pageIds[1], { status: 'processing' });
    });
  },
  settings: async (page) => {
    await openApp(page);
    await page.locator('html[data-scanner="ready"]').waitFor({ state: 'attached', timeout: 30000 });
    await page.locator('#menu-button').click();
    await page.locator('#menu-settings').click();
    await page.locator('#settings-dialog[open]').waitFor();
  },
};
