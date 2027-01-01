import { Router } from 'express';
import { z } from 'zod';
import { has, LIMITS, P } from '@voxora/shared';
import { config } from '../config.js';
import { db, type Prisma } from '../db.js';
import { sha256 } from '../lib/crypto.js';
import { ApiError, bad, denied, missing, parse } from '../lib/errors.js';
import { idAt, newId } from '../lib/ids.js';
import { hit, limit } from '../lib/limit.js';
import { kv } from '../lib/kv.js';
import { storage } from '../lib/storage.js';
import { io, room, toUser, toUsers } from '../realtime/hub.js';
import * as voice from '../realtime/voice.js';
import { areFriends, blockedBetween, channel, member, need, shareServer, visibleChannels } from '../services/access.js';
import { audit } from '../services/audit.js';
import { post } from '../services/messages.js';
import { addPreviews } from '../services/previews.js';
import { dmInclude, dmOut, messageInclude, messageOut, privacyOf, publicUser, userSelect } from '../services/serialize.js';
import { auth } from '../services/sessions.js';
import { fileUrl } from './files.js';

export const messageRoutes = Router();
const r = messageRoutes; r.use(auth);
const id = z.string().regex(/^\d{19}$/);
const pid = (q: { params: Record<string, unknown> }, k = 'id') => { const v = String(q.params[k]); if (!/^\d{19}$/.test(v)) throw missing(); return v; };
const text = z.string().max(LIMITS.message, `Messages can be up to ${LIMITS.message} characters.`).transform((s) => s.replace(/\u0000/g, '').trim());

r.get('/channels/:id/messages', async (req, res) => {
  const c = await channel(pid(req), req.userId);
  if (!has(c.perms, P.READ_HISTORY)) { res.json([]); return; }
  const q = parse(z.object({ before: id.optional(), after: id.optional(), around: id.optional(), limit: z.coerce.number().int().min(1).max(100).default(50) }), req.query);
  const where = { channelId: c.id }, find = (w: Prisma.MessageWhereInput, dir: 'asc' | 'desc', take: number) => db.message.findMany({ where: { ...where, ...w }, orderBy: { id: dir }, take, include: messageInclude });
  let rows;
  if (q.around) { const h = Math.floor(q.limit / 2); const [a, b] = await Promise.all([find({ id: { lte: q.around } }, 'desc', h), find({ id: { gt: q.around } }, 'asc', h)]); rows = [...a.reverse(), ...b]; }
  else if (q.after) rows = await find({ id: { gt: q.after } }, 'asc', q.limit);
  else rows = (await find(q.before ? { id: { lt: q.before } } : {}, 'desc', q.limit)).reverse();
  res.json(rows.map(messageOut));
});

async function spamCheck(userId: string, channelId: string, content: string) {
  await hit('msg', userId, 8, 6, 'You’re sending messages too quickly. Slow down a little.');
  await hit('msg-long', userId, 60, 60, 'You’re sending messages too quickly. Take a short break.');
  if (content.length > 3) await hit('msg-same', `${userId}:${sha256(content.toLowerCase())}`, 4, 45, 'You’ve already sent that a few times.');
  if ((content.match(/<@&?\d{19}>/g) ?? []).length > 20) throw bad('That’s too many mentions for one message.');
  void channelId;
}
r.post('/channels/:id/messages', async (req, res) => {
  const c = await channel(pid(req), req.userId, 'SEND_MESSAGES'), me = req.userId;
  if (c.type === 'category') throw bad('You can’t post there.');
  const b = parse(z.object({ content: text.default(''), replyToId: id.optional(), attachmentIds: z.array(id).max(LIMITS.attachmentsPerMessage).default([]), spoilers: z.array(id).max(10).default([]), nonce: z.string().max(40).optional(),
    gameInvite: z.object({ game: z.string().trim().min(1).max(80), appId: z.string().regex(/^\d{1,12}$/).optional(), voiceChannelId: id.nullable().default(null) }).optional() }), req.body);
  if (!b.content && !b.attachmentIds.length && !b.gameInvite) throw bad('Write something first.');
  if (b.attachmentIds.length && !has(c.perms, P.ATTACH_FILES)) throw denied('You can’t attach files here.');
  if (config.REQUIRE_EMAIL_VERIFICATION && !(await db.user.count({ where: { id: me, emailVerifiedAt: { not: null } } }))) throw new ApiError(403, 'Verify your email before sending messages.', 'verify_email');
  if (c.type === 'dm') { const other = c.recipientIds.find((x) => x !== me); if (other && (await blockedBetween(me, other))) throw denied('You can’t message this person.'); }
  await spamCheck(me, c.id, b.content);
  if (c.slowmode && !has(c.perms, P.MANAGE_MESSAGES) && (await kv.incr(`slow:${c.id}:${me}`, c.slowmode * 1000)) > 1) throw new ApiError(429, `Slow mode is on. You can post once every ${c.slowmode} seconds.`, 'slowmode');
  if (b.replyToId && !(await db.message.count({ where: { id: b.replyToId, channelId: c.id } }))) throw missing('The message you’re replying to');
  if (b.gameInvite?.voiceChannelId) await channel(b.gameInvite.voiceChannelId, me, 'CONNECT');
  const m = await post({ channelId: c.id, authorId: me, content: b.content, replyToId: b.replyToId, attachmentIds: b.attachmentIds, spoilers: b.spoilers, nonce: b.nonce, ctx: c, type: b.gameInvite ? 'game_invite' : 'default',
    gameInvite: b.gameInvite && { game: b.gameInvite.game, launchUrl: b.gameInvite.appId ? `steam://run/${b.gameInvite.appId}` : null, voiceChannelId: b.gameInvite.voiceChannelId } })
    .catch((e) => { if (e.code === 'ATTACH') throw bad('One of those uploads is no longer available. Attach it again.'); throw e; });
  res.status(201).json(m);
});
const inChannel = async (cid: string, mid: string) => { const m = await db.message.findFirst({ where: { id: mid, channelId: cid }, include: { attachments: true } }); if (!m) throw missing('That message'); return m; };
r.patch('/channels/:id/messages/:mid', async (req, res) => {
  const c = await channel(pid(req), req.userId, 'SEND_MESSAGES'), m = await inChannel(c.id, pid(req, 'mid'));
  if (m.authorId !== req.userId || m.type !== 'default') throw denied('You can only edit your own messages.');
  await hit('edit', req.userId, 20, 30);
  const { content } = parse(z.object({ content: text }), req.body); if (!content && !m.attachments.length) throw bad('Write something, or delete the message instead.');
  const row = await db.message.update({ where: { id: m.id }, data: { content, editedAt: new Date(), embeds: [] }, include: messageInclude });
  io.to(room.channel(c.id)).emit('message:edit', messageOut(row)); if (has(c.perms, P.EMBED_LINKS)) void addPreviews(m.id, c.id, content).catch(() => {});
  res.json(messageOut(row));
});
async function erase(cid: string, ids: string[]) {
  const files = await db.attachment.findMany({ where: { messageId: { in: ids } } });
  await db.$transaction([db.attachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } }), db.message.deleteMany({ where: { id: { in: ids }, channelId: cid } })]);
  for (const f of files) void storage.del(f.key).catch(() => {});
  io.to(room.channel(cid)).emit('message:delete', { channelId: cid, ids });
}
r.delete('/channels/:id/messages/:mid', async (req, res) => {
  const c = await channel(pid(req), req.userId), m = await inChannel(c.id, pid(req, 'mid')), own = m.authorId === req.userId;
  if (!own && !has(c.perms, P.MANAGE_MESSAGES)) throw denied();
  await erase(c.id, [m.id]);
  if (!own && c.serverId) await audit(c.serverId, req.userId, 'message.delete', { id: m.authorId, name: c.name, changes: { messageId: m.id } });
  res.json({ ok: true });
});
r.post('/channels/:id/messages/bulk-delete', async (req, res) => {
  const c = await channel(pid(req), req.userId, 'MANAGE_MESSAGES'); if (!c.serverId) throw denied();
  const { ids } = parse(z.object({ ids: z.array(id).min(1).max(100) }), req.body);
  await erase(c.id, ids); await audit(c.serverId, req.userId, 'message.bulk_delete', { id: c.id, name: c.name, changes: { count: ids.length } }); res.json({ ok: true });
});
r.put('/channels/:id/messages/:mid/reactions/:emoji', limit('react', 30, 15), async (req, res) => {
  const c = await channel(pid(req), req.userId), m = await inChannel(c.id, pid(req, 'mid')), emoji = String(req.params.emoji), me = req.userId;
  const custom = emoji.match(/^[a-z0-9_]{2,32}:(\d{19})$/i);
  if (custom) { const e = await db.emoji.findUnique({ where: { id: custom[1] } }); if (!e || `${e.name}:${e.id}` !== emoji || !(await db.member.count({ where: { serverId: e.serverId, userId: me } }))) throw missing('That emoji'); }
  else if (emoji.length > 24 || !/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3/u.test(emoji) || /[\p{L}<>&"]/u.test(emoji)) throw bad('That isn’t an emoji.');
  const kinds = await db.reaction.groupBy({ by: ['emoji'], where: { messageId: m.id } });
  if (!kinds.some((k) => k.emoji === emoji)) { if (!has(c.perms, P.ADD_REACTIONS)) throw denied(); if (kinds.length >= LIMITS.reactionsPerMessage) throw bad('That message already has 20 different reactions.'); }
  const n = await db.reaction.createMany({ data: { messageId: m.id, userId: me, emoji }, skipDuplicates: true });
  if (n.count) io.to(room.channel(c.id)).emit('reaction:add', { channelId: c.id, messageId: m.id, emoji, userId: me }); res.json({ ok: true });
});
r.delete('/channels/:id/messages/:mid/reactions/:emoji', async (req, res) => {
  const c = await channel(pid(req), req.userId), mid = pid(req, 'mid'), emoji = String(req.params.emoji); await inChannel(c.id, mid);
  const n = await db.reaction.deleteMany({ where: { messageId: mid, userId: req.userId, emoji } });
  if (n.count) io.to(room.channel(c.id)).emit('reaction:remove', { channelId: c.id, messageId: mid, emoji, userId: req.userId }); res.json({ ok: true });
});
r.get('/channels/:id/pins', async (req, res) => {
  const c = await channel(pid(req), req.userId, 'READ_HISTORY');
  res.json((await db.message.findMany({ where: { channelId: c.id, pinnedAt: { not: null } }, orderBy: { pinnedAt: 'desc' }, include: messageInclude })).map(messageOut));
});
r.put('/channels/:id/messages/:mid/pin', async (req, res) => {
  const c = await channel(pid(req), req.userId), m = await inChannel(c.id, pid(req, 'mid')), { pinned } = parse(z.object({ pinned: z.boolean() }), req.body);
  if (c.serverId && !has(c.perms, P.MANAGE_MESSAGES)) throw denied();
  if (pinned && (await db.message.count({ where: { channelId: c.id, pinnedAt: { not: null } } })) >= LIMITS.pinsPerChannel) throw bad('This channel already has 50 pins. Unpin one first.');
  await db.message.update({ where: { id: m.id }, data: { pinnedAt: pinned ? new Date() : null } });
  io.to(room.channel(c.id)).emit('message:pin', { channelId: c.id, id: m.id, pinned });
  if (pinned && !m.pinnedAt) await post({ channelId: c.id, authorId: req.userId, type: 'pin', replyToId: m.id });
  if (c.serverId) await audit(c.serverId, req.userId, pinned ? 'message.pin' : 'message.unpin', { id: m.id, name: c.name }); res.json({ ok: true });
});
r.post('/channels/:id/read', async (req, res) => {
  const c = await channel(pid(req), req.userId), { lastReadId } = parse(z.object({ lastReadId: id }), req.body), key = { userId_channelId: { userId: req.userId, channelId: c.id } };
  const s = await db.readState.upsert({ where: key, create: { userId: req.userId, channelId: c.id, lastReadId }, update: { lastReadId, mentions: 0 } });
  toUser(req.userId).emit('read', { channelId: c.id, lastReadId: s.lastReadId, mentions: 0 }); res.json({ ok: true });
});
r.get('/search', limit('search', 30, 60), async (req, res) => {
  const q = parse(z.object({ q: z.string().trim().max(200).default(''), serverId: id.optional(), channelId: id.optional(), from: id.optional(), has: z.enum(['file', 'image', 'link', 'pin']).optional(), before: z.iso.date().optional(), after: z.iso.date().optional(), cursor: id.optional() }), req.query);
  let channels: string[];
  if (q.channelId) channels = [(await channel(q.channelId, req.userId, 'READ_HISTORY')).id];
  else if (q.serverId) { const m = await member(q.serverId, req.userId); const { permsIn } = await import('../services/access.js'); channels = visibleChannels(m).filter((c) => has(permsIn(m, c), P.READ_HISTORY)).map((c) => c.id); }
  else channels = (await db.channelRecipient.findMany({ where: { userId: req.userId }, select: { channelId: true } })).map((c) => c.channelId);
  if (!q.q && !q.from && !q.has && !q.before && !q.after) throw bad('Type something to search for.');
  const AND: Prisma.MessageWhereInput[] = q.q.split(/\s+/).filter(Boolean).slice(0, 8).map((w) => ({ content: { contains: w.replace(/[\\%_]/g, '\\$&'), mode: 'insensitive' } }));
  if (q.cursor) AND.push({ id: { lt: q.cursor } }); if (q.before) AND.push({ id: { lt: idAt(Date.parse(q.before)) } }); if (q.after) AND.push({ id: { gte: idAt(Date.parse(q.after) + 86400_000) } });
  if (q.has === 'file') AND.push({ attachments: { some: {} } }); if (q.has === 'image') AND.push({ attachments: { some: { contentType: { startsWith: 'image/' } } } }); if (q.has === 'link') AND.push({ content: { contains: 'http' } }); if (q.has === 'pin') AND.push({ pinnedAt: { not: null } });
  const rows = await db.message.findMany({ where: { channelId: { in: channels }, authorId: q.from, type: { in: ['default', 'game_invite'] }, AND }, orderBy: { id: 'desc' }, take: 25, include: messageInclude });
  res.json(rows.map(messageOut));
});

/* ---- direct messages and groups ---- */
const openTo = async (c: Prisma.ChannelGetPayload<{ include: typeof dmInclude }>, ids: string[]) => { for (const u of ids) { io.in(room.user(u)).socketsJoin(room.channel(c.id)); toUser(u).emit('channel:set', dmOut(c)); } };
r.post('/dms', limit('dm', 30, 600), async (req, res) => {
  const b = parse(z.object({ userIds: z.array(id).min(1).max(LIMITS.groupMembers - 1), name: z.string().trim().max(60).optional() }), req.body), me = req.userId, ids = [...new Set(b.userIds)].filter((x) => x !== me);
  if (!ids.length) throw bad('Pick someone else.');
  if (ids.length === 1) {
    const other = ids[0]!, dmKey = [me, other].sort().join(':');
    let c = await db.channel.findUnique({ where: { dmKey }, include: dmInclude });
    if (!c) {
      const u = await db.user.findFirst({ where: { id: other, deletedAt: null } }); if (!u) throw missing('That person');
      const p = privacyOf(u).dmFrom;
      if ((await blockedBetween(me, other)) || !((await areFriends(me, other)) || p === 'everyone' || (p === 'servers' && (await shareServer(me, other))))) throw denied('They only accept messages from friends.');
      c = await db.channel.upsert({ where: { dmKey }, update: {}, create: { id: newId(), type: 'dm', dmKey, recipients: { create: [{ userId: me }, { userId: other, closed: true }] } }, include: dmInclude });
    } else await db.channelRecipient.update({ where: { channelId_userId: { channelId: c.id, userId: me } }, data: { closed: false } });
    await openTo(c, [me]); res.json(dmOut(c)); return;
  }
  for (const u of ids) if (!(await areFriends(me, u))) throw denied('You can only start a group with friends.');
  const c = await db.channel.create({ data: { id: newId(), type: 'group', name: b.name ?? '', ownerId: me, recipients: { create: [me, ...ids].map((userId) => ({ userId })) } }, include: dmInclude });
  await openTo(c, [me, ...ids]); res.status(201).json(dmOut(c));
});
const group = async (cid: string, userId: string) => { const c = await channel(cid, userId); if (c.type !== 'group') throw bad('That only works in groups.'); return c; };
const resend = async (cid: string) => { const c = await db.channel.findUniqueOrThrow({ where: { id: cid }, include: dmInclude }); toUsers(c.recipients.map((x) => x.userId)).emit('channel:set', dmOut(c)); return c; };
r.patch('/dms/:id', async (req, res) => {
  const c = await group(pid(req), req.userId), b = parse(z.object({ name: z.string().trim().max(60), iconUrl: fileUrl('icon').nullable() }).partial().strict(), req.body);
  await db.channel.update({ where: { id: c.id }, data: b }); await resend(c.id); if (b.name !== undefined) await post({ channelId: c.id, authorId: req.userId, type: 'group', content: b.name ? `named the group **${b.name}**` : 'removed the group name' }); res.json({ ok: true });
});
r.put('/dms/:id/members/:uid', async (req, res) => {
  const c = await group(pid(req), req.userId), uid = pid(req, 'uid');
  if (c.recipientIds.includes(uid)) { res.json({ ok: true }); return; } if (c.recipientIds.length >= LIMITS.groupMembers) throw bad('Groups can have up to 10 people.'); if (!(await areFriends(req.userId, uid))) throw denied('You can only add friends.');
  await db.channelRecipient.create({ data: { channelId: c.id, userId: uid } }); const full = await resend(c.id); await openTo(full, [uid]); await post({ channelId: c.id, authorId: req.userId, type: 'group', content: `added <@${uid}>` }); res.json({ ok: true });
});
async function dropFromGroup(cid: string, uid: string, ownerId: string | null) {
  const v = await voice.voiceOf(uid); if (v?.channelId === cid) await voice.force(uid, null, 'You’re no longer in that group.');
  await db.channelRecipient.deleteMany({ where: { channelId: cid, userId: uid } });
  toUser(uid).emit('channel:remove', { channelId: cid, serverId: null }); io.in(room.user(uid)).socketsLeave(room.channel(cid));
  const left = await db.channelRecipient.findMany({ where: { channelId: cid }, orderBy: { addedAt: 'asc' } });
  if (!left.length) { await db.channel.delete({ where: { id: cid } }); return; }
  if (ownerId === uid) await db.channel.update({ where: { id: cid }, data: { ownerId: left[0]!.userId } }); await resend(cid);
}
r.delete('/dms/:id/members/:uid', async (req, res) => {
  const c = await group(pid(req), req.userId), uid = pid(req, 'uid'); if (c.ownerId !== req.userId || uid === req.userId) throw denied('Only the group’s owner can remove people.');
  await post({ channelId: c.id, authorId: req.userId, type: 'group', content: `removed <@${uid}>` }); await dropFromGroup(c.id, uid, c.ownerId); res.json({ ok: true });
});
/** Closes a DM for you only, or leaves a group. */
r.delete('/dms/:id', async (req, res) => {
  const c = await channel(pid(req), req.userId); if (c.serverId) throw missing();
  if (c.type === 'group') { await post({ channelId: c.id, authorId: req.userId, type: 'group', content: 'left the group' }); await dropFromGroup(c.id, req.userId, c.ownerId); }
  else { await db.channelRecipient.update({ where: { channelId_userId: { channelId: c.id, userId: req.userId } }, data: { closed: true } }); toUser(req.userId).emit('channel:remove', { channelId: c.id, serverId: null }); }
  res.json({ ok: true });
});

/* ---- voice ---- */
r.post('/voice/:id/join', limit('voice', 40, 60), async (req, res) => { res.json(await voice.join(req.userId, pid(req), parse(z.object({ selfMute: z.boolean().default(false), selfDeaf: z.boolean().default(false), ring: z.boolean().default(true), video: z.boolean().default(false) }), req.body), req.hostname)); });
r.post('/voice/leave', async (req, res) => { await voice.leave(req.userId); res.json({ ok: true }); });
/** Move someone to another channel, or disconnect them with channelId null. */
r.post('/voice/move', async (req, res) => {
  const b = parse(z.object({ userId: id, channelId: id.nullable() }), req.body), v = await voice.voiceOf(b.userId);
  if (!v?.serverId) throw missing('That call'); const c = await channel(v.channelId, req.userId, 'MOVE_MEMBERS');
  const name = (await db.user.findUniqueOrThrow({ where: { id: b.userId } })).username;
  if (b.channelId) { const to = await channel(b.channelId, req.userId, 'MOVE_MEMBERS'); if (to.serverId !== v.serverId || to.type !== 'voice') throw bad('Pick a voice channel in the same server.'); await channel(b.channelId, b.userId, 'CONNECT'); await voice.force(b.userId, b.channelId, 'A moderator moved you.'); }
  else await voice.force(b.userId, null, 'A moderator disconnected you.');
  await audit(v.serverId, req.userId, b.channelId ? 'voice.move' : 'voice.disconnect', { id: b.userId, name, changes: { from: c.name } }); res.json({ ok: true });
});

/* ---- reports ---- */
const REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'illegal', 'other'] as const;
r.post('/reports', limit('report', 10, 3600), async (req, res) => {
  const b = parse(z.object({ messageId: id.optional(), userId: id.optional(), serverId: id.optional(), reason: z.enum(REASONS), details: z.string().trim().max(1000).default('') }), req.body);
  let data: Prisma.ReportUncheckedCreateInput = { id: newId(), reporterId: req.userId, reason: b.reason, details: b.details };
  if (b.messageId) { const m = await db.message.findUnique({ where: { id: b.messageId } }); if (!m) throw missing('That message'); const c = await channel(m.channelId, req.userId); data = { ...data, targetId: m.authorId, messageId: m.id, channelId: c.id, serverId: c.serverId, excerpt: m.content.slice(0, 1000) || '(attachment)' }; }
  else if (b.userId) { if (b.serverId) await member(b.serverId, req.userId); if (!(await db.user.count({ where: { id: b.userId } }))) throw missing('That person'); data = { ...data, targetId: b.userId, serverId: b.serverId }; } else throw bad('Nothing to report.');
  await db.report.create({ data }); res.status(201).json({ ok: true });
});
const reportInc = { reporter: { select: userSelect }, target: { select: userSelect } } satisfies Prisma.ReportInclude;
const reportOut = (x: Prisma.ReportGetPayload<{ include: typeof reportInc }>) => ({ ...x, reporter: x.reporter && publicUser(x.reporter), target: x.target && publicUser(x.target) });
const adminOnly = async (u: string) => { if (!(await db.user.count({ where: { id: u, isAdmin: true } }))) throw denied('Only this server’s host can see that.'); };
r.get('/servers/:id/reports', async (req, res) => { const sid = pid(req); await need(sid, req.userId, 'VIEW_AUDIT_LOG'); res.json((await db.report.findMany({ where: { serverId: sid }, include: reportInc, orderBy: [{ status: 'desc' }, { id: 'desc' }], take: 100 })).map(reportOut)); });
r.get('/admin/reports', async (req, res) => { await adminOnly(req.userId); res.json((await db.report.findMany({ where: { serverId: null }, include: reportInc, orderBy: { id: 'desc' }, take: 100 })).map(reportOut)); });
r.patch('/reports/:id', async (req, res) => {
  const x = await db.report.findUnique({ where: { id: pid(req) } }); if (!x) throw missing('That report'); if (x.serverId) await need(x.serverId, req.userId, 'VIEW_AUDIT_LOG', 'MANAGE_MESSAGES'); else await adminOnly(req.userId);
  const { status } = parse(z.object({ status: z.enum(['open', 'resolved', 'dismissed']) }), req.body); await db.report.update({ where: { id: x.id }, data: { status } }); if (x.serverId) await audit(x.serverId, req.userId, `report.${status}`, { id: x.id }); res.json({ ok: true });
});

/* ---- GIF search ---- */
r.get('/gifs', limit('gifs', 60, 60), async (req, res) => {
  if (!config.GIPHY_API_KEY) throw new ApiError(503, 'GIF search needs a Giphy key. The host can add one. You can still paste or upload GIFs.', 'gifs_disabled');
  const q = String(req.query.q ?? '').slice(0, 50);
  const u = new URL(`https://api.giphy.com/v1/gifs/${q ? 'search' : 'trending'}`); u.search = new URLSearchParams({ api_key: config.GIPHY_API_KEY, limit: '30', rating: 'pg-13', ...(q && { q }) }).toString();
  const a = await fetch(u, { signal: AbortSignal.timeout(8000) }).catch(() => null); if (!a?.ok) throw new ApiError(502, 'Giphy didn’t answer. Try again shortly.');
  type G = { id: string; title: string; images: { fixed_width: { url: string; width: string; height: string }; original: { url: string } } };
  const { proxied } = await import('./files.js');
  res.json(((await a.json()) as { data: G[] }).data.map((g) => ({ id: g.id, title: g.title, preview: proxied(g.images.fixed_width.url), width: +g.images.fixed_width.width, height: +g.images.fixed_width.height, url: g.images.original.url.split('?')[0] })));
});
