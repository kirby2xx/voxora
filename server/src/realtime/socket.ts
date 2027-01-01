import { type Activity, type ReadyPayload } from '@voxora/shared';
import { z } from 'zod';
import { db } from '../db.js';
import { ApiError } from '../lib/errors.js';
import { kv } from '../lib/kv.js';
import { log } from '../lib/log.js';
import { verifyAccess } from '../services/sessions.js';
import { member, visibleChannels } from '../services/access.js';
import { relationsOf } from '../services/relations.js';
import { dmInclude, dmOut, selfUser } from '../services/serialize.js';
import { io, room, serverView, syncRooms } from './hub.js';
import * as presence from './presence.js';
import * as voice from './voice.js';

const activityIn = z.object({ name: z.string().min(1).max(80), appId: z.string().regex(/^\d{1,12}$/).optional(), startedAt: z.number() }).nullable();
const presenceIn = z.object({ status: z.enum(['online', 'idle', 'dnd', 'invisible']).optional(), activity: activityIn.optional(), afk: z.boolean().optional() });
const voiceIn = z.object({ selfMute: z.boolean(), selfDeaf: z.boolean(), video: z.boolean(), streaming: z.boolean() });
const idIn = z.object({ channelId: z.string().regex(/^\d{19}$/) });

async function readyFor(userId: string): Promise<ReadyPayload> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const [relations, memberships, dms, reads, notify] = await Promise.all([
    relationsOf(userId), db.member.findMany({ where: { userId }, orderBy: { joinedAt: 'asc' }, select: { serverId: true } }),
    db.channel.findMany({ where: { recipients: { some: { userId, closed: false } } }, include: dmInclude }),
    db.readState.findMany({ where: { userId } }), db.notifySetting.findMany({ where: { userId } }),
  ]);
  const ctxs = await Promise.all(memberships.map((m) => member(m.serverId, userId)));
  ctxs.forEach(syncRooms);
  const servers = await Promise.all(ctxs.map((c) => serverView(c)));
  const visible = new Set([...ctxs.flatMap((c) => visibleChannels(c).map((x) => x.id)), ...dms.map((d) => d.id)]);
  const people = new Set([userId, ...relations.filter((r) => r.type === 'friend').map((r) => r.user.id), ...dms.flatMap((d) => d.recipients.map((r) => r.userId))]);
  const mates = await db.member.findMany({ where: { serverId: { in: servers.map((s) => s.id) } }, select: { userId: true }, distinct: ['userId'] });
  for (const m of mates) people.add(m.userId);
  return {
    user: selfUser(user), relations, servers, dms: dms.map(dmOut),
    readStates: reads.map((r) => ({ channelId: r.channelId, lastReadId: r.lastReadId, mentions: r.mentions })),
    notify: notify.map((n) => ({ targetId: n.targetId, level: n.level as 'all', mutedUntil: n.mutedUntil?.toISOString() ?? null })),
    presences: (await presence.presencesOf([...people])).filter((p) => p.status !== 'offline'),
    voiceStates: (await voice.allVoice()).filter((v) => visible.has(v.channelId)), calls: (await voice.allCalls()).filter((c) => visible.has(c.channelId)),
  };
}

const leaveTimers = new Map<string, NodeJS.Timeout>();
export function wireSockets() {
  io.use(async (s, next) => {
    try {
      const a = await verifyAccess(String(s.handshake.auth.token ?? ''));
      s.data.userId = a.userId; s.data.sessionId = a.sessionId; next();
    } catch { next(new Error('unauthorized')); }
  });
  io.on('connection', async (s) => {
    const { userId, sessionId } = s.data;
    /** One bad event must never take the process down, and floods are dropped quietly. */
    const safe = <A extends unknown[]>(fn: (...a: A) => Promise<unknown> | unknown, name: string, max = 30) => async (...a: A) => {
      try { if ((await kv.incr(`rl:ws:${name}:${userId}`, 10_000)) <= max) await fn(...a); } catch (e) { if (!(e instanceof ApiError) && !(e instanceof z.ZodError)) log.error('socket handler failed', { name, error: (e as Error).message }); }
    };
    s.on('typing', safe((p) => {
      const { channelId } = idIn.parse(p);
      if (s.rooms.has(room.channel(channelId))) s.to(room.channel(channelId)).emit('typing', { channelId, userId });
    }, 'typing', 15));
    s.on('presence:set', safe(async (p) => {
      const v = presenceIn.parse(p);
      if (v.status) await presence.setStatus(userId, v.status);
      if (v.activity !== undefined || v.afk !== undefined) await presence.setConn(userId, s.id, { ...(v.activity !== undefined && { activity: v.activity as Activity | null }), ...(v.afk !== undefined && { afk: v.afk }) });
    }, 'presence'));
    s.on('voice:update', safe((p) => voice.update(userId, voiceIn.parse(p)), 'voice', 60));
    s.on('voice:leave', safe(() => voice.leave(userId), 'voiceleave'));
    s.on('call:decline', safe((p) => voice.decline(userId, idIn.parse(p).channelId), 'decline'));
    s.on('soundboard:play', async (p, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      try {
        if ((await kv.incr(`rl:sb:${userId}`, 10_000)) > 8) throw new ApiError(429, 'Give the soundboard a second.');
        await voice.soundboard(userId, z.string().parse(p?.soundId)); reply({ ok: true, data: null });
      } catch (e) { reply({ ok: false, error: e instanceof ApiError ? e.message : 'Couldn’t play that sound.' }); }
    });
    s.on('ping:rtt', (ack) => { if (typeof ack === 'function') ack(); });
    s.on('disconnect', async () => {
      await presence.disconnect(userId, s.id).catch(() => {});
      // A short network drop shouldn't knock someone out of voice.
      clearTimeout(leaveTimers.get(userId));
      leaveTimers.set(userId, setTimeout(async () => {
        leaveTimers.delete(userId);
        if (!(await io.in(room.user(userId)).fetchSockets()).length) await voice.leave(userId).catch(() => {});
      }, 20_000).unref());
    });
    try {
      await s.join([room.user(userId), room.session(sessionId)]);
      const ready = await readyFor(userId);
      await s.join(ready.dms.map((d) => room.channel(d.id)));
      await presence.connect(userId, s.id);
      const [mine] = await presence.presencesOf([userId]);
      if (mine) ready.presences = [...ready.presences.filter((p) => p.userId !== userId), mine];
      s.emit('ready', ready);
    } catch (e) { log.error('ready failed', { error: (e as Error).message }); s.disconnect(true); }
  });
}
