import { defineConfig } from '@playwright/test';
const real = process.env.UI_MODE === 'real';
const apps = (process.env.UI_APPS ?? 'web,admin,site,mobile').split(',');
export default defineConfig({
  testDir: '.',
  outputDir: '../test-results',
  timeout: 150_000, // first Expo web load compiles the bundle
  expect: { timeout: 8_000 },
  // Real API: one worker so OTP limits and rotating refresh tokens stay sane.
  workers: real ? 1 : 3,
  fullyParallel: !real,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: process.env.UI_JSON ?? (real ? '../.results/ui-real.json' : '../.results/ui-mock.json') }]],
  use: { browserName: 'chromium', headless: true, trace: 'retain-on-failure', screenshot: 'only-on-failure', locale: 'en-IN', timezoneId: 'Asia/Kolkata' },
  projects: apps.map((a) => ({ name: a, testMatch: new RegExp(`(specs|flows)/${a}/.*\\.spec\\.ts$`) })),
});
