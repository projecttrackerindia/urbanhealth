import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '../src/app.js';
import { prisma } from '../src/db.js';
import { deps } from '../src/deps.js';

/** Writes services/api/openapi.json for the frontend lanes. */
const app = await buildApp({ logger: false });
await app.ready();
const spec = app.swagger();
const out = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'openapi.json');
fs.writeFileSync(out, JSON.stringify(spec, null, 2) + '\n');
console.log(`wrote ${out} (${Object.keys((spec as any).paths ?? {}).length} paths)`);
await app.close();
await prisma.$disconnect();
await deps().cache.close();
