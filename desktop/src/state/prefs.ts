import { create } from 'zustand';

export type Quality = '720p30' | '720p60' | '1080p30' | '1080p60' | '1440p30' | '1440p60' | '2160p30' | '2160p60';
export interface Theme { id: string; name: string; bg: string; panel: string; raised: string; text: string }
export const THEMES: Theme[] = [
  { id: 'oled', name: 'OLED black', bg: '#000000', panel: '#0c0c0e', raised: '#16161a', text: '#ececf1' },
  { id: 'void', name: 'Pure void', bg: '#000000', panel: '#000000', raised: '#111114', text: '#e6e6ec' },
  { id: 'graphite', name: 'Graphite', bg: '#121214', panel: '#1a1a1d', raised: '#26262b', text: '#ededf0' },
  { id: 'plum', name: 'Plum night', bg: '#0a0610', panel: '#130c1d', raised: '#1f1430', text: '#efe9f8' },
  { id: 'harbor', name: 'Harbor', bg: '#060b10', panel: '#0c141c', raised: '#15202c', text: '#e6edf4' },
];
export const ACCENTS = ['#8b5cf6', '#a855f7', '#6d5dfc', '#d946ef', '#ec4899', '#3b82f6', '#06b6d4', '#22c55e', '#f59e0b', '#ef4444'];
export const EVENTS = { message: 'New message', mention: 'Mention or direct message', join: 'Someone joins voice', leave: 'Someone leaves voice', mute: 'Mute and unmute', ring: 'Incoming call', stream: 'Stream starts' } as const;
export type SoundEvent = keyof typeof EVENTS;
export interface GameRule { mute?: boolean; dnd?: boolean }
const DEFAULTS = {
  theme: 'oled', custom: { bg: '#000000', panel: '#0c0c0e', raised: '#16161a', text: '#ececf1' }, accent: '#8b5cf6', density: 'cozy' as 'cozy' | 'compact', zoom: 1, round: 1, gap: 8, chatFont: 15, time24: false,
  motion: 'system' as 'system' | 'on' | 'off', contrast: false, underline: false, autoplayGifs: true, sendOnEnter: true,
  railWidth: 72, sidebarWidth: 248, membersWidth: 236, railOpen: false, sidebarOpen: true, membersOpen: true, collapsed: [] as string[],
  sounds: 'soft' as 'soft' | 'glass' | 'arcade' | 'off', soundVolume: 0.6, soundEvents: { message: true, mention: true, join: true, leave: true, mute: true, ring: true, stream: true } as Record<SoundEvent, boolean>,
  desktopNotify: true, notifyPreview: true, notifyWhileFocused: false,
  micId: 'default', speakerId: 'default', cameraId: 'default', micVolume: 1, outVolume: 1, inputMode: 'voice' as 'voice' | 'ptt', autoGate: true, gate: -50, pttRelease: 150, noise: true, echo: true, agc: true, stereo: false, bitrate: 64, soundboardVolume: 0.5,
  userVolumes: {} as Record<string, number>, streamVolumes: {} as Record<string, number>, mutedUsers: [] as string[], camQuality: '720p' as '480p' | '720p' | '1080p', mirror: true,
  quality: '1080p60' as Quality, codec: 'auto' as 'auto' | 'h264' | 'vp9' | 'av1', streamBitrate: 0, streamPriority: 'motion' as 'motion' | 'detail', streamAudio: true, showStats: false,
  autoDnd: true, gameRules: {} as Record<string, GameRule>, autoIdle: 10, recentEmoji: [] as string[], favouriteGifs: [] as string[], developer: false,
};
export type Prefs = typeof DEFAULTS;
const KEY = 'voxora.prefs';
const load = (): Prefs => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}'); return { ...DEFAULTS, ...v, soundEvents: { ...DEFAULTS.soundEvents, ...v.soundEvents } }; } catch { return DEFAULTS; } };
export const usePrefs = create<Prefs & { set: (p: Partial<Prefs>) => void; reset: () => void }>()((set) => ({ ...load(), set: (p) => set(p), reset: () => set(DEFAULTS) }));
export const prefs = () => usePrefs.getState();
let t: ReturnType<typeof setTimeout>;
usePrefs.subscribe((s) => { clearTimeout(t); t = setTimeout(() => { const { set: _a, reset: _b, ...v } = s; try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* storage full or blocked, settings last until restart */ } }, 200); });

const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number]; return (x + 0.05) / (y + 0.05); };
const mix = (a: string, b: string, k: number) => { const x = rgb(a), y = rgb(b); return '#' + x.map((v, i) => Math.round(v + (y[i]! - v) * k).toString(16).padStart(2, '0')).join(''); };
/** Lighten a colour until it can be read on the given background. Used for accents and role colours. */
export function readable(c: string, on: string, min = 4.5) { let o = c; for (let i = 0; i < 12 && contrast(o, on) < min; i++) o = mix(o, lum(on) > 0.4 ? '#000000' : '#ffffff', 0.14); return o; }
export function applyTheme(p: Prefs) {
  const t = p.theme === 'custom' ? { ...p.custom } : THEMES.find((x) => x.id === p.theme) ?? THEMES[0]!, r = document.documentElement, v = (k: string, x: string) => r.style.setProperty(k, x);
  const light = lum(t.bg) > 0.4, tint = (a: string) => (light ? '#000000' : '#ffffff') + a, text = readable(t.text, t.panel, 7);
  r.style.colorScheme = light ? 'light' : 'dark';
  v('--bg', t.bg); v('--panel', t.panel); v('--raised', t.raised); v('--text', text); v('--dim', readable(mix(text, t.panel, 0.32), t.raised, 4.6)); v('--faint', readable(mix(text, t.panel, 0.5), t.panel, 4.5));
  v('--hover', tint('0d')); v('--active', tint('17')); v('--line', tint('12')); v('--accent', p.accent); v('--accent-text', readable(p.accent, t.raised)); v('--accent-soft', p.accent + '2b');
  v('--on-accent', contrast(p.accent, '#ffffff') >= 3.4 ? '#ffffff' : '#0b0b0e'); v('--round', String(p.round)); v('--gap', `${p.gap}px`); v('--zoom', String(p.zoom)); v('--chat', `${p.chatFont / 16}rem`);
  r.dataset.motion = p.motion; r.dataset.contrast = p.contrast ? 'high' : ''; r.dataset.underline = p.underline ? 'on' : '';
  if (p.contrast) { v('--dim', mix(text, t.panel, 0.15)); v('--faint', mix(text, t.panel, 0.25)); v('--line', tint('38')); }
}
