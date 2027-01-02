import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { io as connect, type Socket } from 'socket.io-client';
import sharp from 'sharp';

// Needs PostgreSQL. Point TEST_DATABASE_URL at a throwaway database: everything in it is erased.
Object.assign(process.env, {
  NODE_ENV: 'test', LOG_SILENT: '1', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://voxora:voxora@localhost:5432/voxora_test', DATA_DIR: mkdtempSync(path.join(tmpdir(), 'voxora-')),
  APP_SECRET: 'test-secret-test-secret-test-secret!', HOST: '127.0.0.1', LIVEKIT_PUBLIC_URL: process.env.TEST_LIVEKIT_URL ?? 'ws://127.0.0.1:7880', LIVEKIT_API_KEY: 'devkey', LIVEKIT_API_SECRET: 'secret', LINK_PREVIEWS: 'false',
});
const pgm = await import('pg');
{ const c = new pgm.default.Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); await c.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public'); await c.end(); }
const { start } = await import('../src/app.js');
const { db } = await import('../src/db.js');
const { devOutbox } = await import('../src/lib/mail.js');
const { totpAt, sha256 } = await import('../src/lib/crypto.js');
const { isPublicIp, safeFetch } = await import('../src/lib/safeFetch.js');
const { linksIn, readMeta } = await import('../src/services/previews.js');
const { P } = await import('@voxora/shared');

let base = '', srv: Awaited<ReturnType<typeof start>>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
class Client {
  token = ''; refresh = ''; user: Any; sock!: Socket; ready: Any; log: [string, Any][] = [];
  constructor(public name: string) {}
  async call(method: string, url: string, body?: unknown, expect = 200): Promise<Any> {
    const form = body instanceof FormData;
    const r = await fetch(base + url, { method, headers: { ...(this.token && { authorization: `Bearer ${this.token}` }), ...(body !== undefined && !form && { 'content-type': 'application/json' }) }, body: form ? body : body === undefined ? undefined : JSON.stringify(body) });
    const j = (await r.json().catch(() => null)) as Any;
    assert.ok(expect === 200 ? r.status < 300 : r.status === expect, `${method} ${url} gave ${r.status}, wanted ${expect}: ${JSON.stringify(j)}`);
    return j;
  }
  get = (u: string, e?: number) => this.call('GET', u, undefined, e); post = (u: string, b: unknown = {}, e?: number) => this.call('POST', u, b, e); put = (u: string, b: unknown = {}, e?: number) => this.call('PUT', u, b, e);
  patch = (u: string, b: unknown, e?: number) => this.call('PATCH', u, b, e); del = (u: string, e?: number) => this.call('DELETE', u, undefined, e);
  async register() { const r = await this.post('/api/auth/register', { username: this.name, email: `${this.name}@example.com`, password: 'correct horse 42' }); this.token = r.accessToken; this.refresh = r.refreshToken; this.user = r.user; }
  async online() {
    this.sock = connect(base, { auth: { token: this.token }, transports: ['websocket'], forceNew: true });
    this.sock.onAny((e, p) => this.log.push([e, p]));
    this.ready = await new Promise((ok, no) => { this.sock.once('ready', ok); this.sock.once('connect_error', no); });
  }
  async until(ev: string, ok: (p: Any) => boolean = () => true, ms = 3000): Promise<Any> {
    for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 15))) { const i = this.log.findIndex(([e, p]) => e === ev && ok(p)); if (i >= 0) return this.log.splice(i, 1)[0]![1]; }
    throw new Error(`${this.name} never got ${ev}`);
  }
  async never(ev: string, ok: (p: Any) => boolean = () => true, ms = 250) { await new Promise((r) => setTimeout(r, ms)); assert.ok(!this.log.some(([e, p]) => e === ev && ok(p)), `${this.name} should not have got ${ev}`); }
}
const ana = new Client('ana'), ben = new Client('ben'), cat = new Client('cat.x');
let sid = '', general = '', lounge = '';

before(async () => { srv = await start(0); base = `http://127.0.0.1:${srv.port}`; });
after(async () => { for (const c of [ana, ben, cat]) c.sock?.close(); await srv.stop(); setTimeout(() => process.exit(), 200).unref(); });

test('accounts: rules, sign-in, verification', async () => {
  await ana.post('/api/auth/register', { username: 'ab', email: 'x@example.com', password: 'correct horse 42' }, 400);
  await ana.post('/api/auth/register', { username: 'a'.repeat(23), email: 'x@example.com', password: 'correct horse 42' }, 400);
  await ana.post('/api/auth/register', { username: 'abc', email: 'x@example.com', password: 'short' }, 400);
  await ana.register(); await ben.register(); await cat.register();
  assert.ok(ana.user.isAdmin && !ben.user.isAdmin); assert.match(ana.user.id, /^\d{19}$/); assert.notEqual(ana.user.id, ben.user.id);
  assert.match((await db.user.findFirstOrThrow({ where: { username: 'ana' } })).passwordHash, /^\$argon2id\$/);
  await new Client('').post('/api/auth/register', { username: 'ANA', email: 'other@example.com', password: 'correct horse 42' }, 409);
  await new Client('').post('/api/auth/login', { login: 'ana', password: 'nope nope nope' }, 401);
  await ana.post('/api/auth/verify-email', { code: '000000' }, 400);
  await ana.post('/api/auth/verify-email', { code: devOutbox.find((m) => m.to === 'ana@example.com')!.code });
  assert.ok((await ana.get('/api/me')).emailVerified);
  await new Client('').get('/api/me', 401);
});
test('sessions: rotation, reuse detection, revocation', async () => {
  const c = new Client('ben'); const l = await c.post('/api/auth/login', { login: 'ben@example.com', password: 'correct horse 42' }); c.token = l.accessToken;
  const r1 = await c.post('/api/auth/refresh', { refreshToken: l.refreshToken }); assert.notEqual(r1.refreshToken, l.refreshToken);
  await c.post('/api/auth/refresh', { refreshToken: l.refreshToken }); // a retry within a minute is fine
  const s = await db.session.findFirstOrThrow({ where: { prevHash: sha256(l.refreshToken) } });
  await db.session.update({ where: { id: s.id }, data: { rotatedAt: new Date(Date.now() - 120_000) } });
  await c.post('/api/auth/refresh', { refreshToken: l.refreshToken }, 401);
  assert.equal(await db.session.count({ where: { id: s.id } }), 0, 'a replayed token ends the session');
});
test('password reset signs everyone out', async () => {
  const c = new Client('cat.x');
  await c.post('/api/auth/forgot', { email: 'nobody@example.com' }); await c.post('/api/auth/forgot', { email: 'cat.x@example.com' });
  await new Promise((r) => setTimeout(r, 100));
  const code = devOutbox.filter((m) => m.to === 'cat.x@example.com').at(-1)!.code;
  await c.post('/api/auth/reset', { email: 'cat.x@example.com', code, password: 'brand new pass 9' });
  await c.post('/api/auth/reset', { email: 'cat.x@example.com', code, password: 'brand new pass 10' }, 400);
  await cat.post('/api/auth/refresh', { refreshToken: cat.refresh }, 401);
  const l = await cat.post('/api/auth/login', { login: 'cat.x', password: 'brand new pass 9' }); cat.token = l.accessToken; cat.refresh = l.refreshToken;
});
test('two-factor: setup, one-time use, backup codes', async () => {
  const s = await cat.post('/api/auth/2fa/setup'); const step = Math.floor(Date.now() / 30000);
  const { backupCodes } = await cat.post('/api/auth/2fa/enable', { password: 'brand new pass 9', code: totpAt(s.secret, step) });
  assert.equal(backupCodes.length, 10);
  const raw = await db.user.findFirstOrThrow({ where: { username: 'cat.x' } }); assert.ok(!raw.totpSecret!.includes(s.secret), 'the secret is encrypted');
  const n = new Client(''); const creds = { login: 'cat.x', password: 'brand new pass 9' };
  assert.equal((await n.post('/api/auth/login', creds, 401)).code, 'totp_required');
  await n.post('/api/auth/login', { ...creds, code: totpAt(s.secret, step) }, 401); // already used
  await n.post('/api/auth/login', { ...creds, code: totpAt(s.secret, step + 1) });
  await n.post('/api/auth/login', { ...creds, code: backupCodes[0] }); await n.post('/api/auth/login', { ...creds, code: backupCodes[0] }, 401);
  await cat.post('/api/auth/2fa/disable', { password: 'brand new pass 9', code: backupCodes[1] });
});
test('friends and presence between two accounts', async () => {
  await ana.online(); await ben.online(); await cat.online();
  assert.equal((await ana.post('/api/friends', { to: 'ben' })).status, 'outgoing');
  assert.equal((await ben.until('relation:set')).type, 'incoming');
  await ana.post(`/api/friends/${ben.user.id}/accept`, {}, 404); // can't accept your own request
  await ben.post(`/api/friends/${ana.user.id}/accept`);
  assert.equal((await ana.until('relation:set', (r) => r.type === 'friend')).user.username, 'ben');
  assert.equal((await ana.until('presence', (p) => p.userId === ben.user.id)).status, 'online');
  ben.sock.emit('presence:set', { status: 'dnd', activity: { name: 'Test Game', startedAt: 1 } });
  assert.equal((await ana.until('presence', (p) => p.status === 'dnd' && p.activity)).activity.name, 'Test Game');
  ben.sock.emit('presence:set', { status: 'invisible' }); assert.equal((await ana.until('presence', (p) => p.status === 'offline')).activity, null);
  ben.sock.emit('presence:set', { status: 'online', activity: null });
  await ana.post('/api/friends', { to: cat.user.id }); await ana.del(`/api/friends/${cat.user.id}`); await cat.until('relation:remove');
});
test('servers, invites and live messages', async () => {
  sid = (await ana.post('/api/servers', { name: 'Night Shift' })).id;
  const s = await ana.until('server:set', (x) => x.id === sid); general = s.channels.find((c: Any) => c.name === 'general').id; lounge = s.channels.find((c: Any) => c.name === 'Lounge').id;
  await ben.get(`/api/channels/${general}/messages`, 404); await ben.post(`/api/servers/${sid}/join`, {}, 404);
  const inv = await ana.post(`/api/servers/${sid}/invites`, { maxUses: 1, maxAge: 3600 });
  assert.equal((await ben.get(`/api/invites/${inv.code}`)).server.name, 'Night Shift');
  await ben.post(`/api/invites/${inv.code}/join`); await ben.until('server:set', (x) => x.id === sid); await ana.until('member:set', (m) => m.userId === ben.user.id);
  await cat.post(`/api/invites/${inv.code}/join`, {}, 404); // used up
  await cat.post(`/api/invites/${(await ana.post(`/api/servers/${sid}/invites`)).code}/join`);

  const m = await ana.post(`/api/channels/${general}/messages`, { content: `hey <@${ben.user.id}> **ready?**`, nonce: 'n1' });
  const got = await ben.until('message:new', (x) => x.id === m.id); assert.equal(got.content, m.content); assert.deepEqual(got.mentionUserIds, [ben.user.id]);
  assert.equal((await db.readState.findUniqueOrThrow({ where: { userId_channelId: { userId: ben.user.id, channelId: general } } })).mentions, 1);
  await ben.post(`/api/channels/${general}/read`, { lastReadId: m.id }); assert.equal((await ben.until('read')).mentions, 0);
  const rep = await ben.post(`/api/channels/${general}/messages`, { content: 'yes', replyToId: m.id }); assert.equal((await ana.until('message:new', (x) => x.id === rep.id)).replyTo.id, m.id);
  await ben.patch(`/api/channels/${general}/messages/${m.id}`, { content: 'hacked' }, 403); await ben.del(`/api/channels/${general}/messages/${m.id}`, 403);
  await ana.patch(`/api/channels/${general}/messages/${m.id}`, { content: 'edited text' }); assert.ok((await ben.until('message:edit')).editedAt);
  await ben.put(`/api/channels/${general}/messages/${m.id}/reactions/${encodeURIComponent('🔥')}`); assert.equal((await ana.until('reaction:add')).emoji, '🔥');
  await ben.put(`/api/channels/${general}/messages/${m.id}/reactions/${encodeURIComponent('<b>')}`, {}, 400);
  await ana.put(`/api/channels/${general}/messages/${m.id}/pin`, { pinned: true }); assert.equal((await ben.get(`/api/channels/${general}/pins`))[0].id, m.id);
  ben.sock.emit('typing', { channelId: general }); assert.equal((await ana.until('typing')).userId, ben.user.id);
  assert.equal((await ben.get(`/api/search?serverId=${sid}&q=edited`))[0].id, m.id); assert.equal((await ben.get(`/api/search?serverId=${sid}&q=${encodeURIComponent("' OR 1=1 --")}`)).length, 0);
  assert.equal((await ben.get(`/api/search?serverId=${sid}&q=%25`)).length, 0, 'wildcards are matched literally');
  await ana.del(`/api/channels/${general}/messages/${m.id}`); await ben.until('message:delete');
  assert.ok((await ben.get(`/api/channels/${general}/messages`)).find((x: Any) => x.id === rep.id).replyMissing);
});
test('permissions are enforced on the server', async () => {
  const priv = (await ana.post(`/api/servers/${sid}/channels`, { type: 'text', name: 'Staff Only', private: true })).id;
  const view = await ana.until('server:set', (x) => x.channels.some((c: Any) => c.id === priv)); assert.equal(view.channels.find((c: Any) => c.id === priv).name, 'staff-only');
  await ben.never('server:set', (x) => x.channels.some((c: Any) => c.id === priv)); await ben.get(`/api/channels/${priv}/messages`, 404);
  await ana.post(`/api/channels/${priv}/messages`, { content: 'secret' }); await ben.never('message:new', (x) => x.channelId === priv);
  await ben.post(`/api/servers/${sid}/channels`, { type: 'text', name: 'x' }, 403); await ben.patch(`/api/servers/${sid}`, { name: 'x' }, 403); await ben.get(`/api/servers/${sid}/audit`, 403);

  const mod = await ana.post(`/api/servers/${sid}/roles`, { name: 'Mod', color: '#8b5cf6', permissions: (P.MANAGE_ROLES | P.KICK_MEMBERS | P.TIMEOUT_MEMBERS | P.MANAGE_MESSAGES).toString() });
  await ana.patch(`/api/servers/${sid}/members/${ben.user.id}`, { roleIds: [mod.id] });
  // A moderator can't climb: no granting admin, no editing their own role, no touching the owner.
  await ben.post(`/api/servers/${sid}/roles`, { name: 'Boss', permissions: P.ADMINISTRATOR.toString() }, 403); await ben.patch(`/api/servers/${sid}/roles/${mod.id}`, { permissions: P.ADMINISTRATOR.toString() }, 403);
  await ben.post(`/api/servers/${sid}/members/${ana.user.id}/kick`, {}, 403); await ben.post(`/api/servers/${sid}/delete`, { password: 'correct horse 42' }, 403);
  await ben.patch(`/api/servers/${sid}/members/${cat.user.id}`, { timeoutMinutes: 5 }); await cat.post(`/api/channels/${general}/messages`, { content: 'hi' }, 403);
  await ben.patch(`/api/servers/${sid}/members/${cat.user.id}`, { timeoutMinutes: 0 }); await cat.post(`/api/channels/${general}/messages`, { content: 'hi' });
  // Losing access stops live delivery straight away.
  const every = view.roles.find((r: Any) => r.isDefault).id;
  await ana.put(`/api/channels/${general}/overwrites`, [{ targetType: 'role', targetId: every, allow: '0', deny: P.VIEW_CHANNEL.toString() }]); await new Promise((r) => setTimeout(r, 150)); cat.log = [];
  await ana.post(`/api/channels/${general}/messages`, { content: 'hidden now' }); await cat.never('message:new'); await cat.get(`/api/channels/${general}/messages`, 404);
  await ana.put(`/api/channels/${general}/overwrites`, []);
  await ben.post(`/api/servers/${sid}/members/${cat.user.id}/kick`, { reason: 'test' }); await cat.until('server:remove');
  const log = await ana.get(`/api/servers/${sid}/audit`); assert.ok(log.some((a: Any) => a.action === 'member.kick' && a.actor.username === 'ben' && a.reason === 'test'));
  await ana.put(`/api/servers/${sid}/bans/${cat.user.id}`, { reason: 'x' }); await cat.post(`/api/invites/${(await ana.post(`/api/servers/${sid}/invites`)).code}/join`, {}, 403); await ana.del(`/api/servers/${sid}/bans/${cat.user.id}`);
});
test('role styles, bulk members, joining roles and picking your own', async () => {
  const { id } = await ana.post('/api/servers', { name: 'Roles' }, 201), at = `/api/servers/${id}`, roles = async () => (await db.role.findMany({ where: { serverId: id } })), of = async (u: string) => (await db.memberRole.findMany({ where: { serverId: id, userId: u } })).map((x) => x.roleId);
  const mk = async (b: object, code = 201) => ana.post(`${at}/roles`, b, code), squad = await mk({ name: 'Squad', color: '#ff0000', color2: '#0000ff', emoji: '🎯', selfAssign: true }), fresh = await mk({ name: 'New', autoAssign: true }), mod = await mk({ name: 'Mod', permissions: (P.MANAGE_ROLES | P.KICK_MEMBERS).toString() }), secret = await mk({ name: 'Secret' });
  assert.deepEqual([squad.color2, squad.emoji, squad.selfAssign, squad.autoAssign], ['#0000ff', '🎯', true, false]);
  // Power can't be handed to everyone, in either order.
  await mk({ name: 'x', autoAssign: true, permissions: P.BAN_MEMBERS.toString() }, 400); await ana.patch(`${at}/roles/${mod.id}`, { selfAssign: true }, 400); await ana.patch(`${at}/roles/${squad.id}`, { permissions: P.ADMINISTRATOR.toString() }, 400); await ana.patch(`${at}/roles/${squad.id}`, { iconUrl: 'https://evil.example/x.png' }, 400);
  const every = (await roles()).find((r) => r.isDefault)!; await ana.patch(`${at}/roles/${every.id}`, { selfAssign: true, color2: '#ffffff' }); assert.equal((await roles()).find((r) => r.isDefault)!.selfAssign, false);
  const inv = (await ana.post(`${at}/invites`, {}, 201)).code; for (const x of [ben, cat]) await x.post(`/api/invites/${inv}/join`, {}); assert.deepEqual(await of(ben.user.id), [fresh.id]);
  // Picking: only what's on offer, and nothing else is touched.
  await ben.put(`${at}/members/me/roles`, { roleIds: [mod.id] }, 403); await ben.put(`${at}/members/me/roles`, { roleIds: [secret.id] }, 403); await ben.put(`${at}/members/me/roles`, { roleIds: [squad.id] }); assert.deepEqual((await of(ben.user.id)).sort(), [fresh.id, squad.id].sort()); await ben.put(`${at}/members/me/roles`, { roleIds: [] }); assert.deepEqual(await of(ben.user.id), [fresh.id]);
  // Many people at once, within rank.
  await ben.put(`${at}/roles/${secret.id}/members`, { add: [cat.user.id] }, 403); assert.deepEqual(await ana.put(`${at}/roles/${secret.id}/members`, { add: [ben.user.id, cat.user.id, '1111111111111111111'] }), { added: 2, removed: 0 }); assert.deepEqual(await ana.put(`${at}/roles/${secret.id}/members`, { remove: [cat.user.id] }), { added: 0, removed: 1 });
  await ana.put(`${at}/roles/order`, [fresh.id, squad.id, secret.id, mod.id]); await ana.put(`${at}/roles/${mod.id}/members`, { add: [ben.user.id] }); await ben.put(`${at}/roles/${mod.id}/members`, { add: [cat.user.id] }, 403); await ben.put(`${at}/roles/${secret.id}/members`, { add: [cat.user.id] }); assert.ok((await of(cat.user.id)).includes(secret.id));
  await new Client('x').put(`${at}/members/me/roles`, { roleIds: [] }, 401); await ana.post(`${at}/delete`, { password: 'correct horse 42' });
});
test('importing a Discord template', async () => {
  await import('./fixtures/fake-discord.js');
  await ana.post('/api/templates/discord/preview', { link: 'https://evil.example/x' }, 400); await ana.post('/api/templates/discord/preview', { link: 'https://discord.new/gone' }, 404);
  const pre = await ana.post('/api/templates/discord/preview', { link: 'https://discord.new/clan123' }); assert.equal(pre.name, 'Clan HQ'); assert.deepEqual(pre.roles.map((r: { name: string }) => r.name), ['Owner', 'Mod', 'Member']); assert.equal(pre.channels.length, 6);
  const { id } = await ana.post('/api/templates/discord', { link: 'https://discord.new/clan123', name: 'My Clan' }, 201), s = await ana.until('server:set', (x) => x.id === id); assert.equal(s.name, 'My Clan'); assert.equal(s.channels.length, 6); assert.equal(s.roles.length, 4);
  const inv = await ana.post(`/api/servers/${id}/invites`, {}, 201); await ben.post(`/api/invites/${inv.code}/join`, {});
  const seen = (await ben.until('server:set', (x) => x.id === id)).channels.map((c: { name: string }) => c.name); assert.ok(seen.includes('general')); assert.ok(!seen.includes('mods'), 'a private channel stays private');
  const ch = s.channels.find((c: { name: string }) => c.name === 'general'); await ben.post(`/api/channels/${ch.id}/messages`, { content: 'hello' }, 201);
  await ana.post(`/api/servers/${id}/delete`, { password: 'correct horse 42' });
});
test('scheduled messages go out once, on time, and only if still allowed', async () => {
  const { tick } = await import('../src/services/later.js'), at = (min: number) => new Date(Date.now() + min * 60_000), sched = async () => (await ana.get('/api/me/later')).scheduled, inGeneral = async () => (await ben.get(`/api/channels/${general}/messages`)).map((m: Any) => m.content);
  await ana.post(`/api/channels/${general}/scheduled`, { content: 'late', sendAt: at(-5).toISOString() }, 400); await ana.post(`/api/channels/${general}/scheduled`, { content: '  ', sendAt: at(5).toISOString() }, 400); await new Client('x').post(`/api/channels/${general}/scheduled`, { content: 'a', sendAt: at(5).toISOString() }, 401);
  const a = await ana.post(`/api/channels/${general}/scheduled`, { content: 'raid at eight', sendAt: at(10).toISOString() }, 201); assert.equal((await ben.get('/api/me/later')).scheduled.length, 0); await ben.del(`/api/scheduled/${a.id}`, 404); await ben.post(`/api/scheduled/${a.id}/send`, {}, 404);
  await tick(at(5)); assert.ok(!(await inGeneral()).includes('raid at eight'));
  ben.log = []; await Promise.all([tick(at(11)), ana.post(`/api/scheduled/${a.id}/send`, {}).catch(() => {})]); await ben.until('message:new', (m) => m.content === 'raid at eight'); await tick(at(12)); assert.equal((await inGeneral()).filter((c: string) => c === 'raid at eight').length, 1); assert.equal((await sched()).length, 0);
  // Changed, then sent early.
  const b = await ana.post(`/api/channels/${general}/scheduled`, { content: 'draft', sendAt: at(10).toISOString() }, 201); await ana.patch(`/api/scheduled/${b.id}`, { content: 'final', sendAt: at(20).toISOString() }); await ana.post(`/api/scheduled/${b.id}/send`); assert.ok((await inGeneral()).includes('final'));
  // The server was off for hours.
  const c = await ben.post(`/api/channels/${general}/scheduled`, { content: 'stale', sendAt: at(1).toISOString() }, 201); ben.log = []; await tick(at(180)); assert.match((await ben.until('later', (e) => !!e.failed)).failed, /server was off/); assert.ok(!(await inGeneral()).includes('stale')); await ben.post(`/api/scheduled/${c.id}/send`); assert.ok((await inGeneral()).includes('stale'));
  // With a file, which must survive the hourly clean-up.
  const d = new FormData(); d.append('file', new Blob(['notes']), 'notes.txt'); const f = await ben.post('/uploads/attachment', d, 201); await ben.post(`/api/channels/${general}/scheduled`, { attachmentIds: [f.id], sendAt: at(2).toISOString() }, 201);
  await db.attachment.update({ where: { id: f.id }, data: { createdAt: new Date(0) } }); await (await import('../src/routes/files.js')).sweepUploads(); ben.log = []; await tick(at(3)); assert.equal((await ben.until('message:new')).attachments[0].filename, 'notes.txt');
  // Timed out before it was due.
  await ben.post(`/api/channels/${general}/scheduled`, { content: 'not allowed', sendAt: at(2).toISOString() }, 201); await db.member.update({ where: { serverId_userId: { serverId: sid, userId: ben.user.id } }, data: { timeoutUntil: at(60) } }); ben.log = []; await tick(at(3)); assert.match((await ben.until('later', (e) => !!e.failed)).failed, /timed out/i);
  await db.member.update({ where: { serverId_userId: { serverId: sid, userId: ben.user.id } }, data: { timeoutUntil: null } }); for (const s of (await ben.get('/api/me/later')).scheduled) await ben.del(`/api/scheduled/${s.id}`);
});
test('saved messages and reminders', async () => {
  const { tick } = await import('../src/services/later.js'), m = await ana.post(`/api/channels/${general}/messages`, { content: 'the build order' }, 201), list = async () => (await ben.get('/api/me/later')).saved as Any[];
  await ben.put(`/api/me/saved/${m.id}`); await ben.put(`/api/me/saved/${m.id}`, { remindAt: new Date(Date.now() + 60_000).toISOString() }); let l = await list(); assert.equal(l.length, 1); assert.equal(l[0].message.content, 'the build order'); assert.equal(l[0].due, false); assert.equal((await ana.get('/api/me/later')).saved.length, 0);
  ben.log = []; await tick(new Date(Date.now() + 120_000)); assert.equal((await ben.until('later', (e) => e.reminders.length)).reminders[0].id, m.id); ben.log = []; await tick(new Date(Date.now() + 180_000)); await ben.never('later');
  // Losing access to the channel hides the text.
  const every = (await db.role.findFirstOrThrow({ where: { serverId: sid, isDefault: true } })).id; await ana.put(`/api/channels/${general}/overwrites`, [{ targetType: 'role', targetId: every, allow: '0', deny: String(P.VIEW_CHANNEL) }]); l = await list(); assert.equal(l[0].message, null); await cat.put(`/api/me/saved/${m.id}`, {}, 404); await ana.put(`/api/channels/${general}/overwrites`, []); assert.ok((await list())[0].message);
  await ana.del(`/api/channels/${general}/messages/${m.id}`); assert.equal((await list()).length, 0);
});
test('banners: big photos and long GIFs are resized, not refused', async () => {
  const up = async (b: Buffer, expect = 201) => { const d = new FormData(); d.append('file', new Blob([new Uint8Array(b)]), 'b'); return ana.post('/uploads/banner', d, expect); }, size = async (u: string) => sharp(Buffer.from(await (await fetch(base + u)).arrayBuffer())).metadata();
  const photo = await up(await sharp({ create: { width: 9500, height: 6400, channels: 3, background: '#84f' } }).jpeg().toBuffer()), p = await size(photo.url); assert.deepEqual([p.width, p.height], [1200, 480]);
  const frames = await Promise.all(Array.from({ length: 40 }, (_, i) => sharp({ create: { width: 1920, height: 1080, channels: 3, background: { r: i * 6, g: 255 - i * 6, b: 90 } } }).png().toBuffer())), gif = await up(await sharp(frames, { join: { animated: true } }).gif().toBuffer()), g = await size(gif.url); assert.ok(gif.animated); assert.equal(g.pages, 40);
  await ana.patch('/api/me', { bannerUrl: gif.url }); assert.equal((await ana.get('/api/me')).bannerUrl, gif.url); await up(Buffer.from('not a picture'), 400);
});
test('uploads are checked by content, and served safely', async () => {
  const up = async (c: Client, kind: string, data: Buffer, name: string, e = 200) => { const f = new FormData(); f.append('file', new Blob([new Uint8Array(data)], { type: 'image/png' }), name); return c.call('POST', `/api/../uploads/${kind}`.replace('/api/..', ''), f, e); };
  const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#80f' } }).png().toBuffer();
  const a = await up(ana, 'attachment', png, '../../evil\u202e.png'); assert.equal(a.width, 40); assert.ok(!a.filename.includes('/') && !a.filename.includes('\u202e'));
  const html = await up(ana, 'attachment', Buffer.from('<script>alert(1)</script>'), 'photo.png'); assert.equal(html.contentType, 'text/plain');
  const r = await fetch(base + html.url); assert.match(r.headers.get('content-disposition')!, /^attachment/); assert.equal(r.headers.get('x-content-type-options'), 'nosniff'); await r.arrayBuffer();
  await up(ana, 'avatar', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'a.png', 400);
  const av = await up(ana, 'avatar', png, 'a.png'); await ana.patch('/api/me', { avatarUrl: av.url, bio: 'hello', accentColor: '#ff00aa' }); assert.equal((await ben.until('user:update', (u) => u.avatarUrl)).avatarUrl, av.url);
  await ana.patch('/api/me', { avatarUrl: 'https://evil.example/x.png' }, 400);
  await ben.post(`/api/channels/${general}/messages`, { attachmentIds: [a.id] }, 400); // someone else's upload
  const m = await ana.post(`/api/channels/${general}/messages`, { attachmentIds: [a.id], spoilers: [a.id] }); assert.ok(m.attachments[0].spoiler);
  const part = await fetch(base + a.url, { headers: { range: 'bytes=0-3' } }); assert.equal(part.status, 206); assert.equal((await part.arrayBuffer()).byteLength, 4);
  assert.equal((await fetch(`${base}/files/attachment/..%2f..%2fdev-secret`)).status, 404);
});
test('direct messages, blocking and groups', async () => {
  const dm = await ana.post('/api/dms', { userIds: [ben.user.id] }); assert.equal((await ben.post('/api/dms', { userIds: [ana.user.id] })).id, dm.id, 'a pair shares one conversation');
  const m = await ana.post(`/api/channels/${dm.id}/messages`, { content: 'private' }); await ben.until('message:new', (x) => x.id === m.id);
  await cat.get(`/api/channels/${dm.id}/messages`, 404);
  await ben.put(`/api/blocks/${ana.user.id}`); await ana.post(`/api/channels/${dm.id}/messages`, { content: 'hello?' }, 403); await ana.post('/api/friends', { to: 'ben' }, 404);
  await ben.del(`/api/blocks/${ana.user.id}`); await ana.post('/api/friends', { to: 'ben' }); await ben.post(`/api/friends/${ana.user.id}/accept`);
  await ana.post('/api/friends', { to: 'cat.x' }); await cat.post(`/api/friends/${ana.user.id}/accept`);
  const g = await ana.post('/api/dms', { userIds: [ben.user.id, cat.user.id], name: 'Trio' }); await cat.until('channel:set', (c) => c.id === g.id);
  await cat.del(`/api/dms/${g.id}/members/${ben.user.id}`, 403); await ana.del(`/api/dms/${g.id}/members/${cat.user.id}`); await cat.until('channel:remove'); await cat.get(`/api/channels/${g.id}/messages`, 404);
  const prof = await ana.get(`/api/users/${ben.user.id}`); assert.equal(prof.mutualServers[0].id, sid);
});
test('voice: join, limits, moderation, calls', async () => {
  const j = await ana.post(`/api/voice/${lounge}/join`, {}); assert.match(j.url, /^ws/); const claims = JSON.parse(Buffer.from(j.token.split('.')[1], 'base64url').toString()); assert.equal(claims.video.room, lounge); assert.equal(claims.sub, ana.user.id);
  assert.equal((await ben.until('voice:state', (v) => v.userId === ana.user.id)).channelId, lounge);
  await ben.post(`/api/voice/${lounge}/join`, {}); await ana.patch(`/api/channels/${lounge}`, { userLimit: 2 });
  ana.sock.emit('voice:update', { selfMute: true, selfDeaf: false, video: false, streaming: true }); assert.ok((await ben.until('voice:state', (v) => v.streaming)).selfMute);
  await ana.patch(`/api/servers/${sid}/members/${ben.user.id}`, { voiceMute: true }); assert.ok((await ana.until('voice:state', (v) => v.userId === ben.user.id && v.serverMute)).serverMute);
  const again = await ben.post(`/api/voice/${lounge}/join`, {}); assert.ok(!JSON.parse(Buffer.from(again.token.split('.')[1], 'base64url').toString()).video.canPublishSources.includes('microphone'), 'a muted member gets no microphone grant');
  await ana.patch(`/api/servers/${sid}/members/${ben.user.id}`, { voiceMute: false });
  await ana.post('/api/voice/move', { userId: ben.user.id, channelId: null }); assert.equal((await ben.until('voice:force')).channelId, null); await cat.post(`/api/voice/${lounge}/join`, {}, 404);
  await ana.post('/api/voice/leave'); await ben.until('voice:leave', (v) => v.userId === ana.user.id);
  const dm = await ana.post('/api/dms', { userIds: [ben.user.id] }); await ana.post(`/api/voice/${dm.id}/join`, {}); assert.deepEqual((await ben.until('call:set', (c) => c.ringing.length)).ringing, [ben.user.id]);
  ben.sock.emit('call:decline', { channelId: dm.id }); assert.deepEqual((await ana.until('call:set', (c) => !c.ringing.length)).ringing, []); await ana.post('/api/voice/leave'); await ben.until('call:end');
});
test('spam limits and reports', async () => {
  let blocked = 0; for (let i = 0; i < 6; i++) { const r = await fetch(`${base}/api/channels/${general}/messages`, { method: 'POST', headers: { authorization: `Bearer ${ben.token}`, 'content-type': 'application/json' }, body: JSON.stringify({ content: 'same text again' }) }); if (r.status === 429) blocked++; } assert.ok(blocked >= 1);
  const [last] = (await ana.get(`/api/channels/${general}/messages?limit=1`)); await ana.post('/api/reports', { messageId: last.id, reason: 'spam' }); await ben.get(`/api/servers/${sid}/reports`, 403);
  const [rep] = await ana.get(`/api/servers/${sid}/reports`); assert.equal(rep.target.username, 'ben'); await ana.patch(`/api/reports/${rep.id}`, { status: 'resolved' });
});
test('links can’t reach the host’s own network', async () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '192.168.1.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1', '0.0.0.0', '100.64.0.1']) assert.ok(!isPublicIp(ip), ip); assert.ok(isPublicIp('1.1.1.1'));
  for (const u of ['http://localhost/', 'http://127.0.0.1/', 'http://[::1]/', 'http://2130706433/', 'http://1.1.1.1:22/', 'file:///etc/passwd']) await assert.rejects(safeFetch(u, '*/*'), u);
  assert.deepEqual(linksIn('see https://a.example/x and `https://b.example` <https://c.example>'), ['https://a.example/x']);
  assert.equal(readMeta('<meta property="og:title" content="Tom &amp; J&#39;s">').title, 'Tom & J\'s');
  assert.equal((await fetch(`${base}/media?u=${encodeURIComponent('http://1.1.1.1/')}&s=bad`)).status, 403);
});
test('ownership transfer, data export, account deletion', async () => {
  await ana.post('/api/auth/delete-account', { password: 'correct horse 42' }, 409);
  await ana.post(`/api/servers/${sid}/transfer`, { userId: ben.user.id, password: 'correct horse 42' }); await ana.patch(`/api/servers/${sid}`, { name: 'x' }, 403);
  const d = await ana.get('/api/me/data'); assert.ok(d.messages.length && !JSON.stringify(d).includes('argon2'));
  await ana.post('/api/auth/delete-account', { password: 'correct horse 42', deleteMessages: true }); await ana.until('session:revoked'); await ana.get('/api/me', 401);
  await new Client('').post('/api/auth/login', { login: 'ana', password: 'correct horse 42' }, 401); assert.equal(await db.user.count({ where: { email: 'ana@example.com' } }), 0);
  const h = await new Client('').get('/health/ready'); assert.ok(h.checks.database.ok && h.checks.voice.ok);
});
