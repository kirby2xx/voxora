import type { Later } from '@voxora/shared';
import { addUsers, attempt, get, set } from '../state/store';
import { api, serverUrl } from './api';

export async function loadLater() {
  const from = serverUrl(), l = await api.get<Later>('/me/later').catch(() => null);
  if (from !== serverUrl()) return; if (l) { addUsers(l.saved.flatMap((s) => (s.message ? [s.message.author] : []))); set({ later: l }); }
}
/** Things that want attention: reminders that have gone off, and messages that couldn't be sent. */
export const needsYou = (l: Later | null) => (l ? l.saved.filter((s) => s.due).length + l.scheduled.filter((s) => s.error).length : 0);
export const save = (id: string, ok?: string) => attempt(() => api.put(`/me/saved/${id}`), ok);
export const unsave = (id: string) => attempt(() => api.del(`/me/saved/${id}`));
export const isSaved = (id: string) => !!get().later?.saved.some((s) => s.messageId === id);

const pad = (n: number) => String(n).padStart(2, '0');
/** The value a date-and-time box expects, in this PC's own time zone. */
export const localInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export function presets(now = new Date()): [string, Date][] {
  const at = (days: number, h: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, h), tonight = at(0, 20), out: [string, Date][] = [['In 20 minutes', new Date(+now + 20 * 60_000)], ['In 1 hour', new Date(+now + 3600_000)]];
  if (+tonight - +now > 3600_000) out.push(['Tonight', tonight]); out.push(['Tomorrow morning', at(1, 9)], ['Tomorrow evening', at(1, 20)]);
  const mon = (8 - now.getDay()) % 7 || 7; if (mon > 1) out.push(['Monday', at(mon, 9)]); return out;
}
