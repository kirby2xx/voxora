import { Router } from 'express';
import { z } from 'zod';
import { ALL_PERMISSIONS, CHANNEL_PERMISSIONS, DEFAULT_PERMISSIONS, has, LIMITS, P, STAFF_PERMISSIONS, type PermissionName } from '@voxora/shared';
import { db } from '../db.js';
import { checkPassword } from '../lib/crypto.js';
import { ApiError, bad, denied, missing, parse } from '../lib/errors.js';
import { newId, shortCode } from '../lib/ids.js';
import { hit, limit } from '../lib/limit.js';
import { removeUrl } from '../lib/storage.js';
import { emitMember, evict, io, refreshMember, refreshServer, room } from '../realtime/hub.js';
import { presencesOf } from '../realtime/presence.js';
import * as voice from '../realtime/voice.js';
import { bust, channel, guild, member, need, permsIn, type Guild, type MemberCtx } from '../services/access.js';
import { audit } from '../services/audit.js';
import { fetchTemplate } from '../services/discordTemplate.js';
import { post } from '../services/messages.js';
import { memberInclude, memberOut, publicUser, roleOut, userSelect } from '../services/serialize.js';
import { auth } from '../services/sessions.js';
import { fileUrl } from './files.js';

export const serverRoutes = Router();
const r = serverRoutes; r.use(auth);
const id = z.string().regex(/^\d{19}$/);
const perms = z.string().regex(/^\d{1,20}$/).transform((s) => BigInt(s) & ALL_PERMISSIONS);
const color = z.string().regex(/^#[0-9a-f]{6}$/i).nullable();
const name = z.string().trim().min(1).max(LIMITS.serverName);
const chName = (type: string, n: string) => (type === 'text' ? n.trim().toLowerCase().replace(/\s+/g, '-').replace(/[#@:`]/g, '').slice(0, LIMITS.channelName) || 'channel' : n.trim());
const pid = (q: { params: Record<string, unknown> }, k = 'id') => { const v = String(q.params[k]); if (!/^\d{19}$/.test(v)) throw missing(); return v; };

r.post('/servers', limit('server-create', 10, 3600), async (req, res) => {
  const b = parse(z.object({ name, iconUrl: fileUrl('icon').nullable().optional() }), req.body), me = req.userId;
  if ((await db.member.count({ where: { userId: me } })) >= LIMITS.serversPerUser) throw bad('You’ve reached the limit of 100 servers.');
  const sid = newId(), text = newId(), vcat = newId();
  await db.server.create({ data: {
    id: sid, name: b.name, iconUrl: b.iconUrl, ownerId: me, members: { create: { userId: me } },
    roles: { create: { id: newId(), name: 'everyone', isDefault: true, permissions: DEFAULT_PERMISSIONS } },
    channels: { create: [{ id: text, type: 'category', name: 'Text', position: 0 }, { id: vcat, type: 'category', name: 'Voice', position: 1 }] },
  } });
  await db.channel.createMany({ data: [
    { id: newId(), serverId: sid, type: 'text', name: 'general', parentId: text, position: 0 }, { id: newId(), serverId: sid, type: 'text', name: 'clips', parentId: text, position: 1 },
    { id: newId(), serverId: sid, type: 'voice', name: 'Lounge', parentId: vcat, position: 0 }, { id: newId(), serverId: sid, type: 'voice', name: 'Squad', parentId: vcat, position: 1, userLimit: 5 },
  ] });
  await refreshMember(sid, me);
  res.status(201).json({ id: sid });
});
/** Shows what a Discord template contains. Nothing is created yet. */
const linkIn = z.string().trim().min(2).max(200);
r.post('/templates/discord/preview', limit('template', 20, 300), async (req, res) => {
  const t = await fetchTemplate(parse(z.object({ link: linkIn }), req.body).link);
  res.json({ name: t.name, notes: t.notes, roles: t.roles.filter((x) => !x.isDefault).reverse().map((x) => ({ name: x.name, color: x.color })), channels: t.channels.map((c) => ({ id: c.id, type: c.type, name: c.name, parentId: c.parentId, position: c.position, locked: t.overwrites.some((o) => o.channelId === c.id && o.deny & P.VIEW_CHANNEL) })) });
});
r.post('/templates/discord', limit('server-create', 10, 3600), async (req, res) => {
  const b = parse(z.object({ link: linkIn, name, iconUrl: fileUrl('icon').nullable().optional() }), req.body), me = req.userId;
  if ((await db.member.count({ where: { userId: me } })) >= LIMITS.serversPerUser) throw bad('You’ve reached the limit of 100 servers.');
  const t = await fetchTemplate(b.link), sid = newId(), cats = t.channels.filter((c) => c.type === 'category'), rest = t.channels.filter((c) => c.type !== 'category');
  await db.$transaction([
    db.server.create({ data: { id: sid, name: b.name, description: t.description, iconUrl: b.iconUrl, ownerId: me, members: { create: { userId: me } } } }), db.role.createMany({ data: t.roles.map((x) => ({ ...x, serverId: sid })) }),
    db.channel.createMany({ data: cats.map((c) => ({ ...c, serverId: sid })) }), db.channel.createMany({ data: rest.map((c) => ({ ...c, serverId: sid })) }), db.overwrite.createMany({ data: t.overwrites }),
  ]);
  await audit(sid, me, 'server.import', { id: sid, name: b.name, changes: { from: 'Discord template', channels: t.channels.length, roles: t.roles.length - 1 } });
  await refreshMember(sid, me); res.status(201).json({ id: sid, notes: t.notes });
});
r.get('/servers/discover', async (req, res) => {
  const q = String(req.query.q ?? '').slice(0, 60);
  const s = await db.server.findMany({ where: { isPublic: true, ...(q && { name: { contains: q, mode: 'insensitive' } }) }, include: { _count: { select: { members: true } }, members: { where: { userId: req.userId }, select: { userId: true } } }, orderBy: { members: { _count: 'desc' } }, take: 50 });
  res.json(s.map((x) => ({ id: x.id, name: x.name, description: x.description, iconUrl: x.iconUrl, bannerUrl: x.bannerUrl, memberCount: x._count.members, joined: x.members.length > 0 })));
});
r.patch('/servers/:id', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_SERVER');
  const b = parse(z.object({ name, description: z.string().trim().max(200), iconUrl: fileUrl('icon').nullable(), bannerUrl: fileUrl('banner').nullable(), isPublic: z.boolean() }).partial().strict(), req.body);
  const g = c.guild;
  await db.server.update({ where: { id: sid }, data: b });
  if (b.iconUrl !== undefined && b.iconUrl !== g.iconUrl) removeUrl(g.iconUrl);
  if (b.bannerUrl !== undefined && b.bannerUrl !== g.bannerUrl) removeUrl(g.bannerUrl);
  await audit(sid, req.userId, 'server.update', { id: sid, name: b.name ?? g.name, changes: { ...b, iconUrl: undefined, bannerUrl: undefined } });
  refreshServer(sid); res.json({ ok: true });
});
const ownerCheck = async (sid: string, userId: string, password: string) => {
  const c = await member(sid, userId);
  if (!c.isOwner) throw denied('Only the owner can do that.');
  await hit('confirm', userId, 10, 600);
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await checkPassword(u.passwordHash, password))) throw new ApiError(403, 'That password isn’t right.', 'bad_password');
  return c;
};
r.post('/servers/:id/delete', async (req, res) => {
  const sid = pid(req); const { guild: g } = await ownerCheck(sid, req.userId, parse(z.object({ password: z.string() }), req.body).password);
  for (const v of await voice.allVoice()) if (v.serverId === sid) await voice.force(v.userId, null, 'This server was deleted.');
  const files = await db.attachment.findMany({ where: { message: { channel: { serverId: sid } } } });
  await db.server.delete({ where: { id: sid } });
  evict(sid, 'all', g.channels.map((c) => c.id)); bust(sid);
  for (const f of files) removeUrl(`/files/${f.key}`);
  await db.attachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } });
  for (const u of [g.iconUrl, g.bannerUrl, ...g.emojis.map((e) => e.url), ...g.sounds.map((s) => s.url), ...g.roles.map((x) => x.iconUrl)]) removeUrl(u);
  res.json({ ok: true });
});
r.post('/servers/:id/transfer', async (req, res) => {
  const sid = pid(req), b = parse(z.object({ userId: id, password: z.string() }), req.body);
  await ownerCheck(sid, req.userId, b.password);
  const t = await db.member.findUnique({ where: { serverId_userId: { serverId: sid, userId: b.userId } }, include: { user: true } });
  if (!t) throw missing('That member');
  await db.server.update({ where: { id: sid }, data: { ownerId: b.userId } });
  await audit(sid, req.userId, 'server.transfer', { id: b.userId, name: t.user.username });
  refreshServer(sid); res.json({ ok: true });
});

/* ---- joining and leaving ---- */
async function joinServer(sid: string, userId: string) {
  const g = await guild(sid);
  if (await db.ban.count({ where: { serverId: sid, userId } })) throw new ApiError(403, 'You’re banned from this server.', 'banned');
  if ((await db.member.count({ where: { userId } })) >= LIMITS.serversPerUser) throw bad('You’ve reached the limit of 100 servers.');
  const made = await db.member.createMany({ data: { serverId: sid, userId }, skipDuplicates: true });
  if (!made.count) return false;
  const given = g.roles.filter((x) => x.autoAssign && !x.isDefault && open(x)); if (given.length) await db.memberRole.createMany({ data: given.map((x) => ({ serverId: sid, userId, roleId: x.id })), skipDuplicates: true });
  await refreshMember(sid, userId); await emitMember(sid, userId);
  const [p] = await presencesOf([userId]); if (p) io.to(room.server(sid)).emit('presence', p);
  const mates = (await db.member.findMany({ where: { serverId: sid }, select: { userId: true } })).map((m) => m.userId);
  for (const x of await presencesOf(mates)) if (x.status !== 'offline') io.to(room.user(userId)).emit('presence', x);
  for (const v of await voice.allVoice()) if (v.serverId === sid) io.to(room.user(userId)).emit('voice:state', v);
  const c = await member(sid, userId);
  const hello = g.channels.find((ch) => ch.type === 'text' && has(permsIn(c, ch), P.VIEW_CHANNEL));
  if (hello) await post({ channelId: hello.id, authorId: userId, type: 'join' });
  return true;
}
r.post('/servers/:id/join', limit('join', 20, 600), async (req, res) => {
  const sid = pid(req); if (!(await guild(sid)).isPublic) throw missing('That server');
  await joinServer(sid, req.userId); res.json({ serverId: sid });
});
export async function removeMember(sid: string, userId: string) {
  const g = await guild(sid);
  const v = await voice.voiceOf(userId); if (v?.serverId === sid) await voice.force(userId, null, 'You’re no longer in that server.');
  await db.$transaction([
    db.member.deleteMany({ where: { serverId: sid, userId } }), db.overwrite.deleteMany({ where: { targetType: 'member', targetId: userId, channel: { serverId: sid } } }),
    db.readState.deleteMany({ where: { userId, channel: { serverId: sid } } }),
  ]);
  evict(sid, [userId], g.channels.map((c) => c.id)); bust(sid);
  io.to(room.server(sid)).emit('member:remove', { serverId: sid, userId });
}
r.post('/servers/:id/leave', async (req, res) => {
  const sid = pid(req); if ((await member(sid, req.userId)).isOwner) throw bad('Transfer ownership or delete the server first.');
  await removeMember(sid, req.userId); res.json({ ok: true });
});
r.get('/servers/:id/invites', async (req, res) => {
  const sid = pid(req); await need(sid, req.userId, 'MANAGE_SERVER');
  const list = await db.invite.findMany({ where: { serverId: sid, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] }, include: { creator: { select: userSelect } }, orderBy: { createdAt: 'desc' } });
  res.json(list.map((i) => ({ ...i, creator: publicUser(i.creator) })));
});
r.post('/servers/:id/invites', limit('invite', 20, 600), async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'CREATE_INVITE');
  const b = parse(z.object({ maxAge: z.number().int().min(0).max(30 * 86400).default(7 * 86400), maxUses: z.number().int().min(0).max(1000).default(0), channelId: id.nullable().default(null) }), req.body);
  if (b.channelId) await channel(b.channelId, req.userId);
  const i = await db.invite.create({ data: { code: shortCode(10), serverId: sid, channelId: b.channelId, creatorId: req.userId, maxUses: b.maxUses, expiresAt: b.maxAge ? new Date(Date.now() + b.maxAge * 1000) : null }, include: { creator: { select: userSelect } } });
  await audit(sid, req.userId, 'invite.create', { id: i.code, name: c.guild.name, changes: { maxAge: b.maxAge, maxUses: b.maxUses } });
  res.status(201).json({ ...i, creator: publicUser(i.creator) });
});
const liveInvite = async (code: string) => {
  const i = await db.invite.findUnique({ where: { code }, include: { creator: { select: userSelect }, server: { include: { _count: { select: { members: true } } } } } });
  if (!i || (i.expiresAt && i.expiresAt < new Date()) || (i.maxUses && i.uses >= i.maxUses)) throw new ApiError(404, 'That invite is invalid or has expired.', 'bad_invite');
  return i;
};
r.get('/invites/:code', limit('invite-look', 60, 600), async (req, res) => {
  const i = await liveInvite(String(req.params.code));
  const ids = (await db.member.findMany({ where: { serverId: i.serverId }, select: { userId: true }, take: 2000 })).map((m) => m.userId);
  res.json({ code: i.code, expiresAt: i.expiresAt, inviter: publicUser(i.creator), joined: ids.includes(req.userId),
    server: { id: i.server.id, name: i.server.name, iconUrl: i.server.iconUrl, bannerUrl: i.server.bannerUrl, description: i.server.description, memberCount: i.server._count.members, onlineCount: (await presencesOf(ids)).filter((p) => p.status !== 'offline').length } });
});
r.post('/invites/:code/join', limit('join', 20, 600), async (req, res) => {
  const i = await liveInvite(String(req.params.code));
  if (await db.member.count({ where: { serverId: i.serverId, userId: req.userId } })) { res.json({ serverId: i.serverId }); return; }
  // Claim the use first, so two people can't both take the last one.
  const claim = await db.invite.updateMany({ where: { code: i.code, ...(i.maxUses && { uses: { lt: i.maxUses } }) }, data: { uses: { increment: 1 } } });
  if (!claim.count) throw new ApiError(404, 'That invite is invalid or has expired.', 'bad_invite');
  try { await joinServer(i.serverId, req.userId); } catch (e) { await db.invite.updateMany({ where: { code: i.code }, data: { uses: { decrement: 1 } } }); throw e; }
  res.json({ serverId: i.serverId, channelId: i.channelId });
});
r.delete('/invites/:code', async (req, res) => {
  const i = await db.invite.findUnique({ where: { code: String(req.params.code) } }); if (!i) throw missing('That invite');
  const c = await member(i.serverId, req.userId);
  if (i.creatorId !== req.userId && !has(c.base, P.MANAGE_SERVER)) throw denied();
  await db.invite.delete({ where: { code: i.code } }); await audit(i.serverId, req.userId, 'invite.delete', { id: i.code }); res.json({ ok: true });
});

/* ---- channels ---- */
r.post('/servers/:id/channels', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_CHANNELS');
  const b = parse(z.object({ type: z.enum(['text', 'voice', 'category']), name: z.string().trim().min(1).max(LIMITS.channelName), parentId: id.nullable().default(null), private: z.boolean().default(false) }), req.body);
  if (c.guild.channels.length >= LIMITS.channelsPerServer) throw bad('This server has reached 200 channels.');
  if (b.parentId && (b.type === 'category' || !c.guild.channels.some((x) => x.id === b.parentId && x.type === 'category'))) throw bad('Pick a category in this server.');
  const sib = c.guild.channels.filter((x) => x.parentId === b.parentId && (b.type === 'category') === (x.type === 'category'));
  const every = c.guild.roles.find((x) => x.isDefault)!;
  const ch = await db.channel.create({ data: { id: newId(), serverId: sid, type: b.type, name: chName(b.type, b.name), parentId: b.parentId, position: Math.max(-1, ...sib.map((x) => x.position)) + 1,
    overwrites: b.private ? { create: [{ targetType: 'role', targetId: every.id, deny: P.VIEW_CHANNEL }, { targetType: 'member', targetId: req.userId, allow: P.VIEW_CHANNEL | P.CONNECT }] } : undefined } });
  await audit(sid, req.userId, 'channel.create', { id: ch.id, name: ch.name, changes: { type: b.type, private: b.private } });
  refreshServer(sid); res.status(201).json({ id: ch.id });
});
r.put('/servers/:id/channels/order', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_CHANNELS');
  const b = parse(z.array(z.object({ id, parentId: id.nullable(), position: z.number().int().min(0).max(500) })).max(LIMITS.channelsPerServer), req.body);
  const all = new Map(c.guild.channels.map((x) => [x.id, x]));
  for (const x of b) {
    const ch = all.get(x.id); if (!ch) throw missing('That channel');
    if (x.parentId && (ch.type === 'category' || all.get(x.parentId)?.type !== 'category')) throw bad('Channels can only go inside categories.');
  }
  await db.$transaction(b.map((x) => db.channel.update({ where: { id: x.id }, data: { parentId: x.parentId, position: x.position } })));
  await audit(sid, req.userId, 'channel.reorder'); refreshServer(sid); res.json({ ok: true });
});
const editable = async (cid: string, userId: string) => {
  const c = await channel(cid, userId, 'MANAGE_CHANNELS'); if (!c.serverId) throw missing('That channel');
  return { ...c, serverId: c.serverId, member: c.member! };
};
r.patch('/channels/:id', async (req, res) => {
  const c = await editable(pid(req), req.userId);
  const b = parse(z.object({ name: z.string().trim().min(1).max(LIMITS.channelName), topic: z.string().trim().max(LIMITS.topic), slowmode: z.number().int().min(0).max(21600), bitrate: z.number().int().min(16000).max(320000), userLimit: z.number().int().min(0).max(99) }).partial().strict(), req.body);
  await db.channel.update({ where: { id: c.id }, data: { ...b, name: b.name && chName(c.type, b.name) } });
  await audit(c.serverId, req.userId, 'channel.update', { id: c.id, name: c.name, changes: b }); refreshServer(c.serverId); res.json({ ok: true });
});
r.delete('/channels/:id', async (req, res) => {
  const c = await editable(pid(req), req.userId);
  for (const v of await voice.inChannel(c.id)) await voice.force(v.userId, null, 'That channel was deleted.');
  const files = await db.attachment.findMany({ where: { message: { channelId: c.id } } });
  await db.channel.delete({ where: { id: c.id } });
  await db.attachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } }); for (const f of files) removeUrl(`/files/${f.key}`);
  await audit(c.serverId, req.userId, 'channel.delete', { id: c.id, name: c.name });
  io.socketsLeave(room.channel(c.id)); refreshServer(c.serverId); res.json({ ok: true });
});
const chMask = CHANNEL_PERMISSIONS.reduce((a, p) => a | P[p], 0n);
r.put('/channels/:id/overwrites', async (req, res) => {
  const c = await editable(pid(req), req.userId); if (!has(c.member.base, P.MANAGE_ROLES)) throw denied();
  const b = parse(z.array(z.object({ targetType: z.enum(['role', 'member']), targetId: id, allow: perms, deny: perms })).max(100), req.body);
  const old = c.member.guild.channels.find((x) => x.id === c.id)!.overwrites;
  const key = (o: { targetType: string; targetId: string }) => `${o.targetType}:${o.targetId}`;
  for (const o of b) {
    o.allow &= chMask; o.deny &= chMask & ~o.allow;
    const prev = old.find((x) => key(x) === key(o));
    // You can only hand out, or take away, what you hold in this channel yourself.
    const changed = (o.allow ^ (prev?.allow ?? 0n)) | (o.deny ^ (prev?.deny ?? 0n));
    if (!(c.perms & P.ADMINISTRATOR) && changed & ~c.perms) throw denied('You can’t change a permission you don’t have here.');
    if (o.targetType === 'role' && !c.member.guild.roles.some((x) => x.id === o.targetId)) throw missing('That role');
  }
  const keep = new Set(b.map(key)); const removed = old.filter((o) => !keep.has(key(o)));
  if (!(c.perms & P.ADMINISTRATOR) && removed.some((o) => (o.allow | o.deny) & ~c.perms)) throw denied('You can’t change a permission you don’t have here.');
  const people = b.filter((o) => o.targetType === 'member').map((o) => o.targetId);
  if (people.length && (await db.member.count({ where: { serverId: c.serverId, userId: { in: people } } })) !== new Set(people).size) throw missing('That member');
  await db.$transaction([db.overwrite.deleteMany({ where: { channelId: c.id } }), db.overwrite.createMany({ data: b.filter((o) => o.allow || o.deny).map((o) => ({ ...o, channelId: c.id })) })]);
  await audit(c.serverId, req.userId, 'channel.permissions', { id: c.id, name: c.name }); refreshServer(c.serverId); await voice.recheckServer(c.serverId); res.json({ ok: true });
});

/* ---- roles ---- */
const roleBody = z.object({ name: z.string().trim().min(1).max(40), color, color2: color, iconUrl: fileUrl('emoji').nullable(), emoji: z.string().trim().min(1).max(16).nullable(), permissions: perms, hoist: z.boolean(), mentionable: z.boolean(), autoAssign: z.boolean(), selfAssign: z.boolean() }).partial().strict();
/** Checked on every change, so a role can't be opened to everyone first and given power afterwards. */
const safeToOpen = (x: { permissions: bigint; autoAssign?: boolean; selfAssign?: boolean }) => { if ((x.autoAssign || x.selfAssign) && x.permissions & STAFF_PERMISSIONS) throw bad('This role has moderator permissions, so it can’t be given on joining or picked by members. Turn those permissions off first.'); };
const open = (x: { permissions: bigint }) => !(x.permissions & STAFF_PERMISSIONS);
/** An icon may be shared with a duplicated role or a server emoji. */
const dropIcon = (g: Guild, rid: string, url: string | null) => { if (url && !g.roles.some((x) => x.id !== rid && x.iconUrl === url) && !g.emojis.some((e) => e.url === url)) removeUrl(url); };
const roleFor = async (sid: string, rid: string, c: MemberCtx) => {
  const role = c.guild.roles.find((x) => x.id === rid); if (!role) throw missing('That role');
  if (!role.isDefault && role.position >= c.top) throw denied('That role is the same as or above your highest one.');
  return role;
};
const grantable = (c: MemberCtx, next: bigint, prev = 0n) => { if (!has(c.base, P.ADMINISTRATOR) && (next ^ prev) & ~c.base) throw denied('You can’t change a permission you don’t have.'); };
r.post('/servers/:id/roles', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_ROLES'), b = parse(roleBody, req.body);
  if (c.guild.roles.length >= LIMITS.rolesPerServer) throw bad('This server has reached 100 roles.');
  grantable(c, b.permissions ?? 0n); safeToOpen({ permissions: 0n, ...b });
  await db.role.updateMany({ where: { serverId: sid, isDefault: false }, data: { position: { increment: 1 } } });
  const x = await db.role.create({ data: { permissions: 0n, ...b, id: newId(), serverId: sid, name: b.name ?? 'new role', position: 1 } });
  await audit(sid, req.userId, 'role.create', { id: x.id, name: x.name }); refreshServer(sid); res.status(201).json(roleOut(x));
});
r.patch('/servers/:id/roles/:rid', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_ROLES'), role = await roleFor(sid, pid(req, 'rid'), c), b = parse(roleBody, req.body);
  if (b.permissions !== undefined) grantable(c, b.permissions, role.permissions);
  if (role.isDefault) for (const k of Object.keys(b) as (keyof typeof b)[]) if (k !== 'permissions' && k !== 'mentionable') delete b[k];
  safeToOpen({ ...role, ...b });
  await db.role.update({ where: { id: role.id }, data: b }); if (b.iconUrl !== undefined && b.iconUrl !== role.iconUrl) dropIcon(c.guild, role.id, role.iconUrl);
  await audit(sid, req.userId, 'role.update', { id: role.id, name: role.name, changes: { ...b, permissions: b.permissions?.toString() } });
  refreshServer(sid); await voice.recheckServer(sid); res.json({ ok: true });
});
r.delete('/servers/:id/roles/:rid', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_ROLES'), role = await roleFor(sid, pid(req, 'rid'), c);
  if (role.isDefault) throw bad('The everyone role can’t be deleted.');
  await db.$transaction([db.role.delete({ where: { id: role.id } }), db.overwrite.deleteMany({ where: { targetType: 'role', targetId: role.id } })]);
  dropIcon(c.guild, role.id, role.iconUrl); await audit(sid, req.userId, 'role.delete', { id: role.id, name: role.name }); refreshServer(sid); await voice.recheckServer(sid); res.json({ ok: true });
});
r.put('/servers/:id/roles/order', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_ROLES');
  const ids = parse(z.array(id).max(LIMITS.rolesPerServer), req.body); // lowest first, without the everyone role
  const cur = c.guild.roles.filter((x) => !x.isDefault);
  if (ids.length !== cur.length || new Set(ids).size !== ids.length || ids.some((x) => !cur.some((y) => y.id === x))) throw bad('The role list changed. Try again.');
  for (const [i, x] of ids.entries()) { const was = cur.find((y) => y.id === x)!.position; if (was !== i + 1 && (was >= c.top || i + 1 >= c.top)) throw denied('You can only reorder roles below your highest one.'); }
  await db.$transaction(ids.map((x, i) => db.role.update({ where: { id: x }, data: { position: i + 1 } })));
  await audit(sid, req.userId, 'role.reorder'); refreshServer(sid); res.json({ ok: true });
});

/** Gives or takes one role for many people at once. */
r.put('/servers/:id/roles/:rid/members', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_ROLES'), role = await roleFor(sid, pid(req, 'rid'), c), list = z.array(id).max(200).default([]), b = parse(z.object({ add: list, remove: list }), req.body);
  if (role.isDefault) throw bad('Everyone already has this role.');
  const who = await db.member.findMany({ where: { serverId: sid, userId: { in: [...b.add, ...b.remove] } }, select: { userId: true, user: { select: { username: true } }, roles: { where: { roleId: role.id }, select: { roleId: true } } } });
  const add = who.filter((m) => b.add.includes(m.userId) && !m.roles.length), gone = who.filter((m) => b.remove.includes(m.userId) && !b.add.includes(m.userId) && m.roles.length);
  await db.$transaction([db.memberRole.createMany({ data: add.map((m) => ({ serverId: sid, userId: m.userId, roleId: role.id })), skipDuplicates: true }), db.memberRole.deleteMany({ where: { serverId: sid, roleId: role.id, userId: { in: gone.map((m) => m.userId) } } })]);
  for (const m of [...add, ...gone]) { await audit(sid, req.userId, 'member.roles', { id: m.userId, name: m.user.username, changes: add.includes(m) ? { added: [role.name], removed: [] } : { added: [], removed: [role.name] } }); await refreshMember(sid, m.userId); await emitMember(sid, m.userId); await voice.recheck(m.userId); }
  res.json({ added: add.length, removed: gone.length });
});
/** Members choosing from the roles the server offers. Anything not on offer is left exactly as it was. */
r.put('/servers/:id/members/me/roles', limit('self-roles', 30, 60), async (req, res) => {
  const sid = pid(req), me = req.userId, c = await member(sid, me), want = new Set(parse(z.object({ roleIds: z.array(id).max(LIMITS.rolesPerServer) }), req.body).roleIds), offered = c.guild.roles.filter((x) => x.selfAssign && !x.isDefault && open(x));
  if ([...want].some((x) => !offered.some((o) => o.id === x))) throw denied('You can’t pick that role.');
  const add = offered.filter((x) => want.has(x.id) && !c.roleIds.includes(x.id)), gone = offered.filter((x) => !want.has(x.id) && c.roleIds.includes(x.id));
  await db.$transaction([db.memberRole.createMany({ data: add.map((x) => ({ serverId: sid, userId: me, roleId: x.id })), skipDuplicates: true }), db.memberRole.deleteMany({ where: { serverId: sid, userId: me, roleId: { in: gone.map((x) => x.id) } } })]);
  if (add.length || gone.length) { await refreshMember(sid, me); await emitMember(sid, me); await voice.recheck(me); } res.json({ ok: true });
});

/* ---- members ---- */
r.get('/servers/:id/members', async (req, res) => {
  const sid = pid(req); await member(sid, req.userId); const q = String(req.query.q ?? '').slice(0, 40), after = String(req.query.after ?? '');
  const list = await db.member.findMany({ where: { serverId: sid, ...(after && { userId: { gt: after } }), ...(q && { OR: [{ nick: { contains: q, mode: 'insensitive' } }, { user: { username: { contains: q, mode: 'insensitive' } } }, { user: { displayName: { contains: q, mode: 'insensitive' } } }] }) }, include: memberInclude, orderBy: { userId: 'asc' }, take: 500 });
  res.json(list.map(memberOut));
});
/** You must outrank someone to act on them, and nobody can act on the owner. */
async function outranks(sid: string, me: string, other: string, ...p: PermissionName[]) {
  const c = await need(sid, me, ...p); const t = await member(sid, other).catch(() => { throw missing('That member'); });
  if (t.isOwner || (me !== other && t.top >= c.top)) throw denied('Their highest role is the same as or above yours.');
  return { c, t, name: (await db.user.findUniqueOrThrow({ where: { id: other } })).username };
}
r.patch('/servers/:id/members/me', async (req, res) => {
  const sid = pid(req); await need(sid, req.userId, 'CHANGE_NICKNAME');
  const b = parse(z.object({ nick: z.string().trim().max(LIMITS.displayName).nullable(), avatarUrl: fileUrl('avatar').nullable(), bannerUrl: fileUrl('banner').nullable(), bio: z.string().max(LIMITS.bio).nullable() }).partial().strict(), req.body);
  const key = { serverId_userId: { serverId: sid, userId: req.userId } }, old = await db.member.findUniqueOrThrow({ where: key });
  await db.member.update({ where: key, data: { ...b, nick: b.nick === '' ? null : b.nick, bio: b.bio === '' ? null : b.bio } });
  if (b.avatarUrl !== undefined && b.avatarUrl !== old.avatarUrl) removeUrl(old.avatarUrl); if (b.bannerUrl !== undefined && b.bannerUrl !== old.bannerUrl) removeUrl(old.bannerUrl);
  await emitMember(sid, req.userId); await refreshMember(sid, req.userId); res.json({ ok: true });
});
r.patch('/servers/:id/members/:uid', async (req, res) => {
  const sid = pid(req), uid = pid(req, 'uid'), key = { serverId_userId: { serverId: sid, userId: uid } };
  const b = parse(z.object({ nick: z.string().trim().max(LIMITS.displayName).nullable(), roleIds: z.array(id).max(50), timeoutMinutes: z.number().int().min(0).max(40320), voiceMute: z.boolean(), voiceDeaf: z.boolean(), reason: z.string().max(300) }).partial().strict(), req.body);
  if (b.nick !== undefined) { const { name } = await outranks(sid, req.userId, uid, 'MANAGE_NICKNAMES'); await db.member.update({ where: key, data: { nick: b.nick || null } }); await audit(sid, req.userId, 'member.nick', { id: uid, name, changes: { nick: b.nick } }); }
  if (b.roleIds) {
    const c = await need(sid, req.userId, 'MANAGE_ROLES'), t = await member(sid, uid);
    const valid = c.guild.roles.filter((x) => !x.isDefault), want = new Set(b.roleIds);
    const diff = valid.filter((x) => want.has(x.id) !== t.roleIds.includes(x.id));
    if (diff.some((x) => x.position >= c.top)) throw denied('You can only give out roles below your highest one.');
    await db.$transaction([db.memberRole.deleteMany({ where: { serverId: sid, userId: uid } }), db.memberRole.createMany({ data: valid.filter((x) => want.has(x.id)).map((x) => ({ serverId: sid, userId: uid, roleId: x.id })) })]);
    if (diff.length) await audit(sid, req.userId, 'member.roles', { id: uid, name: (await db.user.findUniqueOrThrow({ where: { id: uid } })).username, changes: { added: diff.filter((x) => want.has(x.id)).map((x) => x.name), removed: diff.filter((x) => !want.has(x.id)).map((x) => x.name) } });
  }
  if (b.timeoutMinutes !== undefined) {
    const { t, name } = await outranks(sid, req.userId, uid, 'TIMEOUT_MEMBERS'); if (b.timeoutMinutes && has(t.base, P.ADMINISTRATOR)) throw bad('Administrators can’t be timed out.');
    await db.member.update({ where: key, data: { timeoutUntil: b.timeoutMinutes ? new Date(Date.now() + b.timeoutMinutes * 60_000) : null } });
    await audit(sid, req.userId, b.timeoutMinutes ? 'member.timeout' : 'member.timeout_end', { id: uid, name, changes: { minutes: b.timeoutMinutes }, reason: b.reason });
  }
  for (const [k, p] of [['voiceMute', 'MUTE_MEMBERS'], ['voiceDeaf', 'DEAFEN_MEMBERS']] as const) if (b[k] !== undefined) {
    const { name } = await outranks(sid, req.userId, uid, p); await db.member.update({ where: key, data: { [k]: b[k] } }); await audit(sid, req.userId, `member.${k}`, { id: uid, name, changes: { on: b[k] } });
  }
  await refreshMember(sid, uid); await emitMember(sid, uid); await voice.recheck(uid); res.json({ ok: true });
});
r.post('/servers/:id/members/:uid/kick', async (req, res) => {
  const sid = pid(req), uid = pid(req, 'uid'); if (uid === req.userId) throw bad('Use Leave server instead.');
  const { name } = await outranks(sid, req.userId, uid, 'KICK_MEMBERS');
  await removeMember(sid, uid); await audit(sid, req.userId, 'member.kick', { id: uid, name, reason: parse(z.object({ reason: z.string().max(300).optional() }), req.body).reason }); res.json({ ok: true });
});
r.get('/servers/:id/bans', async (req, res) => {
  const sid = pid(req); await need(sid, req.userId, 'BAN_MEMBERS');
  res.json((await db.ban.findMany({ where: { serverId: sid }, include: { user: { select: userSelect } }, orderBy: { createdAt: 'desc' } })).map((b) => ({ user: publicUser(b.user), reason: b.reason, createdAt: b.createdAt })));
});
r.put('/servers/:id/bans/:uid', async (req, res) => {
  const sid = pid(req), uid = pid(req, 'uid'), b = parse(z.object({ reason: z.string().trim().max(300).default(''), deleteHours: z.number().int().min(0).max(168).default(0) }), req.body);
  if (uid === req.userId) throw bad('You can’t ban yourself.');
  const inside = await db.member.count({ where: { serverId: sid, userId: uid } });
  if (inside) await outranks(sid, req.userId, uid, 'BAN_MEMBERS'); else await need(sid, req.userId, 'BAN_MEMBERS');
  const u = await db.user.findUnique({ where: { id: uid } }); if (!u) throw missing('That person');
  await db.ban.upsert({ where: { serverId_userId: { serverId: sid, userId: uid } }, create: { serverId: sid, userId: uid, actorId: req.userId, reason: b.reason }, update: { reason: b.reason } });
  if (inside) await removeMember(sid, uid);
  if (b.deleteHours) {
    const old = await db.message.findMany({ where: { authorId: uid, channel: { serverId: sid }, createdAt: { gt: new Date(Date.now() - b.deleteHours * 3600_000) } }, select: { id: true, channelId: true } });
    await db.message.deleteMany({ where: { id: { in: old.map((m) => m.id) } } });
    for (const cid of new Set(old.map((m) => m.channelId))) io.to(room.channel(cid)).emit('message:delete', { channelId: cid, ids: old.filter((m) => m.channelId === cid).map((m) => m.id) });
  }
  await audit(sid, req.userId, 'member.ban', { id: uid, name: u.username, reason: b.reason, changes: { deleteHours: b.deleteHours } }); res.json({ ok: true });
});
r.delete('/servers/:id/bans/:uid', async (req, res) => {
  const sid = pid(req), uid = pid(req, 'uid'); await need(sid, req.userId, 'BAN_MEMBERS');
  await db.ban.deleteMany({ where: { serverId: sid, userId: uid } }); await audit(sid, req.userId, 'member.unban', { id: uid, name: (await db.user.findUnique({ where: { id: uid } }))?.username }); res.json({ ok: true });
});
r.get('/servers/:id/audit', async (req, res) => {
  const sid = pid(req); await need(sid, req.userId, 'VIEW_AUDIT_LOG'); const before = String(req.query.before ?? ''), action = String(req.query.action ?? '');
  const l = await db.auditLog.findMany({ where: { serverId: sid, ...(before && { id: { lt: before } }), ...(action && { action: { startsWith: action } }) }, include: { actor: { select: userSelect } }, orderBy: { id: 'desc' }, take: 50 });
  res.json(l.map((a) => ({ id: a.id, action: a.action, actor: a.actor && publicUser(a.actor), targetId: a.targetId, targetName: a.targetName, changes: a.changes, reason: a.reason, createdAt: a.createdAt })));
});

/* ---- emoji and sounds ---- */
r.post('/servers/:id/emojis', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_EXPRESSIONS');
  const b = parse(z.object({ name: z.string().regex(/^[a-z0-9_]{2,32}$/i, 'Use 2 to 32 letters, numbers or underscores.'), url: fileUrl('emoji'), animated: z.boolean().default(false) }), req.body);
  if (c.guild.emojis.length >= LIMITS.emojisPerServer) throw bad('This server has reached 200 emoji.');
  const e = await db.emoji.create({ data: { id: newId(), serverId: sid, ...b } }).catch((x) => { if (x.code === 'P2002') throw new ApiError(409, 'An emoji with that name already exists.'); throw x; });
  await audit(sid, req.userId, 'emoji.create', { id: e.id, name: e.name }); refreshServer(sid); res.status(201).json(e);
});
r.delete('/servers/:id/emojis/:eid', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_EXPRESSIONS'), e = c.guild.emojis.find((x) => x.id === req.params.eid); if (!e) throw missing('That emoji');
  await db.emoji.delete({ where: { id: e.id } }); removeUrl(e.url); await audit(sid, req.userId, 'emoji.delete', { id: e.id, name: e.name }); refreshServer(sid); res.json({ ok: true });
});
r.post('/servers/:id/sounds', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_EXPRESSIONS');
  const b = parse(z.object({ name: z.string().trim().min(1).max(32), emoji: z.string().min(1).max(16).default('🔊'), url: fileUrl('sound') }), req.body);
  if (c.guild.sounds.length >= LIMITS.soundsPerServer) throw bad('This server has reached 48 sounds.');
  const s = await db.sound.create({ data: { id: newId(), serverId: sid, uploaderId: req.userId, ...b } }); await audit(sid, req.userId, 'sound.create', { id: s.id, name: s.name }); refreshServer(sid); res.status(201).json(s);
});
r.delete('/servers/:id/sounds/:eid', async (req, res) => {
  const sid = pid(req); const c = await need(sid, req.userId, 'MANAGE_EXPRESSIONS'), s = c.guild.sounds.find((x) => x.id === req.params.eid); if (!s) throw missing('That sound');
  await db.sound.delete({ where: { id: s.id } }); removeUrl(s.url); await audit(sid, req.userId, 'sound.delete', { id: s.id, name: s.name }); refreshServer(sid); res.json({ ok: true });
});
