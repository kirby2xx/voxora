import type { GameInvite, MessageType } from '@voxora/shared';
import { has, P } from '@voxora/shared';
import { db, Prisma } from '../db.js';
import { config } from '../config.js';
import { ApiError, bad, denied } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { kv } from '../lib/kv.js';
import { io, room, toUser } from '../realtime/hub.js';
import { allMembers, blockedBetween, permsIn, type ChannelCtx } from './access.js';
import { addPreviews } from './previews.js';
import { dmInclude, dmOut, messageInclude, messageOut } from './serialize.js';

interface Post {
  channelId: string; authorId: string; type?: MessageType; content?: string; replyToId?: string; attachmentIds?: string[]; spoilers?: string[]; gameInvite?: GameInvite;
  ctx?: ChannelCtx; nonce?: string;
}
/** Mentions are worked out here from the text. What a client claims is never trusted. */
async function mentions(p: Post) {
  const c = p.content ?? '', ctx = p.ctx;
  const plain = c.replace(/```[\s\S]*?```|`[^`]*`/g, '');
  const users = [...new Set([...plain.matchAll(/<@(\d{19})>/g)].map((m) => m[1]!))].slice(0, 30), roles = [...new Set([...plain.matchAll(/<@&(\d{19})>/g)].map((m) => m[1]!))].slice(0, 20);
  if (!ctx) return { users: [], roles: [], everyone: false, notify: [] as string[] };
  if (!ctx.member) { // DMs count every message as unread for the others
    const others = ctx.recipientIds.filter((id) => id !== p.authorId);
    return { users: users.filter((u) => ctx.recipientIds.includes(u)), roles: [], everyone: false, notify: others };
  }
  const g = ctx.member.guild, may = has(ctx.perms, P.MENTION_EVERYONE), everyone = may && /(^|\s)@(everyone|here)\b/.test(plain);
  const okRoles = roles.filter((id) => { const r = g.roles.find((x) => x.id === id); return r && !r.isDefault && (r.mentionable || may); });
  const reply = p.replyToId ? (await db.message.findUnique({ where: { id: p.replyToId }, select: { authorId: true } }))?.authorId : undefined;
  if (!users.length && !okRoles.length && !everyone && !reply) return { users, roles: okRoles, everyone, notify: [] };
  const ch = g.channels.find((x) => x.id === p.channelId)!;
  const people = (await allMembers(g.id)).filter((m) => m.userId !== p.authorId && has(permsIn(m, ch), P.VIEW_CHANNEL));
  const hits = people.filter((m) => everyone || users.includes(m.userId) || m.userId === reply || m.roleIds.some((r) => okRoles.includes(r))).map((m) => m.userId);
  return { users: users.filter((u) => people.some((m) => m.userId === u) || u === p.authorId), roles: okRoles, everyone, notify: hits };
}
/** Rules beyond channel permissions. Checked when a message is sent, and again when a scheduled one goes out. */
export async function mayWrite(c: ChannelCtx, me: string) {
  if (c.type === 'category') throw bad('You can’t post there.');
  if (config.REQUIRE_EMAIL_VERIFICATION && !(await db.user.count({ where: { id: me, emailVerifiedAt: { not: null } } }))) throw new ApiError(403, 'Verify your email before sending messages.', 'verify_email');
  if (c.type === 'dm') { const other = c.recipientIds.find((x) => x !== me); if (other && (await blockedBetween(me, other))) throw denied('You can’t message this person.'); }
}
export async function slowmode(c: ChannelCtx, me: string) {
  if (c.slowmode && !has(c.perms, P.MANAGE_MESSAGES) && (await kv.incr(`slow:${c.id}:${me}`, c.slowmode * 1000)) > 1) throw new ApiError(429, `Slow mode is on. You can post once every ${c.slowmode} seconds.`, 'slowmode');
}
export async function post(p: Post) {
  const id = newId(), m = await mentions(p), content = p.content ?? '';
  await db.$transaction(async (tx) => {
    await tx.message.create({ data: {
      id, channelId: p.channelId, authorId: p.authorId, type: p.type ?? 'default', content, replyToId: p.replyToId, hasReply: !!p.replyToId, mentionUserIds: m.users, mentionRoleIds: m.roles, mentionEveryone: m.everyone,
      extra: p.gameInvite ? { gameInvite: p.gameInvite as unknown as Prisma.InputJsonObject } : undefined,
    } });
    if (p.attachmentIds?.length) {
      const n = await tx.attachment.updateMany({ where: { id: { in: p.attachmentIds }, uploaderId: p.authorId, messageId: null }, data: { messageId: id } });
      if (n.count !== new Set(p.attachmentIds).size) throw Object.assign(new Error('attachment missing'), { code: 'ATTACH' });
      if (p.spoilers?.length) await tx.attachment.updateMany({ where: { id: { in: p.spoilers }, messageId: id }, data: { spoiler: true } });
    }
    await tx.channel.update({ where: { id: p.channelId }, data: { lastMessageId: id } });
    await tx.readState.upsert({ where: { userId_channelId: { userId: p.authorId, channelId: p.channelId } }, create: { userId: p.authorId, channelId: p.channelId, lastReadId: id }, update: { lastReadId: id, mentions: 0 } });
    if (m.notify.length) await tx.$executeRaw`INSERT INTO "ReadState" ("userId","channelId","mentions") SELECT u, ${p.channelId}, 1 FROM unnest(${m.notify}::text[]) AS u
      ON CONFLICT ("userId","channelId") DO UPDATE SET "mentions" = "ReadState"."mentions" + 1`;
  });
  if (p.ctx && !p.ctx.serverId) await reopen(p.channelId);
  const row = await db.message.findUniqueOrThrow({ where: { id }, include: messageInclude });
  const out = { ...messageOut(row), nonce: p.nonce };
  io.to(room.channel(p.channelId)).emit('message:new', out);
  if (content && (!p.ctx || has(p.ctx.perms, P.EMBED_LINKS))) void addPreviews(id, p.channelId, content).catch(() => {});
  return out;
}
/** A closed DM comes back when someone writes in it. */
async function reopen(channelId: string) {
  const closed = await db.channelRecipient.findMany({ where: { channelId, closed: true } });
  if (!closed.length) return;
  await db.channelRecipient.updateMany({ where: { channelId }, data: { closed: false } });
  const c = await db.channel.findUniqueOrThrow({ where: { id: channelId }, include: dmInclude });
  for (const r of closed) { io.in(room.user(r.userId)).socketsJoin(room.channel(channelId)); toUser(r.userId).emit('channel:set', dmOut(c)); }
}
