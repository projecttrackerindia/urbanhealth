import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    root: new URL('.', import.meta.url).pathname,
    include: ['**/*.test.ts'],
    testTimeout: 90_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    sequence: { concurrent: false },
    globalSetup: ['./global-setup.ts'],
    setupFiles: ['./setup-reset.ts'],
    reporters: ['default', 'json'],
    outputFile: { json: '../.results/api.json' },
  },
});
