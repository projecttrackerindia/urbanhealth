import { prisma, type Tx } from '../db.js';
import { deps } from '../deps.js';

/** Work to run after a DB transaction commits (external calls: gateway, video, cache). */
export class Effects {
  private tasks: (() => Promise<unknown>)[] = [];
  add(fn: () => Promise<unknown>) { this.tasks.push(fn); }
  async run() {
    const t = this.tasks;
    this.tasks = [];
    for (const fn of t) {
      try { await fn(); } catch (e) { deps().log.error({ err: e }, 'after-commit effect failed'); }
    }
  }
}

/** Run `fn` in a transaction, then the effects it queued. Generous timeouts: slot locks can queue. */
export async function withTx<T>(fn: (tx: Tx, fx: Effects) => Promise<T>): Promise<T> {
  const fx = new Effects();
  const out = await prisma.$transaction((tx) => fn(tx, fx), { maxWait: 20_000, timeout: 30_000 });
  await fx.run();
  return out;
}
