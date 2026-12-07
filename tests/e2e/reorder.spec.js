import { test, expect, openApp, tiles, pageIds, importImages, exportPdf, pagesReady } from './helpers.js';

test.beforeEach(async ({ page }) => openApp(page));

const center = async (locator) => {
  const box = await locator.boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};
const hold = (page) => page.waitForTimeout(500); // longer than LONG_PRESS_MS
const numbers = (page) => page.locator('#grid .tile-number').allTextContents();

test('long press and drag reorders the pages', async ({ page }) => {
  await importImages(page, 'portrait.png', 'exif6.jpg', 'portrait.png');
  await expect(page.locator('#grid-hint')).toBeVisible();
  const [a, b, c] = await pageIds(page);

  const from = await center(tiles(page).nth(0));
  const to = await center(tiles(page).nth(2));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await hold(page);
  await expect(page.locator('.tile-ghost')).toBeVisible();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();

  await expect.poll(() => pageIds(page)).toEqual([b, c, a]);
  expect(await numbers(page)).toEqual(['1', '2', '3']);
  await expect(page.locator('.tile-ghost')).toHaveCount(0);
  await expect(page.locator('[data-screen="home"]')).toBeVisible(); // the drop did not open the page

  // ...and back to the front.
  const last = await center(tiles(page).nth(2));
  const first = await center(tiles(page).nth(0));
  await page.mouse.move(last.x, last.y);
  await page.mouse.down();
  await hold(page);
  await page.mouse.move(first.x, first.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => pageIds(page)).toEqual([a, b, c]);

  // The new order is what gets exported (page 2 is the EXIF-rotated, differently shaped one).
  const second = await center(tiles(page).nth(1));
  await page.mouse.move(second.x, second.y);
  await page.mouse.down();
  await hold(page);
  await page.mouse.move(first.x, first.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => pageIds(page)).toEqual([b, a, c]);
  const { sizes } = await exportPdf(page, { pageSize: 'fit' });
  const shape = sizes.map((s) => (s.width > s.height ? 'landscape' : 'portrait'));
  expect(shape[1]).toBe(shape[2]);
});

test('a short click still opens the page, Escape cancels a drag', async ({ page }) => {
  await importImages(page, 'portrait.png', 'exif6.jpg');
  const ids = await pageIds(page);

  const from = await center(tiles(page).nth(0));
  const to = await center(tiles(page).nth(1));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await hold(page);
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await expect(page.locator('.tile-ghost')).toHaveCount(0);
  expect(await pageIds(page)).toEqual(ids);
  expect(await numbers(page)).toEqual(['1', '2']);

  await tiles(page).nth(1).click();
  await expect(page.locator('#page-title')).toHaveText('Page 2 / 2');
});

// Real touch input (Chrome DevTools protocol): scrolling and dragging compete here.
test('touch: a swipe scrolls, a long press drags without scrolling @chromium', async ({ page, context }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await importImages(page, ...Array(10).fill('portrait.png'));
  // Gestures only: background processing during a drag is covered by scanner.spec.js.
  await pagesReady(page);
  const ids = await pageIds(page);
  const cdp = await context.newCDPSession(page);
  const touch = (type, point) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: point ? [point] : [] });
  const slide = async (from, to, steps = 10) => {
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / steps, y: from.y + ((to.y - from.y) * i) / steps });
      await page.waitForTimeout(16);
    }
  };
  const content = page.locator('[data-screen="home"] .content');
  const scrollTop = () => content.evaluate((e) => e.scrollTop);

  const start = await center(tiles(page).nth(2));
  await touch('touchStart', start);
  await slide(start, { x: start.x, y: start.y - 150 });
  await touch('touchEnd');
  await expect.poll(scrollTop).toBeGreaterThan(50);
  expect(await pageIds(page)).toEqual(ids);

  await page.waitForTimeout(500); // let a fling settle
  await content.evaluate((e) => (e.scrollTop = 0));
  const from = await center(tiles(page).nth(0));
  const to = await center(tiles(page).nth(1));
  await touch('touchStart', from);
  await hold(page);
  await slide(from, to);
  expect(await scrollTop()).toBe(0);
  await touch('touchEnd');
  await expect.poll(() => pageIds(page)).toEqual([ids[1], ids[0], ...ids.slice(2)]);
  await expect(page.locator('[data-screen="home"]')).toBeVisible();

  // Holding the page near the bottom edge scrolls on, so it can reach the end.
  const box = await content.boundingBox();
  const first = await center(tiles(page).nth(0));
  const edge = { x: first.x, y: box.y + box.height - 15 };
  await touch('touchStart', first);
  await hold(page);
  await slide(first, edge);
  await expect
    .poll(() => content.evaluate((e) => e.scrollHeight - e.clientHeight - e.scrollTop))
    .toBeLessThan(2);
  const end = await center(tiles(page).nth(9));
  await slide(edge, end);
  await touch('touchEnd');
  await expect.poll(async () => (await pageIds(page))[9]).toBe(ids[1]);
});
