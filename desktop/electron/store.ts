import { app, safeStorage } from 'electron';
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { DesktopSettings, KeyBind } from './api';

const file = (n: string) => path.join(app.getPath('userData'), n);
export function readJson<T>(name: string, fallback: T): T { try { return { ...fallback, ...JSON.parse(readFileSync(file(name), 'utf8')) }; } catch { return fallback; } }
export function writeJson(name: string, v: unknown) { const t = file(name + '.tmp'); writeFileSync(t, JSON.stringify(v, null, 2), { mode: 0o600 }); renameSync(t, file(name)); }

const DEFAULTS: DesktopSettings = {
  startWithWindows: false, startMinimized: false, closeToTray: true, minimizeToTray: false, hardwareAcceleration: true, gameDetection: true, customGames: [], ignoredGames: [],
  overlayEnabled: false, overlayCorner: 'tl', overlayOpacity: 0.9, overlayOnlyInGame: true, overlayHideFromCapture: true, autoCheckUpdates: true, spellcheck: true, hotkeys: {},
};
let cur: DesktopSettings | undefined;
export const settings = () => (cur ??= readJson('desktop.json', DEFAULTS));

const isBind = (b: unknown): b is KeyBind => !!b && typeof b === 'object' && ((typeof (b as KeyBind).code === 'string' && /^[A-Za-z0-9]{1,20}$/.test((b as KeyBind).code!)) || (Number.isInteger((b as KeyBind).mouse) && (b as KeyBind).mouse! >= 1 && (b as KeyBind).mouse! <= 4));
const ACTIONS = ['ptt', 'toggleMute', 'toggleDeafen', 'toggleOverlay', 'disconnect', 'toggleStream'];
/** Settings come from the page, so each field is checked and unknown ones are dropped. */
export function saveSettings(p: unknown): DesktopSettings {
  const next = { ...settings() } as Record<string, unknown>, inp = (p && typeof p === 'object' ? p : {}) as Record<string, unknown>;
  for (const [k, d] of Object.entries(DEFAULTS)) {
    const v = inp[k]; if (v === undefined) continue;
    if (typeof d === 'boolean') { if (typeof v === 'boolean') next[k] = v; }
    else if (k === 'overlayCorner') { if (['tl', 'tr', 'bl', 'br'].includes(v as string)) next[k] = v; }
    else if (k === 'overlayOpacity') { if (typeof v === 'number') next[k] = Math.min(1, Math.max(0.3, v)); }
    else if (k === 'ignoredGames') { if (Array.isArray(v)) next[k] = v.filter((x) => typeof x === 'string').map((x) => x.slice(0, 120)).slice(0, 200); }
    else if (k === 'customGames') { if (Array.isArray(v)) next[k] = v.filter((g) => typeof g?.exe === 'string' && typeof g?.name === 'string').map((g) => ({ exe: g.exe.toLowerCase().slice(0, 120), name: g.name.slice(0, 80) })).slice(0, 200); }
    else if (k === 'hotkeys' && v && typeof v === 'object') next[k] = Object.fromEntries(Object.entries(v).filter(([a, b]) => ACTIONS.includes(a) && isBind(b)).map(([a, b]) => { const x = b as KeyBind; return [a, { code: x.code, mouse: x.mouse, ctrl: !!x.ctrl, alt: !!x.alt, shift: !!x.shift }]; }));
  }
  cur = next as unknown as DesktopSettings; writeJson('desktop.json', cur); return cur;
}

/* Sign-in tokens are encrypted by Windows (DPAPI) for this Windows account. Without that protection they are kept in memory only, never written in plain text. */
const memory = new Map<string, string>();
const canEncrypt = () => safeStorage.isEncryptionAvailable() && (process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text');
export function getSecret(server: string): string | null {
  if (memory.has(server)) return memory.get(server)!;
  const all = readJson<Record<string, string>>('sessions.json', {});
  if (!all[server] || !canEncrypt()) return null;
  try { return safeStorage.decryptString(Buffer.from(all[server], 'base64')); } catch { return null; }
}
export function setSecret(server: string, token: string | null) {
  const all = readJson<Record<string, string>>('sessions.json', {});
  if (!token) { memory.delete(server); delete all[server]; writeJson('sessions.json', all); return true; }
  if (!canEncrypt()) { memory.set(server, token); return false; }
  all[server] = safeStorage.encryptString(token).toString('base64'); writeJson('sessions.json', all); return true;
}

export const logDir = () => { const d = path.join(app.getPath('userData'), 'logs'); if (!existsSync(d)) mkdirSync(d, { recursive: true }); return d; };
export function log(msg: string) {
  try { const f = path.join(logDir(), 'voxora.log'); if (existsSync(f) && statSync(f).size > 2_000_000) renameSync(f, f + '.old'); appendFileSync(f, `${new Date().toISOString()} ${msg}\n`); } catch { /* logging must never break the app */ }
}
