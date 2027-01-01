import { Redis } from 'ioredis';
import { config } from '../config.js';
import { log } from './log.js';

/** Small shared state: presence, voice states, rate limits. Redis when configured, otherwise this process. */
export interface KV {
  incr(key: string, ttlMs: number): Promise<number>;
  hget(key: string, field: string): Promise<string | null>;
  hmget(key: string, fields: string[]): Promise<(string | null)[]>;
  hset(key: string, field: string, value: string): Promise<void>;
  hdel(key: string, field: string): Promise<void>;
  hall(key: string): Promise<Record<string, string>>;
  ping(): Promise<boolean>;
}
class MemoryKV implements KV {
  private counters = new Map<string, { n: number; until: number }>();
  private hashes = new Map<string, Map<string, string>>();
  constructor() { setInterval(() => { const now = Date.now(); for (const [k, v] of this.counters) if (v.until < now) this.counters.delete(k); }, 60_000).unref(); }
  async incr(key: string, ttl: number) {
    const now = Date.now(), c = this.counters.get(key);
    if (!c || c.until < now) { this.counters.set(key, { n: 1, until: now + ttl }); return 1; }
    return ++c.n;
  }
  async hget(k: string, f: string) { return this.hashes.get(k)?.get(f) ?? null; }
  async hmget(k: string, fs: string[]) { const h = this.hashes.get(k); return fs.map((f) => h?.get(f) ?? null); }
  async hset(k: string, f: string, v: string) { let h = this.hashes.get(k); if (!h) this.hashes.set(k, (h = new Map())); h.set(f, v); }
  async hdel(k: string, f: string) { this.hashes.get(k)?.delete(f); }
  async hall(k: string) { return Object.fromEntries(this.hashes.get(k) ?? []); }
  async ping() { return true; }
}
class RedisKV implements KV {
  constructor(private r: Redis) {}
  async incr(key: string, ttl: number) {
    const r = await this.r.multi().incr('vx:' + key).pexpire('vx:' + key, ttl, 'NX').exec();
    return Number(r?.[0]?.[1] ?? 1);
  }
  hget(k: string, f: string) { return this.r.hget('vx:' + k, f); }
  async hmget(k: string, fs: string[]) { return fs.length ? this.r.hmget('vx:' + k, ...fs) : []; }
  async hset(k: string, f: string, v: string) { await this.r.hset('vx:' + k, f, v); }
  async hdel(k: string, f: string) { await this.r.hdel('vx:' + k, f); }
  hall(k: string) { return this.r.hgetall('vx:' + k); }
  async ping() { return (await this.r.ping()) === 'PONG'; }
}
export const redis = config.REDIS_URL ? new Redis(config.REDIS_URL, { maxRetriesPerRequest: 3 }) : null;
redis?.on('error', (e) => log.warn('redis error', { error: e.message }));
export const kv: KV = redis ? new RedisKV(redis) : new MemoryKV();
