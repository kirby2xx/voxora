import { AccessToken, RoomServiceClient, TrackSource } from 'livekit-server-sdk';
import { has, P, type CallInfo, type VoiceState } from '@voxora/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { ApiError, denied } from '../lib/errors.js';
import { kv } from '../lib/kv.js';
import { log } from '../lib/log.js';
import { channel, type ChannelCtx } from '../services/access.js';
import { io, room, toUser, toUsers } from './hub.js';

const rooms = config.voice ? new RoomServiceClient(config.voice.internal, config.voice.key, config.voice.secret) : null;
const V = 'voice', C = 'calls';
export const voiceOf = async (userId: string): Promise<VoiceState | null> => { const r = await kv.hget(V, userId); return r ? JSON.parse(r) : null; };
export const allVoice = async () => Object.values(await kv.hall(V)).map((r) => JSON.parse(r) as VoiceState);
export const inChannel = async (id: string) => (await allVoice()).filter((v) => v.channelId === id);
export const callOf = async (id: string): Promise<CallInfo | null> => { const r = await kv.hget(C, id); return r ? JSON.parse(r) : null; };
export const allCalls = async () => Object.values(await kv.hall(C)).map((r) => JSON.parse(r) as CallInfo);

/** Everyone who can see the channel sees who is in it. */
const audience = async (ch: { channelId: string; serverId: string | null }) => {
  if (ch.serverId) return io.to(room.channel(ch.channelId));
  const r = await db.channelRecipient.findMany({ where: { channelId: ch.channelId }, select: { userId: true } });
  return toUsers(r.map((x) => x.userId));
};
const save = async (v: VoiceState) => { await kv.hset(V, v.userId, JSON.stringify(v)); (await audience(v)).emit('voice:state', v); };

const grants = (ctx: ChannelCtx, v: Pick<VoiceState, 'serverMute' | 'serverDeaf'>) => {
  const s: TrackSource[] = [];
  if (has(ctx.perms, P.SPEAK) && !v.serverMute) s.push(TrackSource.MICROPHONE);
  if (has(ctx.perms, P.VIDEO)) s.push(TrackSource.CAMERA);
  if (has(ctx.perms, P.STREAM)) s.push(TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO);
  return { canPublish: s.length > 0, canPublishSources: s, canSubscribe: !v.serverDeaf, canPublishData: false };
};

export async function join(userId: string, channelId: string, o: { selfMute: boolean; selfDeaf: boolean; ring: boolean; video: boolean }, reachedAt = '') {
  if (!config.voice) throw new ApiError(503, 'Voice isn’t set up on this server yet. The host needs to configure LiveKit.', 'voice_disabled');
  const ctx = await channel(channelId, userId, 'CONNECT');
  if (ctx.type === 'text' || ctx.type === 'category') throw new ApiError(400, 'That isn’t a voice channel.');
  const here = (await inChannel(channelId)).filter((v) => v.userId !== userId);
  if (ctx.userLimit && here.length >= ctx.userLimit && !has(ctx.perms, P.MOVE_MEMBERS)) throw new ApiError(409, 'That voice channel is full.', 'full');
  const old = await voiceOf(userId);
  if (old && old.channelId !== channelId) await leave(userId);
  const state: VoiceState = {
    userId, channelId, serverId: ctx.serverId, selfMute: o.selfMute, selfDeaf: o.selfDeaf,
    serverMute: !!ctx.member?.voiceMute || !!ctx.member?.timedOut, serverDeaf: !!ctx.member?.voiceDeaf, video: false, streaming: false, joinedAt: old?.channelId === channelId ? old.joinedAt : Date.now(),
  };
  const t = new AccessToken(config.voice.key, config.voice.secret, { identity: userId, ttl: '10m' });
  const g = grants(ctx, state);
  t.addGrant({ room: channelId, roomJoin: true, canPublish: g.canPublish, canPublishSources: g.canPublishSources, canSubscribe: g.canSubscribe, canPublishData: false });
  const token = await t.toJwt();
  await save(state);
  if (!ctx.serverId) await joinCall(ctx, userId, o.ring && !here.length, o.video);
  return { url: config.voice.url.startsWith('auto:') ? `ws://${reachedAt}:${config.voice.url.slice(5)}` : config.voice.url, token, state, bitrate: ctx.bitrate, canSpeak: has(ctx.perms, P.SPEAK), canVideo: has(ctx.perms, P.VIDEO), canStream: has(ctx.perms, P.STREAM) };
}
export async function update(userId: string, p: Pick<VoiceState, 'selfMute' | 'selfDeaf' | 'video' | 'streaming'>) {
  const v = await voiceOf(userId);
  if (v) await save({ ...v, selfMute: !!p.selfMute, selfDeaf: !!p.selfDeaf, video: !!p.video, streaming: !!p.streaming });
}
export async function leave(userId: string) {
  const v = await voiceOf(userId);
  if (!v) return;
  await kv.hdel(V, userId);
  (await audience(v)).emit('voice:leave', { userId, channelId: v.channelId, serverId: v.serverId });
  void rooms?.removeParticipant(v.channelId, userId).catch(() => {});
  if (!v.serverId && !(await inChannel(v.channelId)).length) await endCall(v.channelId);
}
/** Kick out of voice, or send to another channel. The client reconnects on its own when moved. */
export async function force(userId: string, channelId: string | null, reason: string) {
  if (!(await voiceOf(userId))) return;
  if (!channelId) await leave(userId);
  toUser(userId).emit('voice:force', { channelId, reason });
}
/** Re-check a connected member after a role, mute or channel change, and push new limits to LiveKit. */
export async function recheck(userId: string) {
  const v = await voiceOf(userId);
  if (!v) return;
  const ctx = await channel(v.channelId, userId).catch(() => null);
  if (!ctx || !has(ctx.perms, P.CONNECT)) return force(userId, null, 'You no longer have access to that voice channel.');
  const next = { ...v, serverMute: !!ctx.member?.voiceMute || !!ctx.member?.timedOut, serverDeaf: !!ctx.member?.voiceDeaf };
  await rooms?.updateParticipant(v.channelId, userId, { permission: grants(ctx, next) }).catch((e) => log.warn('voice permission update failed', { error: (e as Error).message }));
  if (next.serverMute !== v.serverMute || next.serverDeaf !== v.serverDeaf) await save(next);
}
export const recheckServer = async (serverId: string) => { for (const v of await allVoice()) if (v.serverId === serverId) await recheck(v.userId); };

/* ---- private calls ---- */
const ringTimers = new Map<string, NodeJS.Timeout>();
const saveCall = async (c: CallInfo) => { await kv.hset(C, c.channelId, JSON.stringify(c)); (await audience({ channelId: c.channelId, serverId: null })).emit('call:set', c); };
async function joinCall(ctx: ChannelCtx, userId: string, ring: boolean, video: boolean) {
  const cur = await callOf(ctx.id);
  if (cur) return saveCall({ ...cur, ringing: cur.ringing.filter((id) => id !== userId) });
  const others = ctx.recipientIds.filter((id) => id !== userId);
  const blocks = await db.block.findMany({ where: { OR: [{ blockerId: userId, blockedId: { in: others } }, { blockedId: userId, blockerId: { in: others } }] } });
  const skip = new Set(blocks.flatMap((b) => [b.blockerId, b.blockedId]));
  await saveCall({ channelId: ctx.id, startedBy: userId, ringing: ring ? others.filter((id) => !skip.has(id)) : [], startedAt: Date.now(), video });
  ringTimers.set(ctx.id, setTimeout(async () => { ringTimers.delete(ctx.id); const c = await callOf(ctx.id); if (c?.ringing.length) await saveCall({ ...c, ringing: [] }); }, 45_000));
}
export async function decline(userId: string, channelId: string) { const c = await callOf(channelId); if (c?.ringing.includes(userId)) await saveCall({ ...c, ringing: c.ringing.filter((id) => id !== userId) }); }
async function endCall(channelId: string) {
  clearTimeout(ringTimers.get(channelId)); ringTimers.delete(channelId);
  if (!(await callOf(channelId))) return;
  await kv.hdel(C, channelId);
  (await audience({ channelId, serverId: null })).emit('call:end', { channelId });
}

export async function soundboard(userId: string, soundId: string) {
  const v = await voiceOf(userId);
  if (!v?.serverId) throw new ApiError(400, 'Join a server voice channel first.');
  const ctx = await channel(v.channelId, userId, 'USE_SOUNDBOARD', 'SPEAK');
  if (v.serverMute || v.serverDeaf) throw denied('You’re muted by a moderator.');
  const s = ctx.member!.guild.sounds.find((x) => x.id === soundId);
  if (!s) throw new ApiError(404, 'That sound was removed.');
  toUsers((await inChannel(v.channelId)).filter((x) => !x.selfDeaf && !x.serverDeaf).map((x) => x.userId)).emit('soundboard', { channelId: v.channelId, soundId, userId, url: s.url });
}
export const voiceHealthy = async () => { if (!rooms) return null; try { await rooms.listRooms(['health']); return true; } catch { return false; } };
/** Remove people whose app vanished without saying goodbye. */
export async function reconcileVoice() {
  for (const v of await allVoice()) if (!(await io.in(room.user(v.userId)).fetchSockets()).length) await leave(v.userId);
  for (const c of await allCalls()) if (!(await inChannel(c.channelId)).length) await endCall(c.channelId);
}
