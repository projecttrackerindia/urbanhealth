import path from 'node:path';
import { defineConfig } from 'tsup';

// Bundles the API and the shared package (plain TS) into dist/. npm deps stay external.
export default defineConfig({
  entry: { main: 'src/main.ts', worker: 'src/worker.ts', seed: 'prisma/seed.ts', openapi: 'scripts/openapi.ts' },
  format: ['esm'],
  platform: 'node',
  target: 'node22',
  outDir: 'dist',
  clean: true,
  sourcemap: true,
  splitting: true,
  noExternal: ['@uh/shared'],
  esbuildOptions(o) {
    o.alias = { '@uh/shared': path.resolve(__dirname, '../../packages/shared/src/index.ts') };
  },
});
