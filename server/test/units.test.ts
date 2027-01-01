import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { basePermissions, channelPermissions, has, P } from '@voxora/shared';

const dir = mkdtempSync(path.join(tmpdir(), 'vx-s3-'));
/* A tiny S3 stand-in: enough of the protocol to prove the storage driver sends and reads the right things. */
const objects = new Map<string, { body: Buffer; type: string }>(); let bucket = false;
const s3 = createServer((q, r) => {
  const parts: Buffer[] = []; q.on('data', (c) => parts.push(c)).on('end', () => {
    const [, b, ...k] = q.url!.split('?')[0]!.split('/'), key = k.join('/'); if (b !== 'vx' || !q.headers.authorization?.includes('Credential=key/')) return void r.writeHead(403).end();
    if (!key) { if (q.method === 'PUT') bucket = true; return void r.writeHead(bucket ? 200 : 404).end(); }
    if (q.method === 'PUT') { objects.set(key, { body: Buffer.concat(parts), type: String(q.headers['content-type']) }); return void r.writeHead(200, { etag: '"x"' }).end(); }
    const o = objects.get(key); if (q.method === 'DELETE') { objects.delete(key); return void r.writeHead(204).end(); } if (!o) return void r.writeHead(404, { 'content-type': 'application/xml' }).end('<Error><Code>NoSuchKey</Code></Error>');
    const m = q.headers.range?.match(/bytes=(\d+)-(\d*)/); if (m) { const s = +m[1]!, e = m[2] ? +m[2] : o.body.length - 1; return void r.writeHead(206, { 'content-range': `bytes ${s}-${e}/${o.body.length}`, 'content-length': e - s + 1 }).end(o.body.subarray(s, e + 1)); }
    r.writeHead(200, { 'content-length': o.body.length }).end(o.body);
  });
});
await new Promise<void>((ok) => s3.listen(0, '127.0.0.1', ok));
Object.assign(process.env, { NODE_ENV: 'test', LOG_SILENT: '1', DATA_DIR: dir, STORAGE_DRIVER: 's3', S3_ENDPOINT: `http://127.0.0.1:${(s3.address() as { port: number }).port}`, S3_BUCKET: 'vx', S3_ACCESS_KEY: 'key', S3_SECRET_KEY: 'secret' });
const { storage, parseRange } = await import('../src/lib/storage.js');
const { checkTotp, encrypt, decrypt, newTotpSecret, totpAt } = await import('../src/lib/crypto.js');
const { newId, idTime } = await import('../src/lib/ids.js');
const text = async (s: AsyncIterable<unknown>) => { let t = ''; for await (const c of s) t += String(c); return t; };

test('S3 storage: create bucket, write, read, ranges, delete', async () => {
  await storage.init(); assert.ok(bucket); const f = path.join(dir, 'x.txt'); writeFileSync(f, 'hello world'); await storage.put('attachment/abc.txt', f, 'text/plain');
  assert.equal(await text((await storage.get('attachment/abc.txt'))!.stream), 'hello world'); const r = (await storage.get('attachment/abc.txt', 'bytes=6-'))!; assert.equal(await text(r.stream), 'world'); assert.deepEqual(r.range, { start: 6, end: 10, total: 11 });
  assert.equal(await storage.get('attachment/none.txt'), null); assert.equal(await storage.get('../secret'), null); await storage.del('attachment/abc.txt'); assert.equal(await storage.get('attachment/abc.txt'), null); s3.close();
});
test('permission order: everyone, roles, member; allow beats deny between roles', () => {
  const roles = [{ id: 'e', permissions: P.VIEW_CHANNEL | P.SEND_MESSAGES, isDefault: true, position: 0 }, { id: 'a', permissions: 0n, isDefault: false, position: 1 }], base = basePermissions({ isOwner: false, roles, memberRoleIds: ['a', 'b'] });
  const at = (overwrites: Parameters<typeof channelPermissions>[0]['overwrites'], o = {}) => channelPermissions({ base, userId: 'u', memberRoleIds: ['a', 'b'], defaultRoleId: 'e', overwrites, ...o }), ow = (targetType: 'role' | 'member', targetId: string, allow: bigint, deny: bigint) => ({ targetType, targetId, allow, deny });
  assert.ok(!has(at([ow('role', 'e', 0n, P.SEND_MESSAGES)]), P.SEND_MESSAGES)); assert.ok(has(at([ow('role', 'e', 0n, P.SEND_MESSAGES), ow('role', 'a', P.SEND_MESSAGES, 0n), ow('role', 'b', 0n, P.SEND_MESSAGES)]), P.SEND_MESSAGES)); assert.ok(!has(at([ow('role', 'a', P.SEND_MESSAGES, 0n), ow('member', 'u', 0n, P.SEND_MESSAGES)]), P.SEND_MESSAGES));
  assert.equal(at([ow('role', 'e', P.SEND_MESSAGES, P.VIEW_CHANNEL)]), 0n, 'no view means nothing'); assert.ok(!has(at([], { timedOut: true }), P.SEND_MESSAGES));
});
test('one-time codes match RFC 6238 and can’t be replayed', () => {
  assert.equal(totpAt('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', Math.floor(1111111109 / 30)), '081804'); const s = newTotpSecret(), now = Math.floor(Date.now() / 30000), step = checkTotp(s, totpAt(s, now)); assert.equal(step, now); assert.equal(checkTotp(s, totpAt(s, now), now), null);
  const e = encrypt(s); assert.equal(decrypt(e), s); assert.notEqual(encrypt(s), e); assert.throws(() => decrypt(e.slice(0, -4) + 'AAAA'));
});
test('ids are ordered, unique and fixed width', () => { const l = Array.from({ length: 9000 }, newId); assert.equal(new Set(l).size, 9000); assert.deepEqual([...l].sort(), l); assert.ok(l.every((x) => x.length === 19)); assert.ok(Math.abs(idTime(l[0]!) - Date.now()) < 2000); });
test('byte ranges', () => { assert.deepEqual(parseRange('bytes=-5', 20), { start: 15, end: 19, total: 20 }); assert.equal(parseRange('bytes=30-', 20), undefined); assert.equal(parseRange('bytes=0-1,4-5', 20), undefined); });
