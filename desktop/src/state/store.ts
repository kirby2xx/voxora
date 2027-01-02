import { create } from 'zustand';
import { useShallow } from 'zustand/react/shallow';
import {
  basePermissions, channelPermissions, DM_PERMISSIONS, has, P, type CallInfo, type Channel, type Later, type Member, type Message, type NotifySetting, type PermissionName, type Presence, type PublicUser, type ReadState, type ReadyPayload, type Relation, type Scheduled, type SelfUser, type Server, type ServerInfo, type VoiceState,
} from '@voxora/shared';
import type { HostStatus, RunningGame, UpdateStatus } from '../../electron/api';

export interface History { items: Message[]; top: boolean; bottom: boolean; loading: boolean; loaded: boolean }
export type Pending = Message & { failed?: string; sending?: boolean };
export type Modal =
  | { t: 'createServer' } | { t: 'join'; code?: string } | { t: 'invite'; serverId: string } | { t: 'createChannel'; serverId: string; parentId: string | null; type: 'text' | 'voice' | 'category' } | { t: 'channel'; channelId: string } | { t: 'server'; serverId: string; tab?: string }
  | { t: 'settings'; tab?: string } | { t: 'screen' } | { t: 'group'; channelId?: string } | { t: 'report'; messageId?: string; userId?: string; serverId?: string; name: string } | { t: 'image'; url: string; name: string } | { t: 'switcher' } | { t: 'serverProfile'; serverId: string } | { t: 'gameInvite' } | { t: 'pickRoles'; serverId: string } | { t: 'later'; tab?: 'saved' | 'scheduled' } | { t: 'remind'; message: Message } | { t: 'schedule'; channelId: string; content: string; files: number; extra?: { replyToId?: string; attachmentIds: string[]; spoilers: string[] }; edit?: Scheduled; done?: () => void } | { t: 'verify' }
  | { t: 'confirm'; title: string; body: string; yes: string; danger?: boolean; input?: { label: string; placeholder?: string }; run: (v: string) => Promise<unknown> | unknown };
export interface Toast { id: number; text: string; kind: 'info' | 'bad' | 'ok' }
export interface Popover { userId: string; serverId: string | null; x: number; y: number }

export interface State {
  phase: 'boot' | 'server' | 'host' | 'auth' | 'loading' | 'ready' | 'offline'; connected: boolean; bootError: string; info: ServerInfo | null;
  me: SelfUser; users: Record<string, PublicUser>; relations: Record<string, Relation>; servers: Record<string, Server>; order: string[]; members: Record<string, Record<string, Member>>; channels: Record<string, Channel>; dms: string[];
  presence: Record<string, Presence>; voice: Record<string, VoiceState>; calls: Record<string, CallInfo>; reads: Record<string, ReadState>; notify: Record<string, NotifySetting>; history: Record<string, History>; pending: Record<string, Pending[]>; typing: Record<string, Record<string, number>>;
  serverId: string | null; channelId: string | null; lastChannel: Record<string, string>; homeTab: 'friends' | 'discover'; panel: 'none' | 'pins' | 'search'; reply: Message | null; editing: string | null; jump: string | null; stage: boolean;
  modals: Modal[]; toasts: Toast[]; popover: Popover | null; focused: boolean; game: RunningGame | null; update: UpdateStatus; host: HostStatus | null; link: string; newcomer: boolean; invite: string;
  /** Null while loading, or when the server is too old to have it. */
  later: Later | null;
  /** Looking at a server the way someone with these roles would. Only changes what this app shows. */
  viewAs: { serverId: string; roleIds: string[] } | null;
}
const blank = {
  me: null as unknown as SelfUser, users: {}, relations: {}, servers: {}, order: [], members: {}, channels: {}, dms: [], presence: {}, voice: {}, calls: {}, reads: {}, notify: {}, history: {}, pending: {}, typing: {},
  serverId: null, channelId: null, lastChannel: {}, homeTab: 'friends' as const, panel: 'none' as const, reply: null, editing: null, jump: null, stage: false, modals: [], popover: null, later: null, viewAs: null,
};
export const useStore = create<State>()(() => ({ phase: 'boot', connected: false, bootError: '', info: null, toasts: [], focused: true, game: null, update: { state: 'idle' }, host: null, link: '', newcomer: false, invite: '', ...blank }));
export const get = useStore.getState, set = useStore.setState;
export const clearData = () => set({ ...blank });

/** The parts lists and badges depend on. Leaves out messages and typing, so chatter doesn't redraw the sidebars. */
export const useLook = () => useStore(useShallow((s) => ({ me: s.me, users: s.users, servers: s.servers, channels: s.channels, members: s.members, voice: s.voice, reads: s.reads, notify: s.notify, relations: s.relations, dms: s.dms, calls: s.calls, presence: s.presence, channelId: s.channelId, homeTab: s.homeTab, viewAs: s.viewAs }))) as State;

/* ---- lookups ---- */
export const isFriend = (id: string) => get().relations[id]?.type === 'friend';
export function permsFor(s: State, channelId: string): bigint {
  const c = s.channels[channelId]; if (!c) return 0n; if (!c.serverId) return DM_PERMISSIONS; const sv = s.servers[c.serverId]; if (!sv) return 0n;
  const as = s.viewAs?.serverId === sv.id ? s.viewAs : null; if (as) return channelPermissions({ base: serverPerms(sv, s.me.id), userId: '', memberRoleIds: as.roleIds, defaultRoleId: sv.roles.find((r) => r.isDefault)?.id ?? '', overwrites: c.overwrites });
  return channelPermissions({ base: serverPerms(sv, s.me.id), userId: s.me.id, memberRoleIds: sv.me.roleIds, defaultRoleId: sv.roles.find((r) => r.isDefault)?.id ?? '', overwrites: c.overwrites, timedOut: !!sv.me.timeoutUntil && Date.parse(sv.me.timeoutUntil) > Date.now() });
}
export const serverPerms = (sv: Server, me: string) => { const as = get().viewAs; return as?.serverId === sv.id ? basePermissions({ isOwner: false, roles: sv.roles, memberRoleIds: as.roleIds }) : basePermissions({ isOwner: sv.ownerId === me, roles: sv.roles, memberRoleIds: sv.me.roleIds }); };
export const can = (s: State, channelId: string, p: PermissionName) => has(permsFor(s, channelId), P[p]);
export const canServer = (s: State, serverId: string, p: PermissionName) => { const sv = s.servers[serverId]; return !!sv && has(serverPerms(sv, s.me.id), P[p]); };
export const nameOf = (s: State, userId: string, serverId?: string | null) => (serverId ? s.members[serverId]?.[userId]?.nick : null) ?? s.users[userId]?.displayName ?? 'Unknown';
export const avatarOf = (s: State, userId: string, serverId?: string | null) => (serverId ? s.members[serverId]?.[userId]?.avatarUrl : null) ?? s.users[userId]?.avatarUrl ?? null;
export function dmName(s: State, c: Channel) { const o = (c.recipients ?? []).filter((r) => r.id !== s.me.id); return c.type === 'group' && c.name ? c.name : o.map((r) => s.users[r.id]?.displayName ?? r.displayName).join(', ') || 'Empty group'; }
export const channelName = (s: State, id: string) => { const c = s.channels[id]; return !c ? 'unknown' : c.serverId ? c.name : dmName(s, c); };
export function topRole(sv: Server | undefined, roleIds: string[], ok: (r: Server['roles'][number]) => boolean) { return sv?.roles.filter((r) => roleIds.includes(r.id) && ok(r)).sort((a, b) => b.position - a.position)[0]; }

const muted = (n: NotifySetting | undefined) => !!n?.mutedUntil && Date.parse(n.mutedUntil) > Date.now();
export const isMuted = (s: State, id: string) => muted(s.notify[id]);
export const levelOf = (s: State, c: Channel) => s.notify[c.id]?.level ?? (c.serverId ? s.notify[c.serverId]?.level : undefined) ?? 'all';
export function unread(s: State, id: string): { unread: boolean; mentions: number } {
  const c = s.channels[id], r = s.reads[id]; if (!c || c.type === 'category') return { unread: false, mentions: 0 };
  const quiet = isMuted(s, id) || (!!c.serverId && isMuted(s, c.serverId));
  return { unread: !quiet && !!c.lastMessageId && c.lastMessageId > (r?.lastReadId ?? (c.serverId ? joinMark(s, c.serverId) : '0')), mentions: quiet && c.serverId ? 0 : r?.mentions ?? 0 };
}
/** Messages from before you joined don't count as unread. */
const joinMark = (s: State, serverId: string) => (((BigInt(Date.parse(s.servers[serverId]?.me.joinedAt ?? '') || 0) - 1420070400000n) << 22n)).toString().padStart(19, '0');
export function serverUnread(s: State, id: string) { let u = false, m = 0; for (const c of s.servers[id]?.channels ?? []) { const x = unread(s, c.id); u ||= x.unread; m += x.mentions; } return { unread: u, mentions: m }; }

/* ---- changes ---- */
export const addUsers = (list: PublicUser[]) => set((s) => { let c = false; const u = { ...s.users }; for (const x of list) if (u[x.id] !== x) { u[x.id] = x; c = true; } return c ? { users: u } : {}; });
export const open = (m: Modal) => set((s) => ({ modals: [...s.modals, m], popover: null }));
export const close = () => set((s) => ({ modals: s.modals.slice(0, -1) }));
let tid = 0;
export function toast(text: string, kind: Toast['kind'] = 'info') { const id = ++tid; set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind }] })); setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), kind === 'bad' ? 7000 : 4000); }
export const fail = (e: unknown) => { if ((e as Error)?.name !== 'AbortError') toast((e as Error)?.message || 'Something went wrong.', 'bad'); };
/** Run something and show any error. Returns whether it worked. */
export async function attempt(f: () => Promise<unknown>, ok?: string) { try { await f(); if (ok) toast(ok, 'ok'); return true; } catch (e) { fail(e); return false; } }

export function go(serverId: string | null, channelId?: string | null) {
  set((s) => {
    const sv = serverId ? s.servers[serverId] : null, last = s.lastChannel[serverId ?? 'home'];
    const id = channelId !== undefined ? channelId : sv ? (last && s.channels[last] ? last : orderChannels(sv.channels).find((c) => c.type === 'text')?.id ?? null) : null;
    return { serverId, channelId: id, reply: null, editing: null, jump: null, popover: null, stage: false, panel: s.channelId === id ? s.panel : 'none', lastChannel: id ? { ...s.lastChannel, [serverId ?? 'home']: id } : s.lastChannel };
  });
}
export const visit = (channelId: string) => { const c = get().channels[channelId]; if (c) go(c.serverId, c.id); };
export function orderChannels(list: Channel[]) {
  const by = (p: string | null, cat: boolean) => list.filter((c) => c.parentId === p && (c.type === 'category') === cat).sort((a, b) => Number(a.type === 'voice') - Number(b.type === 'voice') || a.position - b.position || (a.id < b.id ? -1 : 1));
  return [...by(null, false), ...by(null, true).flatMap((c) => [c, ...by(c.id, false)])];
}
export function putServer(sv: Server) {
  set((s) => {
    const channels = { ...s.channels }; for (const c of s.servers[sv.id]?.channels ?? []) delete channels[c.id]; for (const c of sv.channels) channels[c.id] = c;
    const gone = s.serverId === sv.id && !!s.channelId && !channels[s.channelId];
    return { servers: { ...s.servers, [sv.id]: sv }, channels, order: s.order.includes(sv.id) ? s.order : [...s.order, sv.id], members: { ...s.members, [sv.id]: { ...s.members[sv.id], [s.me.id]: sv.me } }, ...(gone ? { channelId: orderChannels(sv.channels).find((c) => c.type === 'text')?.id ?? null } : {}) };
  });
}
export function dropServer(id: string) {
  set((s) => { const servers = { ...s.servers }, channels = { ...s.channels }, members = { ...s.members }; for (const c of servers[id]?.channels ?? []) delete channels[c.id]; delete servers[id]; delete members[id]; return { servers, channels, members, order: s.order.filter((x) => x !== id), ...(s.serverId === id && { serverId: null, channelId: null }) }; });
}
export function putDm(c: Channel) { addUsers(c.recipients ?? []); set((s) => ({ channels: { ...s.channels, [c.id]: { ...c, lastMessageId: c.lastMessageId ?? s.channels[c.id]?.lastMessageId ?? null } }, dms: s.dms.includes(c.id) ? s.dms : [c.id, ...s.dms] })); }
const EMPTY: History = { items: [], top: false, bottom: true, loading: false, loaded: false };
export const historyOf = (id: string) => get().history[id] ?? EMPTY;
export const putHistory = (id: string, f: (h: History) => Partial<History>) => set((s) => { const h = s.history[id] ?? EMPTY; return { history: { ...s.history, [id]: { ...h, ...f(h) } } }; });
export const patchMessage = (ch: string, id: string, f: (m: Message) => Message) => { if (get().history[ch]?.items.some((m) => m.id === id)) putHistory(ch, (h) => ({ items: h.items.map((m) => (m.id === id ? f(m) : m)) })); };

export function hydrate(r: ReadyPayload) {
  const users: Record<string, PublicUser> = { ...get().users, [r.user.id]: r.user }, channels: Record<string, Channel> = {}, servers: Record<string, Server> = {}, members = { ...get().members }, key = <T,>(l: T[], f: (x: T) => string) => Object.fromEntries(l.map((x) => [f(x), x])) as Record<string, T>;
  for (const x of r.relations) users[x.user.id] = x.user; for (const d of r.dms) { channels[d.id] = d; for (const u of d.recipients ?? []) users[u.id] = u; }
  for (const s of r.servers) { servers[s.id] = s; members[s.id] = { ...members[s.id], [r.user.id]: s.me }; for (const c of s.channels) channels[c.id] = c; }
  set((s) => ({
    me: r.user, users, channels, servers, members, order: [...s.order.filter((i) => servers[i]), ...r.servers.map((x) => x.id).filter((i) => !s.order.includes(i))], dms: r.dms.map((d) => d.id), relations: key(r.relations, (x) => x.user.id), presence: key(r.presences, (x) => x.userId),
    voice: key(r.voiceStates, (x) => x.userId), calls: key(r.calls, (x) => x.channelId), reads: key(r.readStates, (x) => x.channelId), notify: key(r.notify, (x) => x.targetId),
    // Anything loaded before a dropped connection may have gaps, so it is fetched again when viewed.
    history: {}, phase: 'ready', connected: true, ...(s.serverId && !servers[s.serverId] ? { serverId: null, channelId: null } : {}), ...(s.channelId && !channels[s.channelId] ? { channelId: null } : {}),
  }));
}
