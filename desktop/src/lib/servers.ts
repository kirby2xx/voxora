import { get, set } from '../state/store';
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
/** A server the person typed in themselves. */
export async function useServer(url: string) { clearTimeout(timer); await open(url); setOwnServer(url); }
export async function boot() {
  clearTimeout(timer); const url = ownServer() ?? (await homeServer());
  try { if (!url) throw new Error('Voxora isn’t online yet.'); await open(url); } catch (e) {
    const known = !!url && !!(await window.voxora.secrets.get(url).catch(() => null)); if (url) setServer(url);
    set({ phase: known ? 'offline' : 'auth', info: null, bootError: url ? 'Voxora can’t be reached right now.' : (e as Error).message });
    timer = setTimeout(() => { if (['offline', 'auth'].includes(get().phase) && !get().info) void boot(); }, Math.min(30_000, 3000 * 1.5 ** tries++));
  }
}
/** null goes back to the normal Voxora server. */
export async function switchServer(url: string | null) { await leave(); drop(); setServer(''); setOwnServer(url); set({ phase: 'loading', info: null }); await boot(); }
export const pickServer = () => { clearTimeout(timer); set({ phase: 'server' }); };
