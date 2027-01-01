import { basePermissions, channelPermissions, DM_PERMISSIONS, has, P, type PermissionName } from '@voxora/shared';
import { db } from '../db.js';
import { denied, missing } from '../lib/errors.js';
import type { Prisma } from '../db.js';

const guildInclude = { roles: { orderBy: { position: 'asc' } }, channels: { include: { overwrites: true }, orderBy: [{ position: 'asc' }, { id: 'asc' }] }, emojis: true, sounds: true } satisfies Prisma.ServerInclude;
export type Guild = Prisma.ServerGetPayload<{ include: typeof guildInclude }>;

/* Roles, channels and overrides are read on every permission check and change rarely, so they are cached until something changes. */
const cache = new Map<string, Promise<Guild | null>>();
let broadcastBust: (id: string) => void = () => {};
export const onBust = (fn: (id: string) => void) => { broadcastBust = fn; };
export const bustLocal = (id: string) => { cache.delete(id); };
export const bust = (id: string) => { bustLocal(id); broadcastBust(id); };

export async function guild(id: string): Promise<Guild> {
  let p = cache.get(id);
  if (!p) { p = db.server.findUnique({ where: { id }, include: guildInclude }); cache.set(id, p); p.catch(() => cache.delete(id)); }
  const g = await p;
  if (!g) { cache.delete(id); throw missing('That server'); }
  return g;
}

export interface MemberCtx { guild: Guild; userId: string; roleIds: string[]; base: bigint; isOwner: boolean; top: number; timedOut: boolean; voiceMute: boolean; voiceDeaf: boolean }
const memberFields = { userId: true, timeoutUntil: true, voiceMute: true, voiceDeaf: true, roles: { select: { roleId: true } } } satisfies Prisma.MemberSelect;
type MemberRow = Prisma.MemberGetPayload<{ select: typeof memberFields }>;
export function ctxFrom(g: Guild, m: MemberRow): MemberCtx {
  const roleIds = m.roles.map((r) => r.roleId), isOwner = g.ownerId === m.userId;
  return {
    guild: g, userId: m.userId, roleIds, isOwner, base: basePermissions({ isOwner, roles: g.roles, memberRoleIds: roleIds }),
    top: isOwner ? Infinity : Math.max(0, ...g.roles.filter((r) => roleIds.includes(r.id)).map((r) => r.position)),
    timedOut: !!m.timeoutUntil && m.timeoutUntil > new Date(), voiceMute: m.voiceMute, voiceDeaf: m.voiceDeaf,
  };
}
export async function member(serverId: string, userId: string): Promise<MemberCtx> {
  const m = await db.member.findUnique({ where: { serverId_userId: { serverId, userId } }, select: memberFields });
  if (!m) throw missing('That server');
  return ctxFrom(await guild(serverId), m);
}
export async function allMembers(serverId: string): Promise<MemberCtx[]> {
  const g = await guild(serverId);
  return (await db.member.findMany({ where: { serverId }, select: memberFields })).map((m) => ctxFrom(g, m));
}
export async function need(serverId: string, userId: string, ...perms: PermissionName[]) {
  const c = await member(serverId, userId);
  for (const p of perms) if (!has(c.base, P[p])) throw denied();
  return c;
}

export function permsIn(c: MemberCtx, ch: Guild['channels'][number]): bigint {
  const overwrites = ch.overwrites.map((o) => ({ ...o, targetType: o.targetType as 'role' | 'member' }));
  return channelPermissions({ base: c.base, userId: c.userId, memberRoleIds: c.roleIds, defaultRoleId: c.guild.roles.find((r) => r.isDefault)!.id, overwrites, timedOut: c.timedOut });
}
/** Categories show when the member can see the category or anything inside it. */
export function visibleChannels(c: MemberCtx) {
  const seen = new Set(c.guild.channels.filter((ch) => ch.type !== 'category' && has(permsIn(c, ch), P.VIEW_CHANNEL)).map((ch) => ch.id));
  const parents = new Set(c.guild.channels.filter((ch) => seen.has(ch.id)).map((ch) => ch.parentId));
  return c.guild.channels.filter((ch) => seen.has(ch.id) || (ch.type === 'category' && (parents.has(ch.id) || has(c.base, P.MANAGE_CHANNELS))));
}

export interface ChannelCtx { id: string; serverId: string | null; type: string; perms: bigint; member?: MemberCtx; recipientIds: string[]; slowmode: number; bitrate: number; userLimit: number; ownerId: string | null; name: string }
/** The single gate every channel action goes through. Hidden channels look the same as missing ones. */
export async function channel(channelId: string, userId: string, ...perms: PermissionName[]): Promise<ChannelCtx> {
  const c = await db.channel.findUnique({ where: { id: channelId }, include: { recipients: { select: { userId: true } } } });
  if (!c) throw missing('That channel');
  const out: ChannelCtx = { id: c.id, serverId: c.serverId, type: c.type, perms: 0n, recipientIds: c.recipients.map((r) => r.userId), slowmode: c.slowmode, bitrate: c.bitrate, userLimit: c.userLimit, ownerId: c.ownerId, name: c.name };
  if (c.serverId) {
    out.member = await member(c.serverId, userId).catch(() => { throw missing('That channel'); });
    const cached = out.member.guild.channels.find((x) => x.id === channelId);
    if (cached) out.perms = permsIn(out.member, cached);
  } else if (out.recipientIds.includes(userId)) out.perms = DM_PERMISSIONS;
  if (!has(out.perms, P.VIEW_CHANNEL)) throw missing('That channel');
  for (const p of perms) if (!has(out.perms, P[p])) throw denied(out.member?.timedOut ? 'You’re timed out in this server.' : undefined);
  return out;
}
export const blockedBetween = async (a: string, b: string) =>
  (await db.block.count({ where: { OR: [{ blockerId: a, blockedId: b }, { blockerId: b, blockedId: a }] } })) > 0;
export const areFriends = async (a: string, b: string) =>
  (await db.friendship.count({ where: { accepted: true, OR: [{ requesterId: a, addresseeId: b }, { requesterId: b, addresseeId: a }] } })) > 0;
export const shareServer = async (a: string, b: string) =>
  (await db.member.count({ where: { userId: a, server: { members: { some: { userId: b } } } } })) > 0;
