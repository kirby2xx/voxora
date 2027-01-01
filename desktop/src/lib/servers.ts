import { get, open as openModal, set, useStore } from '../state/store';
import { onAuthLost, probe, resume, setServer } from './api';
import { homeServer, ownServer, setOwnServer } from './home';
import { connectSocket, drop } from './socket';
import { leave } from './voice';

const KEY = 'voxora.servers';
export const savedServers = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const save = (l: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, 20))); } catch { /* not remembered */ } };
export const forgetServer = (u: string) => { save(savedServers().filter((x) => x !== u)); void window.voxora.secrets.set(u, null); };
let tries = 0, timer: ReturnType<typeof setTimeout>;

/** Connects, and signs straight in when there's a saved session. Otherwise shows sign-in without disturbing anything already typed there. */
async function open(url: string) {
  const info = await probe(url); setServer(url); save([url, ...savedServers().filter((x) => x !== url)]); onAuthLost(() => { void leave(false); drop(); set({ phase: 'auth' }); });
  if (await window.voxora.secrets.get(url)) { set({ info, phase: 'loading' }); if (await resume()) connectSocket(); else set({ phase: 'auth' }); } else set({ info, phase: 'auth', bootError: '' });
  tries = 0;
}
export const LOCAL = 'http://127.0.0.1:4000';
/** Tailscale addresses. Traffic to them is already encrypted, so plain HTTP is safe there. */
export const isTailnet = (u: string) => { const m = u.match(/^https?:\/\/100\.(\d+)\./); return !!m && +m[1]! >= 64 && +m[1]! < 128; };
/** Where friends can reach the server this PC is hosting. */
export const reachable = (u: string) => (u === LOCAL ? get().host?.addresses[0]?.url ?? u : u);
/** Starts the built-in server and goes to sign-up. */
export async function hostHere() {
  set({ phase: 'host' }); const h = await window.voxora.host.start(); set({ host: h }); if (h.state !== 'running') return;
  set({ newcomer: !(await window.voxora.secrets.get(LOCAL)) }); await useServer(LOCAL);
}
/** An invite link can be pasted before having an account. The invite waits until sign-up is done. */
export function acceptInviteLater(link: string) { const c = link.match(/\/invite\/([A-Za-z0-9]{6,20})/)?.[1]; if (c) set({ invite: c }); }
useStore.subscribe((s, was) => { if (s.phase === 'ready' && was.phase !== 'ready' && s.invite) { const code = s.invite; set({ invite: '' }); setTimeout(() => openModal({ t: 'join', code }), 50); } });
/** A server the person typed in themselves. */
export async function useServer(url: string) { clearTimeout(timer); await open(url); setOwnServer(url); }
export async function boot() {
  clearTimeout(timer); const url = ownServer() ?? (await homeServer());
  if (url === LOCAL) { set({ phase: 'loading' }); const h = await window.voxora.host.start(); set({ host: h }); if (h.state !== 'running') return set({ phase: 'host' }); }
  try { if (!url) throw new Error('Host Voxora on this PC, or join a friend, to get started.'); await open(url); } catch (e) {
    const known = !!url && !!(await window.voxora.secrets.get(url).catch(() => null)); if (url) setServer(url);
    set({ phase: known ? 'offline' : 'auth', info: null, bootError: url ? 'Voxora can’t be reached right now.' : (e as Error).message });
    timer = setTimeout(() => { if (['offline', 'auth'].includes(get().phase) && !get().info) void boot(); }, Math.min(30_000, 3000 * 1.5 ** tries++));
  }
}
/** null goes back to the normal Voxora server. */
export async function switchServer(url: string | null) { await leave(); drop(); setServer(''); setOwnServer(url); set({ phase: 'loading', info: null }); await boot(); }
export const pickServer = (link = '') => { clearTimeout(timer); set({ phase: 'server', link }); };
