import { contextBridge, ipcRenderer } from 'electron';
import type { VoxoraBridge } from './api';

const on = (ch: string) => (cb: (...a: never[]) => void) => { const h = (_e: unknown, ...a: unknown[]) => cb(...(a as never[])); ipcRenderer.on(ch, h); return () => { ipcRenderer.removeListener(ch, h); }; };
const send = (ch: string, ...a: unknown[]) => ipcRenderer.send(ch, ...a), call = (ch: string, ...a: unknown[]) => ipcRenderer.invoke(ch, ...a);
// Named functions only. The page never gets ipcRenderer itself.
const api: VoxoraBridge = {
  platform: process.platform,
  window: { minimize: () => send('window', 'minimize'), maximize: () => send('window', 'maximize'), close: () => send('window', 'close'), fullscreen: (v) => send('window', v ? 'fullscreen' : 'windowed'), onState: on('window:state') },
  settings: { get: () => call('settings:get'), set: (p) => call('settings:set', p), relaunch: () => send('relaunch') },
  secrets: { get: (s) => call('secret:get', s), set: (s, t) => call('secret:set', s, t) },
  capture: { sources: () => call('capture:sources'), choose: (id, a) => call('capture:choose', id, a) },
  games: { onChange: on('game'), processes: () => call('games:processes') },
  hotkeys: { onAction: on('hotkey'), suspend: (v) => send('hotkeys:suspend', v), available: () => call('hotkeys:available') },
  overlay: { update: (s) => send('overlay', s) },
  notify: (n) => send('notify', n), onNotifyClick: on('notify:click'), badge: (n) => send('badge', n), voiceStatus: (s) => send('voice:status', s), onTray: on('tray'), onLink: on('link'),
  updates: { status: () => call('update:status'), check: () => send('update:check'), download: () => send('update:download'), install: () => send('update:install'), onStatus: on('update') },
  host: { status: () => call('host:status'), start: () => call('host:start'), stop: () => call('host:stop'), signups: (v) => call('host:signups', v), folder: () => send('host:folder'), onStatus: on('host') },
  system: { info: () => call('system:info'), stats: () => call('system:stats'), idleSeconds: () => call('system:idle'), openExternal: (u) => call('system:open', u), cacheSize: () => call('cache:size'), clearCache: () => call('cache:clear'), openLogs: () => send('logs'), saveText: (n, t) => call('save:text', n, t), download: (u, n) => send('download', u, n) },
};
contextBridge.exposeInMainWorld('voxora', api);
