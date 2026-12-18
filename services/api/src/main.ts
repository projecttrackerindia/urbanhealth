import { buildApp } from './app.js';
import { config } from './config.js';
import { prisma } from './db.js';
import { deps } from './deps.js';

const app = await buildApp();
let worker: { close(): Promise<void> } | null = null;
if (config.RUN_JOBS_IN_API) {
  const { startWorker } = await import('./worker.js');
  worker = await startWorker();
}
try {
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (e) {
  app.log.error(e);
  process.exit(1);
}
const stop = async () => {
  await app.close();
  await worker?.close();
  await prisma.$disconnect();
  await deps().cache.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
