import type { Message, NotifyLevel, PublicUser } from '@voxora/shared';
import { addUsers, attempt, get, historyOf, open, putDm, putHistory, set, toast, visit, type Pending } from '../state/store';
import { api, uploadFile } from './api';
import * as voice from './voice';

const SIZE = 50;
export async function loadHistory(ch: string, how: 'start' | 'older' | 'newer' | { around: string }) {
  const h = historyOf(ch); if (h.loading || (how === 'older' && h.top) || (how === 'newer' && h.bottom) || (how === 'start' && h.loaded)) return;
  putHistory(ch, () => ({ loading: true }));
  try {
    const q = typeof how === 'object' ? `around=${how.around}` : how === 'older' ? `before=${h.items[0]!.id}` : how === 'newer' ? `after=${h.items.at(-1)!.id}` : '', l = await api.get<Message[]>(`/channels/${ch}/messages?limit=${SIZE}&${q}`);
    addUsers(l.map((m) => m.author));
    putHistory(ch, (x) => {
      const seen = new Set(l.map((m) => m.id)), rest = x.items.filter((m) => !seen.has(m.id));
      if (how === 'older') return { items: [...l, ...rest].slice(0, 400), top: l.length < SIZE, bottom: rest.length + l.length > 400 ? false : x.bottom, loading: false };
      if (how === 'newer') return { items: [...rest, ...l].slice(-400), bottom: l.length < SIZE, top: rest.length + l.length > 400 ? false : x.top, loading: false };
      return { items: typeof how === 'object' ? l : [...l, ...rest.filter((m) => m.id > (l.at(-1)?.id ?? ''))], top: typeof how === 'object' ? l.length === 0 : l.length < SIZE, bottom: typeof how !== 'object', loading: false, loaded: true };
    });
  } catch (e) { putHistory(ch, () => ({ loading: false })); throw e; }
}
export async function jumpTo(ch: string, id: string) {
  if (get().channelId !== ch) visit(ch);
  if (!historyOf(ch).items.some((m) => m.id === id)) { putHistory(ch, () => ({ items: [], loaded: false, top: false, bottom: false })); await attempt(() => loadHistory(ch, { around: id })); }
  set({ jump: id });
}
export const toPresent = (ch: string) => { putHistory(ch, () => ({ items: [], loaded: false, top: false, bottom: true })); return attempt(() => loadHistory(ch, 'start')); };
export async function send(ch: string, content: string, extra: { replyTo?: Message | null; attachmentIds?: string[]; spoilers?: string[] } = {}) {
  const g = get(), nonce = crypto.randomUUID();
  const p: Pending = { id: nonce, nonce, channelId: ch, type: 'default', author: g.me, content, createdAt: new Date().toISOString(), editedAt: null, pinned: false, replyTo: extra.replyTo ? { id: extra.replyTo.id, author: extra.replyTo.author, content: extra.replyTo.content, hasAttachment: extra.replyTo.attachments.length > 0 } : null, replyMissing: false, mentionUserIds: [], mentionRoleIds: [], mentionEveryone: false, attachments: [], embeds: [], reactions: [], gameInvite: null, sending: true };
  const put = (f: (l: Pending[]) => Pending[]) => set((s) => ({ pending: { ...s.pending, [ch]: f(s.pending[ch] ?? []) } })); put((l) => [...l, p]);
  if (!historyOf(ch).bottom) void toPresent(ch);
  try { await api.post(`/channels/${ch}/messages`, { content, replyToId: extra.replyTo?.id, attachmentIds: extra.attachmentIds, spoilers: extra.spoilers, nonce }); put((l) => l.filter((x) => x.nonce !== nonce)); return true; }
  catch (e) { put((l) => l.map((x) => (x.nonce === nonce ? { ...x, sending: false, failed: (e as Error).message } : x))); return false; }
}
export const dropPending = (ch: string, nonce: string) => set((s) => ({ pending: { ...s.pending, [ch]: (s.pending[ch] ?? []).filter((x) => x.nonce !== nonce) } }));
let marked = ''; export function markRead(ch: string) { const s = get(), c = s.channels[ch], r = s.reads[ch]; if (!c?.lastMessageId || (r?.lastReadId && r.lastReadId >= c.lastMessageId && !r.mentions) || marked === ch + c.lastMessageId) return; marked = ch + c.lastMessageId; set((x) => ({ reads: { ...x.reads, [ch]: { channelId: ch, lastReadId: c.lastMessageId, mentions: 0 } } })); void api.post(`/channels/${ch}/read`, { lastReadId: c.lastMessageId }).catch(() => { marked = ''; }); }
export const react = (m: Message, emoji: string) => { const on = m.reactions.find((r) => r.emoji === emoji)?.userIds.includes(get().me.id); return attempt(() => (on ? api.del(`/channels/${m.channelId}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`) : api.put(`/channels/${m.channelId}/messages/${m.id}/reactions/${encodeURIComponent(emoji)}`))); };
export const openDm = (userId: string) => attempt(async () => { const c = await api.post<Parameters<typeof putDm>[0]>('/dms', { userIds: [userId] }); putDm(c); visit(c.id); });
export const callUser = (userId: string, video = false) => attempt(async () => { const c = await api.post<Parameters<typeof putDm>[0]>('/dms', { userIds: [userId] }); putDm(c); visit(c.id); await voice.join(c.id, { video }); });
export const addFriend = (to: string) => api.post<{ status: string }>('/friends', { to });
export const removeFriend = (u: PublicUser) => open({ t: 'confirm', title: `Remove ${u.displayName}?`, body: 'You’ll stop seeing each other in your friend lists. They aren’t notified.', yes: 'Remove friend', danger: true, run: () => api.del(`/friends/${u.id}`) });
export const block = (u: PublicUser) => open({ t: 'confirm', title: `Block ${u.displayName}?`, body: 'They won’t be able to message or call you, and their messages will be hidden for you.', yes: 'Block', danger: true, run: () => api.put(`/blocks/${u.id}`) });
export const setNotify = (id: string, level: NotifyLevel, mutedUntil: string | null) => attempt(() => api.put(`/me/notify/${id}`, { level, mutedUntil }));
export const muteFor = (min: number | null) => (min === null ? '2100-01-01T00:00:00.000Z' : new Date(Date.now() + min * 60000).toISOString());
export const copy = (t: string, what: string) => { void navigator.clipboard.writeText(t).then(() => toast(`${what} copied.`, 'ok')); };
export { uploadFile };
