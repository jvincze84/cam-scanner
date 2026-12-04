import { test, expect, openApp } from './helpers.js';

test('page loads with title and version', async ({ page }) => {
  await openApp(page);
  await expect(page).toHaveTitle('Cam Scanner');
  await expect(page.locator('#version')).toHaveText(/^[0-9a-f]{12}$/);
  await expect(page.locator('#empty')).toBeVisible();
  await expect(page.locator('#home-export')).toBeDisabled();
});
