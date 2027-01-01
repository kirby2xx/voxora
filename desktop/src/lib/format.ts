import { prefs } from '../state/prefs';
const cache = new Map<string, Intl.DateTimeFormat>();
const f = (k: string, o: Intl.DateTimeFormatOptions) => { let x = cache.get(k); if (!x) cache.set(k, (x = new Intl.DateTimeFormat(undefined, o))); return x; };
export const time = (d: string | number) => { const h = prefs().time24; return f('t' + h, { hour: 'numeric', minute: '2-digit', hour12: !h }).format(new Date(d)); };
export const day = (d: string | number) => f('d', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(d));
export const date = (d: string | number) => f('s', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(d));
export const full = (d: string | number) => `${day(d)} at ${time(d)}`;
export function when(d: string) { const x = new Date(d), n = new Date(), y = new Date(); y.setDate(n.getDate() - 1); return x.toDateString() === n.toDateString() ? `Today at ${time(d)}` : x.toDateString() === y.toDateString() ? `Yesterday at ${time(d)}` : `${date(d)}, ${time(d)}`; }
export const bytes = (n: number) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(0)} KB` : n < 1073741824 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1073741824).toFixed(2)} GB`);
export const plural = (n: number, w: string, many = w + 's') => `${n.toLocaleString()} ${n === 1 ? w : many}`;
export function since(ms: number) { const s = Math.max(0, Math.floor((Date.now() - ms) / 1000)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${m}:${String(s % 60).padStart(2, '0')}`; }
export function ago(d: string) { const m = (Date.now() - Date.parse(d)) / 60000; return m < 1 ? 'just now' : m < 60 ? plural(Math.floor(m), 'minute') + ' ago' : m < 1440 ? plural(Math.floor(m / 60), 'hour') + ' ago' : m < 43200 ? plural(Math.floor(m / 1440), 'day') + ' ago' : date(d); }
