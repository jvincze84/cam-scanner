// Named app states for screenshots / reproducing user reports: tests/run.sh shot <name>
import { openApp, importImages, tiles, shoot, openCamera } from './helpers.js';

async function withPages(page) {
  await openApp(page);
  await importImages(page, 'portrait.png', 'exif6.jpg', 'portrait.png');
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

const call = (page, fn) => page.evaluate(async (name) => (await import(new URL('js/pwa.js', location.href).href))[name](), fn);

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
      for (const name of ['2026-12-04_18-45-39.pdf', 'A rather long file name of an invoice from the electricity company.pdf']) {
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
};
