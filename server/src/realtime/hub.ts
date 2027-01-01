import type { Server as HttpServer } from 'node:http';
import { Server as IO } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import type { ClientEvents, Server, ServerEvents } from '@voxora/shared';
import { config } from '../config.js';
import { redis } from '../lib/kv.js';
import { log } from '../lib/log.js';
import { db } from '../db.js';
import { allMembers, bust, bustLocal, ctxFrom, guild, onBust, permsIn, visibleChannels, type MemberCtx } from '../services/access.js';
import { channelOut, memberInclude, memberOut, roleOut } from '../services/serialize.js';
import { has, P } from '@voxora/shared';

interface SocketData { userId: string; sessionId: string }
interface Inter { bust: (serverId: string) => void }
export let io: IO<ClientEvents, ServerEvents, Inter, SocketData>;
export const room = { user: (id: string) => `u:${id}`, server: (id: string) => `s:${id}`, channel: (id: string) => `c:${id}`, session: (id: string) => `x:${id}` };

export function createHub(http: HttpServer) {
  io = new IO(http, {
    cors: { origin: originAllowed, credentials: false }, transports: ['websocket', 'polling'], maxHttpBufferSize: 100_000, pingInterval: 20_000, pingTimeout: 20_000,
    perMessageDeflate: { threshold: 2048 },
  });
  if (redis) io.adapter(createAdapter(redis.duplicate(), redis.duplicate()));
  io.on('bust' as never, bustLocal as never);
  onBust((id) => { if (redis) io.serverSideEmit('bust', id); });
  return io;
}
export function originAllowed(origin: string | undefined, cb: (e: Error | null, ok?: boolean) => void) {
  const dev = !config.isProd && !!origin && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  cb(null, !origin || dev || config.origins.includes(origin));
}

export const toUser = (id: string) => io.to(room.user(id));
export const toUsers = (ids: string[]) => io.to(ids.map(room.user));
export const isOnline = async (id: string) => (await io.in(room.user(id)).fetchSockets()).length > 0;

const counts = async (id: string) => db.member.count({ where: { serverId: id } });
/** One server as a single member sees it: hidden channels are left out entirely. */
export async function serverView(c: MemberCtx, memberCount?: number): Promise<Server> {
  const g = c.guild;
  const me = await db.member.findUniqueOrThrow({ where: { serverId_userId: { serverId: g.id, userId: c.userId } }, include: memberInclude });
  // The cached channel rows don't track the newest message, so read that fresh.
  const vis = visibleChannels(c);
  const last = new Map((await db.channel.findMany({ where: { id: { in: vis.filter((v) => v.type !== 'category').map((v) => v.id) } }, select: { id: true, lastMessageId: true } })).map((r) => [r.id, r.lastMessageId]));
  return {
    id: g.id, name: g.name, description: g.description, iconUrl: g.iconUrl, bannerUrl: g.bannerUrl, isPublic: g.isPublic, ownerId: g.ownerId, createdAt: g.createdAt.toISOString(),
    memberCount: memberCount ?? (await counts(g.id)), roles: g.roles.map(roleOut), me: memberOut(me),
    channels: vis.map((ch) => ({ ...channelOut(ch), lastMessageId: last.get(ch.id) ?? null })),
    emojis: g.emojis.map((e) => ({ id: e.id, serverId: e.serverId, name: e.name, url: e.url, animated: e.animated })),
    sounds: g.sounds.map((s) => ({ id: s.id, serverId: s.serverId, name: s.name, emoji: s.emoji, url: s.url, uploaderId: s.uploaderId })),
  };
}
/** Put a member's sockets in exactly the channel rooms they may see. Losing access leaves the room at once. */
export function syncRooms(c: MemberCtx) {
  const s = io.in(room.user(c.userId));
  s.socketsJoin([room.server(c.guild.id)]);
  const vis = new Set(c.guild.channels.filter((ch) => ch.type !== 'category' && has(permsIn(c, ch), P.VIEW_CHANNEL)).map((ch) => room.channel(ch.id)));
  s.socketsJoin([...vis]);
  const hidden = c.guild.channels.map((ch) => room.channel(ch.id)).filter((r) => !vis.has(r));
  if (hidden.length) s.socketsLeave(hidden);
}
export async function refreshMember(serverId: string, userId: string) {
  bust(serverId);
  const m = await db.member.findUnique({ where: { serverId_userId: { serverId, userId } }, select: { userId: true, timeoutUntil: true, voiceMute: true, voiceDeaf: true, roles: { select: { roleId: true } } } });
  if (!m) return;
  const c = ctxFrom(await guild(serverId), m);
  syncRooms(c);
  toUser(userId).emit('server:set', await serverView(c));
}
const pending = new Map<string, NodeJS.Timeout>();
/** After a change to roles, channels or server details: re-check everyone's access and send each online member their own view. */
export function refreshServer(serverId: string) {
  bust(serverId);
  if (pending.has(serverId)) return;
  pending.set(serverId, setTimeout(async () => {
    pending.delete(serverId);
    try {
      const online = new Set((await io.in(room.server(serverId)).fetchSockets()).map((s) => s.data.userId));
      const members = await allMembers(serverId);
      for (const c of members) if (online.has(c.userId)) { syncRooms(c); toUser(c.userId).emit('server:set', await serverView(c, members.length)); }
    } catch (e) { log.warn('server refresh skipped', { serverId, error: (e as Error).message }); }
  }, 25));
}
export function evict(serverId: string, userIds: string[] | 'all', channelIds: string[]) {
  const target = userIds === 'all' ? io.in(room.server(serverId)) : io.in(userIds.map(room.user));
  target.emit('server:remove', { serverId });
  target.socketsLeave([room.server(serverId), ...channelIds.map(room.channel)]);
}
export const emitMember = async (serverId: string, userId: string) => {
  const m = await db.member.findUnique({ where: { serverId_userId: { serverId, userId } }, include: memberInclude });
  if (m) io.to(room.server(serverId)).emit('member:set', memberOut(m));
};
