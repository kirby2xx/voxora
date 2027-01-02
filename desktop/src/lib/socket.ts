import { io, type Socket } from 'socket.io-client';
import type { ClientEvents, Message, ServerEvents } from '@voxora/shared';
import { prefs } from '../state/prefs';
import { addUsers, channelName, clearData, dropServer, get, historyOf, hydrate, isMuted, levelOf, nameOf, patchMessage, putDm, putHistory, putServer, set, toast, unread } from '../state/store';
import { freshToken, serverUrl, setTokens } from './api';
import { plain } from './markdown';
import { loadLater } from './later';
import { play, ring } from './sounds';
import * as voice from './voice';

let s: Socket<ServerEvents, ClientEvents> | null = null;
export const socket = () => s;
export async function signOut() { const { api } = await import('./api'); await voice.leave(); await api.post('/auth/logout').catch(() => {}); drop(); await setTokens(null); set({ phase: 'auth' }); }
export function drop() { s?.removeAllListeners(); s?.disconnect(); s = null; ring(false); clearData(); set({ connected: false }); }

function announce(m: Message) {
  const g = get(), p = prefs(), c = g.channels[m.channelId]; if (!c || m.author.id === g.me.id || g.relations[m.author.id]?.type === 'blocked') return;
  const direct = !c.serverId, sv = c.serverId ? g.servers[c.serverId] : undefined, hit = direct || m.mentionEveryone || m.mentionUserIds.includes(g.me.id) || m.replyTo?.author.id === g.me.id || m.mentionRoleIds.some((r) => sv?.me.roleIds.includes(r));
  const level = levelOf(g, c), viewing = g.focused && g.channelId === c.id && !g.modals.length; if (isMuted(g, c.id) || (sv && isMuted(g, sv.id)) || level === 'none' || (level === 'mentions' && !hit)) return;
  const rule = g.game ? p.gameRules[g.game.name.toLowerCase()] : undefined; if (rule?.mute || g.me.status === 'dnd' || g.presence[g.me.id]?.status === 'dnd') return;
  if (!viewing && (hit || direct || level === 'all')) play(hit ? 'mention' : 'message');
  if (p.desktopNotify && (!g.focused || p.notifyWhileFocused) && !viewing) window.voxora.notify({ title: direct ? nameOf(g, m.author.id) : `${nameOf(g, m.author.id, c.serverId)} in #${channelName(g, c.id)}`.slice(0, 190), body: (p.notifyPreview ? plain(m.content, g, c.serverId) || (m.gameInvite ? `Wants to play ${m.gameInvite.game}` : 'Sent an attachment') : 'New message').slice(0, 300), tag: c.id });
}

function remind(list: Message[], failed: string | null) {
  const g = get(), quiet = g.me.status === 'dnd';
  for (const m of list) { const c = g.channels[m.channelId], who = nameOf(g, m.author.id, c?.serverId); if (!quiet) play('mention'); toast(`Reminder: ${who}’s message in ${c?.serverId ? '#' : ''}${channelName(g, m.channelId)}`); if (!g.focused && !quiet) window.voxora.notify({ title: 'Reminder', body: (prefs().notifyPreview ? `${who}: ${plain(m.content, g, c?.serverId) || 'Attachment'}` : 'A message you saved').slice(0, 300), tag: 'later' }); }
  if (failed) { toast(`A scheduled message wasn’t sent. ${failed}`, 'bad'); if (!g.focused && !quiet) window.voxora.notify({ title: 'A scheduled message wasn’t sent', body: failed.slice(0, 300), tag: 'later' }); }
}

export function connectSocket() {
  s?.disconnect(); const sk: Socket<ServerEvents, ClientEvents> = io(serverUrl(), { auth: (cb) => { void freshToken().then((token) => cb({ token }), () => cb({ token: '' })); }, transports: ['websocket'], reconnectionDelayMax: 8000 }); s = sk;
  sk.on('connect_error', (e) => { if (e.message === 'unauthorized') void freshToken().then((t) => { if (!t) { drop(); set({ phase: 'auth' }); } else setTimeout(() => sk.connect(), 1500); }).catch(() => setTimeout(() => sk.connect(), 4000)); });
  sk.on('disconnect', () => set({ connected: false }));
  sk.on('later', (e) => { void loadLater(); remind(e.reminders, e.failed); });
  sk.on('ready', (r) => { hydrate(r); void loadLater(); const v = voice.useVoice.getState(); if (v.channelId) void import('./api').then(({ api }) => api.post(`/voice/${v.channelId}/join`, { selfMute: v.mute, selfDeaf: v.deaf, ring: false })).then(() => sk.emit('voice:update', { selfMute: v.mute, selfDeaf: v.deaf, video: v.camera, streaming: !!v.sharing })).catch(() => {}); if (get().game) sk.emit('presence:set', { activity: get().game && { name: get().game!.name, appId: get().game!.appId, startedAt: get().game!.startedAt } }); ringCheck(); });
  sk.on('session:revoked', () => { void voice.leave(false); void setTokens(null); drop(); set({ phase: 'auth' }); toast('You’ve been signed out on this device.'); });
  sk.on('user:self', (me) => set((g) => ({ me, users: { ...g.users, [me.id]: me } }))); sk.on('user:update', (u) => addUsers([u])); sk.on('presence', (p) => set((g) => ({ presence: { ...g.presence, [p.userId]: p } })));
  sk.on('relation:set', (r) => { const was = get().relations[r.user.id]?.type; addUsers([r.user]); set((g) => ({ relations: { ...g.relations, [r.user.id]: r } })); if (r.type === 'incoming') { play('mention'); if (!get().focused) window.voxora.notify({ title: 'New friend request', body: `${r.user.displayName} wants to be friends`, tag: 'friends' }); } if (r.type === 'friend' && was === 'outgoing') toast(`${r.user.displayName} accepted your friend request.`, 'ok'); });
  sk.on('relation:remove', ({ userId }) => set((g) => { const r = { ...g.relations }; delete r[userId]; return { relations: r }; }));
  sk.on('server:set', putServer); sk.on('server:remove', ({ serverId }) => { const n = get().servers[serverId]?.name; dropServer(serverId); if (n) toast(`You’re no longer in ${n}.`); });
  sk.on('member:set', (m) => { addUsers([m.user]); set((g) => ({ members: { ...g.members, [m.serverId]: { ...g.members[m.serverId], [m.userId]: m } }, ...(g.servers[m.serverId] && !g.members[m.serverId]?.[m.userId] ? { servers: { ...g.servers, [m.serverId]: { ...g.servers[m.serverId]!, memberCount: g.servers[m.serverId]!.memberCount + 1 } } } : {}) })); });
  sk.on('member:remove', ({ serverId, userId }) => set((g) => { const l = { ...g.members[serverId] }; delete l[userId]; const sv = g.servers[serverId]; return { members: { ...g.members, [serverId]: l }, ...(!!sv && { servers: { ...g.servers, [serverId]: { ...sv, memberCount: Math.max(1, sv.memberCount - 1) } } }) }; }));
  sk.on('channel:set', putDm); sk.on('channel:remove', ({ channelId }) => set((g) => { const c = { ...g.channels }; delete c[channelId]; return { channels: c, dms: g.dms.filter((d) => d !== channelId), ...(g.channelId === channelId && { channelId: null }) }; }));
  sk.on('message:new', (m) => {
    addUsers([m.author]); const h = historyOf(m.channelId), g = get(), mine = m.author.id === g.me.id;
    if (h.loaded && h.bottom && !h.items.some((x) => x.id === m.id)) putHistory(m.channelId, (x) => ({ items: [...x.items, m].slice(-400), top: x.items.length >= 400 ? false : x.top }));
    set((x) => {
      const typing = { ...x.typing[m.channelId] }; delete typing[m.author.id]; const c = x.channels[m.channelId], r = x.reads[m.channelId] ?? { channelId: m.channelId, lastReadId: null, mentions: 0 }, sv = c?.serverId ? x.servers[c.serverId] : undefined;
      const hit = !mine && (!c?.serverId || m.mentionEveryone || m.mentionUserIds.includes(x.me.id) || m.replyTo?.author.id === x.me.id || m.mentionRoleIds.some((i) => sv?.me.roleIds.includes(i)));
      return { typing: { ...x.typing, [m.channelId]: typing }, pending: mine && m.nonce ? { ...x.pending, [m.channelId]: (x.pending[m.channelId] ?? []).filter((p) => p.nonce !== m.nonce) } : x.pending, channels: c ? { ...x.channels, [m.channelId]: { ...c, lastMessageId: m.id } } : x.channels, reads: { ...x.reads, [m.channelId]: mine ? { ...r, lastReadId: m.id, mentions: 0 } : { ...r, mentions: r.mentions + (hit ? 1 : 0) } }, dms: c && !c.serverId ? [m.channelId, ...x.dms.filter((d) => d !== m.channelId)] : x.dms };
    });
    announce(m);
  });
  sk.on('message:edit', (m) => patchMessage(m.channelId, m.id, () => m)); sk.on('message:embeds', (e) => patchMessage(e.channelId, e.id, (m) => ({ ...m, embeds: e.embeds }))); sk.on('message:pin', (e) => patchMessage(e.channelId, e.id, (m) => ({ ...m, pinned: e.pinned })));
  sk.on('message:delete', ({ channelId, ids }) => putHistory(channelId, (h) => ({ items: h.items.filter((m) => !ids.includes(m.id)).map((m) => (m.replyTo && ids.includes(m.replyTo.id) ? { ...m, replyTo: null, replyMissing: true } : m)) })));
  sk.on('reaction:add', (e) => patchMessage(e.channelId, e.messageId, (m) => { const r = m.reactions.find((x) => x.emoji === e.emoji); return { ...m, reactions: r ? m.reactions.map((x) => (x === r && !x.userIds.includes(e.userId) ? { ...x, count: x.count + 1, userIds: [...x.userIds, e.userId] } : x)) : [...m.reactions, { emoji: e.emoji, count: 1, userIds: [e.userId] }] }; }));
  sk.on('reaction:remove', (e) => patchMessage(e.channelId, e.messageId, (m) => ({ ...m, reactions: m.reactions.map((x) => (x.emoji === e.emoji ? { ...x, count: x.userIds.filter((u) => u !== e.userId).length, userIds: x.userIds.filter((u) => u !== e.userId) } : x)).filter((x) => x.count) })));
  sk.on('typing', ({ channelId, userId }) => { set((g) => ({ typing: { ...g.typing, [channelId]: { ...g.typing[channelId], [userId]: Date.now() } } })); setTimeout(() => set((g) => { const t = g.typing[channelId]; if (!t?.[userId] || Date.now() - t[userId] < 7500) return {}; const n = { ...t }; delete n[userId]; return { typing: { ...g.typing, [channelId]: n } }; }), 8000); });
  sk.on('read', (r) => set((g) => ({ reads: { ...g.reads, [r.channelId]: r } }))); sk.on('notify:set', (n) => set((g) => ({ notify: { ...g.notify, [n.targetId]: n } })));
  sk.on('voice:state', (v) => { const g = get(), was = g.voice[v.userId], me = voice.useVoice.getState().channelId; set((x) => ({ voice: { ...x.voice, [v.userId]: v } })); if (v.userId !== g.me.id && me === v.channelId) { if (was?.channelId !== me) play('join'); else if (v.streaming && !was.streaming) play('stream'); } if (v.userId === g.me.id) voice.onServerMute(); voice.refreshOverlay(); });
  sk.on('voice:leave', ({ userId, channelId }) => { const mine = voice.useVoice.getState().channelId === channelId; set((g) => { const v = { ...g.voice }; if (v[userId]?.channelId === channelId) delete v[userId]; return { voice: v }; }); if (mine && userId !== get().me.id) play('leave'); voice.refreshOverlay(); });
  sk.on('voice:force', ({ channelId, reason }) => { toast(reason); if (channelId) void voice.join(channelId); else void voice.leave(false); });
  sk.on('call:set', (c) => { set((g) => ({ calls: { ...g.calls, [c.channelId]: c } })); ringCheck(); }); sk.on('call:end', ({ channelId }) => { set((g) => { const c = { ...g.calls }; delete c[channelId]; return { calls: c }; }); ringCheck(); });
  sk.on('soundboard', (e) => { if (voice.useVoice.getState().channelId === e.channelId && !prefs().mutedUsers.includes(e.userId)) void voice.playClip(e.url); });
}
export const incoming = (g = get()) => Object.values(g.calls).find((c) => c.ringing.includes(g.me?.id) && voice.useVoice.getState().channelId !== c.channelId);
let notified = '';
function ringCheck() { const c = incoming(), g = get(); ring(!!c && g.me.status !== 'dnd'); if (c && notified !== c.channelId + c.startedAt && !g.focused && g.me.status !== 'dnd') { notified = c.channelId + c.startedAt; window.voxora.notify({ title: 'Incoming call', body: `${nameOf(g, c.startedBy)} is calling`, tag: c.channelId }); } }
export const stopRing = ringCheck;
export function totalBadge() { const g = get(); let n = Object.values(g.relations).filter((r) => r.type === 'incoming').length; for (const id of Object.keys(g.channels)) n += unread(g, id).mentions; return n; }
