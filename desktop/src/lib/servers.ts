import { set } from '../state/store';
import { onAuthLost, probe, resume, serverUrl, setServer } from './api';
import { connectSocket, drop } from './socket';
import { leave } from './voice';

const KEY = 'voxora.servers';
export const savedServers = (): string[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]'); } catch { return []; } };
const save = (l: string[]) => { try { localStorage.setItem(KEY, JSON.stringify(l.slice(0, 20))); } catch { /* not remembered */ } };
export const forgetServer = (u: string) => { save(savedServers().filter((x) => x !== u)); void window.voxora.secrets.set(u, null); };
let tries = 0;
/** Connects to a server and, when there's a saved session, signs straight in. */
export async function useServer(url: string) {
  const info = await probe(url); setServer(url); save([url, ...savedServers().filter((x) => x !== url)]); set({ info }); onAuthLost(() => { void leave(false); drop(); set({ phase: 'auth' }); });
  set({ phase: 'loading' }); if (await resume()) connectSocket(); else set({ phase: 'auth' }); tries = 0;
}
export async function switchServer(url: string | null) { await leave(); drop(); setServer(''); if (!url) return set({ phase: 'server', bootError: '' }); set({ phase: 'loading' }); await boot(url); }
export async function boot(url = savedServers()[0]) {
  if (!url) return set({ phase: 'server' });
  try { await useServer(url); } catch (e) { set({ phase: 'offline', bootError: (e as Error).message }); const n = ++tries; if (n < 40) setTimeout(() => { if (tries === n) void boot(url); }, Math.min(30_000, 2000 * 1.5 ** n)); }
}
export const stopRetry = () => { tries = 999; }; export { serverUrl };
