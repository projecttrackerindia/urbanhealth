import { Redis } from 'ioredis';

/** Small cache interface: Redis when REDIS_URL is set, otherwise in-process. */
export interface Cache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSec: number): Promise<void>;
  incr(key: string): Promise<number>;
  close(): Promise<void>;
}

export class MemoryCache implements Cache {
  private m = new Map<string, { v: string; exp: number }>();
  async get(k: string) {
    const e = this.m.get(k);
    if (!e) return null;
    if (e.exp && e.exp < Date.now()) { this.m.delete(k); return null; }
    return e.v;
  }
  async set(k: string, v: string, ttl: number) { this.m.set(k, { v, exp: ttl ? Date.now() + ttl * 1000 : 0 }); }
  async incr(k: string) { const n = Number((await this.get(k)) ?? 0) + 1; this.m.set(k, { v: String(n), exp: 0 }); return n; }
  async close() { this.m.clear(); }
}

export class RedisCache implements Cache {
  constructor(public redis: Redis) {}
  async get(k: string) { return this.redis.get(k); }
  async set(k: string, v: string, ttl: number) { await this.redis.set(k, v, 'EX', ttl); }
  async incr(k: string) { return this.redis.incr(k); }
  async close() { this.redis.disconnect(); }
}
