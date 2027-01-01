import { randomBytes, randomInt } from 'node:crypto';
const EPOCH = 1420070400000n; // 2015-01-01, which keeps every id at 19 digits until 2090
const node = BigInt(randomInt(1024));
let last = 0n, seq = 0n;
/** Time-ordered unique id. Fixed width, so string order is time order. */
export function newId(): string {
  let now = BigInt(Date.now());
  if (now <= last) { now = last; seq = (seq + 1n) & 0xfffn; if (seq === 0n) now = last + 1n; } else seq = 0n;
  last = now;
  return (((now - EPOCH) << 22n) | (node << 12n) | seq).toString();
}
export const idTime = (id: string) => Number((BigInt(id) >> 22n) + EPOCH);
export const idAt = (ms: number) => ((BigInt(Math.max(ms, Number(EPOCH) + 1)) - EPOCH) << 22n).toString().padStart(19, '0');
export const token = (bytes = 32) => randomBytes(bytes).toString('base64url');
const ALPHA = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const shortCode = (n = 8) => Array.from({ length: n }, () => ALPHA[randomInt(ALPHA.length)]).join('');
export const digits = (n = 6) => Array.from({ length: n }, () => randomInt(10)).join('');
