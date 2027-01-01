import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { hash, verify, Algorithm } from '@node-rs/argon2';
import { config } from '../config.js';

const derive = (purpose: string) => Buffer.from(hkdfSync('sha256', config.secret, 'voxora', purpose, 32));
const keys = { jwt: derive('jwt'), totp: derive('totp'), proxy: derive('proxy'), code: derive('code') };
export const jwtKey = keys.jwt;

const ARGON = { algorithm: Algorithm.Argon2id, memoryCost: 19456 * 2, timeCost: 3, parallelism: 1 } as const;
export const hashPassword = (pw: string) => hash(pw, ARGON);
export const checkPassword = (h: string, pw: string) => verify(h, pw).catch(() => false);
let dummy: Promise<string> | undefined;
/** Spend the same time on unknown accounts, so login timing doesn't reveal which names exist. */
export const burnPassword = async (pw: string) => { dummy ??= hashPassword(randomBytes(16).toString('hex')); await checkPassword(await dummy, pw); return false; };

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const codeHash = (userId: string, code: string) => createHmac('sha256', keys.code).update(`${userId}:${code}`).digest('hex');
export const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const signUrl = (url: string) => createHmac('sha256', keys.proxy).update(url).digest('base64url').slice(0, 32);

export function encrypt(text: string) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keys.totp, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(data: string) {
  const b = Buffer.from(data, 'base64'), d = createDecipheriv('aes-256-gcm', keys.totp, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

/* RFC 6238 one-time codes: SHA-1, 30 seconds, 6 digits, which every authenticator app supports. */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function newTotpSecret() {
  let bits = 0, v = 0, out = '';
  for (const b of randomBytes(20)) { v = (v << 8) | b; bits += 8; while (bits >= 5) { out += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } }
  return out;
}
function unbase32(s: string) {
  let bits = 0, v = 0; const out: number[] = [];
  for (const ch of s) { v = (v << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totpAt(secret: string, step: number) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = createHmac('sha1', unbase32(secret)).update(msg).digest(), o = h[19]! & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
/** Returns the matching time step, or null. Steps at or before `after` are refused, so a code works once. */
export function checkTotp(secret: string, code: string, after = 0): number | null {
  const now = Math.floor(Date.now() / 30000);
  for (const s of [now, now - 1, now + 1]) if (s > after && same(totpAt(secret, s), code)) return s;
  return null;
}
