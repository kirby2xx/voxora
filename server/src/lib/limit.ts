import type { Request, RequestHandler } from 'express';
import { kv } from './kv.js';
import { ApiError } from './errors.js';

export async function hit(name: string, key: string, max: number, seconds: number, message?: string) {
  const n = await kv.incr(`rl:${name}:${key}`, seconds * 1000);
  if (n > max) throw new ApiError(429, message ?? 'You’re doing that too fast. Wait a moment and try again.', 'rate_limited', { retryAfter: seconds });
}
/** Express rate limit, per signed-in user when there is one and per address otherwise. */
export const limit = (name: string, max: number, seconds: number, by: (r: Request) => string = (r) => r.userId ?? r.ip ?? ''): RequestHandler =>
  async (req, _res, next) => { await hit(name, by(req), max, seconds); next(); };
