import { defineConfig, devices } from '@playwright/test';

const suite = process.env.SUITE ?? 'e2e';

const chromium = (device) => ({
  ...devices[device],
  browserName: 'chromium',
  permissions: ['camera'],
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      '--use-file-for-fake-video-capture=/work/tests/fixtures/paper-perspective.y4m',
    ],
  },
});

const projects = {
  e2e: [
    { name: 'chromium-pixel', use: chromium('Pixel 7') },
    { name: 'chromium-iphone', use: chromium('iPhone 14') },
    { name: 'webkit', use: { ...devices['iPhone 14'] }, grepInvert: /@camera|@chromium/ },
  ],
  auth: [{ name: 'auth', use: chromium('Pixel 7') }],
  shot: [{ name: 'shot', use: { launchOptions: chromium('Pixel 7').launchOptions } }],
  repro: [{ name: 'repro', use: chromium('Pixel 7') }],
  filter: [{ name: 'filter', use: chromium('Pixel 7') }],
};

export default defineConfig({
  testDir: 'e2e',
  testMatch: { e2e: ['basic.spec.js', 'reorder.spec.js', 'smoke.spec.js', 'pwa.spec.js', 'upload.spec.js', 'detect.spec.js', 'scanner.spec.js', 'drive.spec.js'], auth: 'auth.spec.js', shot: 'shot.spec.js', repro: 'repro.spec.js', filter: 'filter-repro.spec.js' }[suite],
  outputDir: 'output/results',
  fullyParallel: suite === 'e2e',
  workers: suite === 'e2e' ? 4 : 1,
  timeout: 45000,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:8080/', acceptDownloads: true, trace: 'retain-on-failure' },
  projects: projects[suite],
  webServer: { command: 'node forward.mjs', url: 'http://localhost:8080/healthz', reuseExistingServer: false },
});
