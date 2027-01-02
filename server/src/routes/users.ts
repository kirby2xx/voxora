import { Router } from 'express';
import { z } from 'zod';
import { LIMITS, PROFILE_BADGES, PROFILE_EFFECTS, type Relation } from '@voxora/shared';
import { db } from '../db.js';
import { ApiError, bad, missing, parse } from '../lib/errors.js';
import { limit } from '../lib/limit.js';
import { removeUrl } from '../lib/storage.js';
import { io, room, toUser } from '../realtime/hub.js';
import * as presence from '../realtime/presence.js';
import { areFriends, blockedBetween, shareServer } from '../services/access.js';
import { privacyOf, publicUser, selfUser, userSelect } from '../services/serialize.js';
import { auth } from '../services/sessions.js';
import { fileUrl } from './files.js';

export const userRoutes = Router();
const r = userRoutes; r.use(auth);
const color = z.string().regex(/^#[0-9a-f]{6}$/i).nullable();

r.get('/me', async (req, res) => { res.json(selfUser(await db.user.findUniqueOrThrow({ where: { id: req.userId } }))); });
r.patch('/me', limit('profile', 30, 60), async (req, res) => {
  const b = parse(z.object({
    displayName: z.string().trim().min(1).max(LIMITS.displayName), bio: z.string().max(LIMITS.bio), customStatus: z.string().trim().max(LIMITS.customStatus), accentColor: color,
    avatarUrl: fileUrl('avatar').nullable(), bannerUrl: fileUrl('banner').nullable(), profileEffect: z.enum(PROFILE_EFFECTS), badges: z.array(z.enum(PROFILE_BADGES)).max(5),
    privacy: z.object({ dmFrom: z.enum(['friends', 'servers', 'everyone']), friendRequestsFrom: z.enum(['everyone', 'mutuals', 'nobody']), showActivity: z.boolean(), readMutuals: z.boolean() }).partial(),
  }).partial().strict(), req.body);
  const old = await db.user.findUniqueOrThrow({ where: { id: req.userId } });
  const u = await db.user.update({ where: { id: req.userId }, data: { ...b, privacy: b.privacy ? { ...privacyOf(old), ...b.privacy } : undefined } });
  if (b.avatarUrl !== undefined && old.avatarUrl !== u.avatarUrl) removeUrl(old.avatarUrl);
  if (b.bannerUrl !== undefined && old.bannerUrl !== u.bannerUrl) removeUrl(old.bannerUrl);
  if (b.privacy?.showActivity !== undefined) await presence.setShowActivity(u.id, b.privacy.showActivity);
  toUser(u.id).emit('user:self', selfUser(u));
  const [fr, ms, dm] = await Promise.all([
    db.friendship.findMany({ where: { OR: [{ requesterId: u.id }, { addresseeId: u.id }] } }), db.member.findMany({ where: { userId: u.id }, select: { serverId: true } }),
    db.channelRecipient.findMany({ where: { userId: u.id }, select: { channelId: true } }),
  ]);
  io.to([...fr.map((f) => room.user(f.requesterId === u.id ? f.addresseeId : f.requesterId)), ...ms.map((m) => room.server(m.serverId)), ...dm.map((d) => room.channel(d.channelId))]).emit('user:update', publicUser(u));
  res.json(selfUser(u));
});
/** Everything the server holds about you, as JSON. */
r.get('/me/data', limit('export', 3, 3600), async (req, res) => {
  const id = req.userId;
  const { passwordHash, totpSecret, backupCodes, ...account } = await db.user.findUniqueOrThrow({ where: { id } });
  const [sessions, friends, blocks, memberships, messages, attachments, reactions, notify, scheduled, saved] = await Promise.all([
    db.session.findMany({ where: { userId: id }, select: { device: true, ip: true, createdAt: true, lastUsedAt: true } }),
    db.friendship.findMany({ where: { OR: [{ requesterId: id }, { addresseeId: id }] } }), db.block.findMany({ where: { blockerId: id } }), db.member.findMany({ where: { userId: id } }),
    db.message.findMany({ where: { authorId: id }, select: { id: true, channelId: true, content: true, createdAt: true, editedAt: true } }),
    db.attachment.findMany({ where: { uploaderId: id }, select: { filename: true, size: true, contentType: true, createdAt: true } }),
    db.reaction.findMany({ where: { userId: id } }), db.notifySetting.findMany({ where: { userId: id } }),
    db.scheduledMessage.findMany({ where: { userId: id } }), db.bookmark.findMany({ where: { userId: id } }),
  ]);
  void passwordHash; void totpSecret; void backupCodes;
  res.setHeader('content-disposition', 'attachment; filename="voxora-data.json"');
  res.json({ account, sessions, friends, blocks, memberships, messages, attachments, reactions, notify, scheduled, saved });
});
r.put('/me/notify/:targetId', async (req, res) => {
  const b = parse(z.object({ level: z.enum(['all', 'mentions', 'none']), mutedUntil: z.iso.datetime().nullable() }), req.body);
  const targetId = parse(z.string().regex(/^\d{19}$/), req.params.targetId), key = { userId_targetId: { userId: req.userId, targetId } };
  await db.notifySetting.upsert({ where: key, create: { userId: req.userId, targetId, ...b }, update: b });
  toUser(req.userId).emit('notify:set', { targetId, ...b }); res.json({ ok: true });
});

r.get('/users/:id', async (req, res) => {
  const id = String(req.params.id), me = req.userId;
  const u = await db.user.findFirst({ where: { id, deletedAt: null }, select: { ...userSelect, privacy: true } });
  if (!u) throw missing('That person');
  const near = id === me || (await areFriends(me, id)) || (await shareServer(me, id)) || (await db.channel.count({ where: { AND: [{ recipients: { some: { userId: id } } }, { recipients: { some: { userId: me } } }] } })) > 0
    || (await db.friendship.count({ where: { OR: [{ requesterId: id, addresseeId: me }, { requesterId: me, addresseeId: id }] } })) > 0;
  if (!near) throw missing('That person');
  const show = id === me || privacyOf(u).readMutuals;
  const ids = async (x: string) => new Set((await db.friendship.findMany({ where: { accepted: true, OR: [{ requesterId: x }, { addresseeId: x }] } })).map((f) => (f.requesterId === x ? f.addresseeId : f.requesterId)));
  let mutualFriends: unknown[] = [];
  if (show && id !== me) {
    const [a, b] = await Promise.all([ids(me), ids(id)]);
    mutualFriends = (await db.user.findMany({ where: { id: { in: [...a].filter((x) => b.has(x)) } }, select: userSelect })).map(publicUser);
  }
  const mutualServers = id === me ? [] : await db.server.findMany({ where: { AND: [{ members: { some: { userId: id } } }, { members: { some: { userId: me } } }] }, select: { id: true, name: true, iconUrl: true } });
  res.json({ user: publicUser(u), mutualFriends, mutualServers });
});

/* ---- friends ---- */
const rel = async (viewer: string, other: string, type: Relation['type']) => {
  const u = await db.user.findUniqueOrThrow({ where: { id: other }, select: userSelect });
  toUser(viewer).emit('relation:set', { user: publicUser(u), type, since: new Date().toISOString() });
};
const drop = (a: string, b: string) => { toUser(a).emit('relation:remove', { userId: b }); toUser(b).emit('relation:remove', { userId: a }); };
r.post('/friends', limit('friend', 20, 600), async (req, res) => {
  const { to } = parse(z.object({ to: z.string().trim().toLowerCase().min(1).max(40) }), req.body), me = req.userId;
  const key = to.replace(/^@/, '');
  const u = await db.user.findFirst({ where: { deletedAt: null, OR: [{ username: key }, { id: key }] } });
  const nope = new ApiError(404, 'Couldn’t send a request to that person. Check the username or ID.', 'not_found');
  if (!u) throw nope;
  if (u.id === me) throw bad('That’s you.');
  if (await db.block.count({ where: { blockerId: me, blockedId: u.id } })) throw bad('Unblock them first.');
  const cur = await db.friendship.findFirst({ where: { OR: [{ requesterId: me, addresseeId: u.id }, { requesterId: u.id, addresseeId: me }] } });
  if (cur?.accepted) throw bad('You’re already friends.');
  if (cur?.requesterId === me) throw bad('You’ve already sent them a request.');
  if (cur) { await accept(me, u.id); res.json({ status: 'friend' }); return; }
  if (await blockedBetween(me, u.id)) throw nope;
  const from = privacyOf(u).friendRequestsFrom;
  if (from === 'nobody' || (from === 'mutuals' && !(await shareServer(me, u.id)))) throw new ApiError(403, 'They aren’t accepting friend requests from you right now.');
  await db.friendship.create({ data: { requesterId: me, addresseeId: u.id } });
  await rel(me, u.id, 'outgoing'); await rel(u.id, me, 'incoming');
  res.json({ status: 'outgoing' });
});
async function accept(me: string, other: string) {
  const n = await db.friendship.updateMany({ where: { requesterId: other, addresseeId: me, accepted: false }, data: { accepted: true, createdAt: new Date() } });
  if (!n.count) throw missing('That request');
  await rel(me, other, 'friend'); await rel(other, me, 'friend'); await presence.introduce(me, other);
}
r.post('/friends/:id/accept', async (req, res) => { await accept(req.userId, String(req.params.id)); res.json({ ok: true }); });
/** Declines, cancels or unfriends, depending on where things stand. */
r.delete('/friends/:id', async (req, res) => {
  const id = String(req.params.id), me = req.userId;
  const n = await db.friendship.deleteMany({ where: { OR: [{ requesterId: me, addresseeId: id }, { requesterId: id, addresseeId: me }] } });
  if (n.count) drop(me, id);
  res.json({ ok: true });
});
r.put('/blocks/:id', async (req, res) => {
  const id = String(req.params.id), me = req.userId;
  if (id === me || !(await db.user.count({ where: { id } }))) throw missing('That person');
  const n = await db.friendship.deleteMany({ where: { OR: [{ requesterId: me, addresseeId: id }, { requesterId: id, addresseeId: me }] } });
  await db.block.upsert({ where: { blockerId_blockedId: { blockerId: me, blockedId: id } }, create: { blockerId: me, blockedId: id }, update: {} });
  if (n.count) drop(me, id);
  await rel(me, id, 'blocked'); res.json({ ok: true });
});
r.delete('/blocks/:id', async (req, res) => {
  await db.block.deleteMany({ where: { blockerId: req.userId, blockedId: String(req.params.id) } });
  toUser(req.userId).emit('relation:remove', { userId: String(req.params.id) }); res.json({ ok: true });
});
