/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@uh/shared': r('../../packages/shared/src/index.ts'),
      '@': r('./src'),
    },
  },
  server: { port: 5174, strictPort: true, fs: { allow: [r('../..')] } },
  preview: { port: 5174 },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: false,
    env: { VITE_API_MOCK: '1', TZ: 'Asia/Kolkata' },
  },
});
