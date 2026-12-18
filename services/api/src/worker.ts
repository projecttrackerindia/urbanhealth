import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { config } from './config.js';
import { deps } from './deps.js';
import { prisma } from './db.js';
import { JOBS, type JobName } from './jobs/index.js';

/** BullMQ worker: schedules and runs the §8 jobs. Run with `npm run worker` (or RUN_JOBS_IN_API=true). */
export async function startWorker() {
  if (!config.REDIS_URL) throw new Error('REDIS_URL is required for the job worker');
  const log = deps().log;
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  const queue = new Queue('uh-jobs', { connection });
  for (const [name, j] of Object.entries(JOBS)) {
    const repeat = 'every' in j ? { every: j.every } : { pattern: j.pattern, tz: j.tz };
    await queue.upsertJobScheduler(name, repeat, { name, opts: { removeOnComplete: 100, removeOnFail: 500, attempts: 3, backoff: { type: 'exponential', delay: 5000 } } });
  }
  const worker = new Worker(
    'uh-jobs',
    async (job) => {
      const j = JOBS[job.name as JobName];
      if (!j) return null;
      const r = await j.fn();
      log.info({ job: job.name, result: r }, 'job done');
      return r;
    },
    { connection, concurrency: 1 },
  );
  worker.on('failed', (job, err) => log.error({ job: job?.name, err }, 'job failed'));
  log.info({ jobs: Object.keys(JOBS) }, 'worker started');
  return {
    async close() {
      await worker.close();
      await queue.close();
      connection.disconnect();
    },
  };
}

const isMain = import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('worker.js') || process.argv[1]?.endsWith('worker.ts');
if (isMain) {
  startWorker().then((w) => {
    const stop = async () => { await w.close(); await prisma.$disconnect(); process.exit(0); };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
  }).catch((e) => { console.error(e); process.exit(1); });
}
