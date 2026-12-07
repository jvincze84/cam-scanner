import { test, expect, openApp, tiles, pageIds, thumbSize, openCamera, shoot, importImages, exportPdf, fixture, disableAutoCrop } from './helpers.js';

const A4 = [595.28, 841.89];

// Phase 1 behaviour; automatic cropping is covered by scanner.spec.js.
test.beforeEach(async ({ page }) => {
  await disableAutoCrop(page);
  await openApp(page);
});

test('several photos in a row become pages @camera', async ({ page }) => {
  await shoot(page, 3);
  await expect(tiles(page)).toHaveCount(3);
  const size = await thumbSize(tiles(page).first());
  expect(size.width).toBeGreaterThan(size.height); // the fake camera is landscape
});

test('rotate, reorder, delete with undo @camera', async ({ page }) => {
  await shoot(page, 3);
  const ids = await pageIds(page);

  await tiles(page).nth(1).click();
  await expect(page.locator('#page-title')).toHaveText('Page 2 / 3');
  await page.locator('#rotate-right').click();
  await expect(page.locator('#preview')).toHaveAttribute('data-rotation', '90');
  await page.goBack();
  await expect.poll(async () => {
    const s = await thumbSize(tiles(page).nth(1));
    return s.height > s.width;
  }).toBe(true);

  await tiles(page).nth(2).click();
  await page.locator('#move-back').click();
  await page.locator('#move-back').click();
  await expect(page.locator('#page-title')).toHaveText('Page 1 / 3');
  await expect(page.locator('#move-back')).toBeDisabled();
  await page.locator('#page-back').click();
  expect(await pageIds(page)).toEqual([ids[2], ids[0], ids[1]]);

  await tiles(page).first().click();
  await page.locator('#delete').click();
  await expect(page.locator('#page-title')).toHaveText('Page 1 / 2');
  await page.locator('#toast .toast-action').click();
  await expect(page.locator('#page-title')).toHaveText('Page 1 / 3');
  await page.locator('#delete').click();
  await expect(page.locator('#toast')).toBeHidden({ timeout: 8000 });
  await page.locator('#page-back').click();
  await expect(tiles(page)).toHaveCount(2);
});

test('deleting the last page returns to the empty document', async ({ page }) => {
  await importImages(page, 'portrait.png');
  await tiles(page).first().click();
  await page.locator('#delete').click();
  await expect(page.locator('#empty')).toBeVisible();
  await page.locator('#toast .toast-action').click();
  await expect(tiles(page)).toHaveCount(1);
});

test('swiping the preview goes to the next / previous page', async ({ page }) => {
  await importImages(page, 'portrait.png', 'exif6.jpg', 'portrait.png');
  await tiles(page).first().click();
  const title = page.locator('#page-title');
  await expect(title).toHaveText('Page 1 / 3');
  const box = await page.locator('[data-screen="page"] .preview-box').boundingBox();
  const y = box.y + box.height / 2;
  const swipe = async (from, to, dy = 0) => {
    await page.mouse.move(box.x + box.width * from, y);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * to, y + dy, { steps: 8 });
    await page.mouse.up();
  };
  await swipe(0.5, 0.55); // a short drag (20 px) is not a swipe
  await expect(title).toHaveText('Page 1 / 3');
  await swipe(0.6, 0.65, 150); // mostly vertical: ignored
  await expect(title).toHaveText('Page 1 / 3');
  await swipe(0.3, 0.9); // right: no previous page, stays
  await expect(title).toHaveText('Page 1 / 3');
  await swipe(0.9, 0.2); // left: next
  await expect(title).toHaveText('Page 2 / 3');
  await swipe(0.9, 0.2);
  await expect(title).toHaveText('Page 3 / 3');
  await swipe(0.9, 0.2); // last page: stays
  await expect(title).toHaveText('Page 3 / 3');
  await swipe(0.2, 0.9); // right: previous
  await expect(title).toHaveText('Page 2 / 3');
  expect(await page.locator('#preview').evaluate((img) => img.style.translate)).toBe('');
});

test('a real touch swipe changes the page @chromium', async ({ page, context }) => {
  await importImages(page, 'portrait.png', 'portrait.png');
  await tiles(page).first().click();
  await expect(page.locator('#page-title')).toHaveText('Page 1 / 2');
  const box = await page.locator('[data-screen="page"] .preview-box').boundingBox();
  const cdp = await context.newCDPSession(page);
  const y = box.y + box.height / 2;
  const touch = (type, x) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', box.x + box.width * 0.85);
  for (let i = 1; i <= 10; i++) await touch('touchMove', box.x + box.width * (0.85 - i * 0.06));
  await touch('touchEnd');
  await expect(page.locator('#page-title')).toHaveText('Page 2 / 2');
});

test('export A4: page count, size and orientation', async ({ page }) => {
  await importImages(page, 'portrait.png', 'portrait.png');
  await tiles(page).nth(1).click();
  await page.locator('#rotate-left').click();
  await expect(page.locator('#preview')).toHaveAttribute('data-rotation', '270');
  await page.locator('#page-back').click();

  const { name, sizes, pdf } = await exportPdf(page);
  expect(name).toMatch(/^\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.pdf$/);
  expect(sizes).toHaveLength(2);
  expect(sizes[0].width).toBeCloseTo(A4[0], 1);
  expect(sizes[0].height).toBeCloseTo(A4[1], 1);
  expect(sizes[1].width).toBeCloseTo(A4[1], 1);
  expect(sizes[1].height).toBeCloseTo(A4[0], 1);
  expect(pdf.getCreator()).toBe('Cam Scanner PWA');
});

test('export fit to image keeps the image aspect', async ({ page }) => {
  await importImages(page, 'portrait.png');
  const { sizes } = await exportPdf(page, { pageSize: 'fit' });
  expect(sizes[0].height).toBeCloseTo(A4[1], 1);
  expect(sizes[0].width / sizes[0].height).toBeCloseTo(800 / 1200, 2);
});

test('share is offered when supported and needs its own tap', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.canShare = () => true;
    navigator.share = async ({ files, title }) => (window.shared = { name: files[0].name, type: files[0].type, title });
  });
  await openApp(page);
  await importImages(page, 'portrait.png');
  await page.locator('#home-export').click();
  await page.locator('#export-name').fill('my/invoice');
  await page.locator('#export-create').click();
  await expect(page.locator('#export-share')).toBeVisible();
  expect(await page.evaluate(() => window.shared)).toBeUndefined();
  await page.locator('#export-share').click();
  expect(await page.evaluate(() => window.shared)).toEqual({ name: 'my-invoice.pdf', type: 'application/pdf', title: 'my-invoice' });
});

test('import applies the EXIF orientation', async ({ page }) => {
  await importImages(page, 'portrait.png', 'exif6.jpg');
  for (const i of [0, 1]) {
    const size = await thumbSize(tiles(page).nth(i));
    expect(size).toEqual({ width: 267, height: 400 });
  }
});

test.describe(() => {
  test.use({ allowedErrors: /import\.failed|Failed to load resource/ });

  test('a broken file is skipped, the rest is imported', async ({ page }) => {
    await page.locator('#import-input').setInputFiles([
      { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') },
    ]);
    await expect(page.locator('#toast')).toContainText('1 image could not be imported');
    await page.locator('#import-input').setInputFiles(fixture('portrait.png'));
    await expect(tiles(page)).toHaveCount(1);
  });
});

test('back button: editor, export dialog and camera @camera', async ({ page }) => {
  await shoot(page, 1);
  await tiles(page).first().click();
  await expect(page.locator('[data-screen="page"]')).toBeVisible();
  await page.goBack();
  await expect(page.locator('[data-screen="home"]')).toBeVisible();

  await page.locator('#home-export').click();
  await expect(page.locator('#export-dialog')).toBeVisible();
  await page.goBack();
  await expect(page.locator('#export-dialog')).toBeHidden();
  await expect(page.locator('[data-screen="home"]')).toBeVisible();

  await openCamera(page);
  await page.evaluate(() => (window.testTracks = document.querySelector('#video').srcObject.getTracks()));
  await page.goBack();
  await expect(page.locator('[data-screen="home"]')).toBeVisible();
  expect(await page.evaluate(() => window.testTracks.map((t) => t.readyState))).toEqual(['ended']);
});

test('the camera stops in the background and restarts @camera', async ({ page }) => {
  await openCamera(page);
  await page.evaluate(() => {
    window.testTracks = document.querySelector('#video').srcObject.getTracks();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(await page.evaluate(() => window.testTracks[0].readyState)).toBe('ended');
  await page.evaluate(() => {
    delete document.visibilityState;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('#shutter')).toBeEnabled();
  expect(await page.evaluate(() => document.querySelector('#video').srcObject.getTracks()[0].readyState)).toBe('live');
});

test('new document asks for confirmation; leaving is guarded', async ({ page }) => {
  const guarded = () => page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  expect(await guarded()).toBe(false);
  await importImages(page, 'portrait.png');
  expect(await guarded()).toBe(true);
  await page.locator('#menu-button').click();
  await page.locator('#menu-new').click();
  await page.locator('#confirm-dialog [value="cancel"]').click();
  await expect(tiles(page)).toHaveCount(1);
  await page.locator('#menu-button').click();
  await page.locator('#menu-new').click();
  await page.locator('#confirm-dialog [value="ok"]').click();
  await expect(page.locator('#empty')).toBeVisible();
  expect(await guarded()).toBe(false);
});

test('diagnostics report @camera', async ({ page, context, browserName }) => {
  if (browserName === 'chromium') await context.grantPermissions(['camera', 'clipboard-read', 'clipboard-write']);
  await shoot(page, 1);
  await page.locator('#menu-button').click();
  await page.locator('#menu-diagnostics').click();
  await expect(page.locator('#diag-content h2').first()).toBeVisible();
  await page.locator('#diag-copy').click();
  await expect(page.locator('#toast')).toContainText('Report copied');
  const text = await page.evaluate(() => navigator.clipboard.readText());
  const report = JSON.parse(text);
  expect(report.version).toMatch(/^[0-9a-f]{12}$/);
  expect(report.server.version).toBe(report.version);
  expect(report.environment.isSecureContext).toBe(true);
  expect(report.camera.settings.width).toBe(1280);
  expect(report.camera.capturePath).toBeTruthy();
  expect(report.camera.captureMs).toBeGreaterThanOrEqual(0);
  expect(report.pwa.serviceWorker).toBe('active');
  expect(report.pwa.probe).toBe('online');
  expect(report.log.map((e) => e.event)).toContain('camera.capture');
  expect(text).not.toMatch(/blob:|data:image|Scan \d{4}/);
});

test('camera denied: message and fallbacks', async ({ page }) => {
  await page.addInitScript(() => {
    const deny = () => Promise.reject(new DOMException('denied', 'NotAllowedError'));
    // The prototype: WebKit loses an own-property override when several init scripts exist.
    if (window.MediaDevices) MediaDevices.prototype.getUserMedia = deny;
    else if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = deny;
    else Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: deny } });
  });
  await openApp(page);
  await page.locator('#home-scan').click();
  await expect(page.locator('#camera-message-text')).toContainText('denied');
  await expect(page.locator('#camera-system')).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.locator('#camera-system').click()]);
  await chooser.setFiles(fixture('portrait.png'));
  await expect(tiles(page)).toHaveCount(1);
});

test('capture works without ImageCapture (canvas path) @camera', async ({ page }) => {
  await page.addInitScript(() => delete window.ImageCapture);
  await openApp(page);
  await shoot(page, 2);
  await expect(tiles(page)).toHaveCount(2);
  expect(await thumbSize(tiles(page).first())).toEqual({ width: 400, height: 225 });
});

test('the bars stay on screen with many pages and a changing viewport height', async ({ page }) => {
  await importImages(page, ...Array(10).fill('portrait.png'));
  for (const height of [800, 560, 700]) {
    await page.setViewportSize({ width: 390, height });
    await page.evaluate(() => window.scrollTo(0, 500));
    await page.locator('#grid .tile-add').focus();
    const bar = await page.locator('[data-screen="home"] .bar').boundingBox();
    const toolbar = await page.locator('[data-screen="home"] .toolbar').boundingBox();
    const banners = await page.locator('#banners').evaluate((el) => el.offsetHeight); // iOS install hint
    expect(bar.y).toBeCloseTo(banners, 0);
    expect(toolbar.y + toolbar.height).toBeCloseTo(height, 0);
    expect(await page.evaluate(() => [scrollY, document.body.scrollTop])).toEqual([0, 0]);
  }
});
