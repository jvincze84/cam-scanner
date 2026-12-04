import { test, devices } from '@playwright/test';
import { scenarios } from './scenarios.js';

const { SHOT = 'all', DEVICE = 'all', DARK = 'all' } = process.env;
const profiles = { pixel: devices['Pixel 7'], iphone: devices['iPhone 14'] };
const names = SHOT === 'all' ? Object.keys(scenarios) : [SHOT];
const deviceNames = DEVICE === 'all' ? Object.keys(profiles) : [DEVICE];
const themes = DARK === 'all' ? [false, true] : [DARK === '1'];

for (const name of names) {
  for (const device of deviceNames) {
    for (const dark of themes) {
      const file = `shot-${name}-${device}${dark ? '-dark' : ''}.png`;
      test(file, async ({ browser, baseURL }) => {
        if (!scenarios[name]) throw new Error(`Unknown scenario "${name}". Known: ${Object.keys(scenarios).join(', ')}`);
        if (!profiles[device]) throw new Error(`Unknown device "${device}"`);
        const { defaultBrowserType, ...profile } = profiles[device];
        const context = await browser.newContext({ ...profile, baseURL, permissions: ['camera'], colorScheme: dark ? 'dark' : 'light' });
        const page = await context.newPage();
        try {
          await scenarios[name](page);
          await page.screenshot({ path: `output/${file}` });
        } finally {
          await context.close();
        }
      });
    }
  }
}
