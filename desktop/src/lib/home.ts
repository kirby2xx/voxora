/**
 * Where Voxora lives. The address is kept in server.json in the project's repository, so the app opens straight to sign-in and the host can move the
 * server without anyone reinstalling. It is fetched over HTTPS from the same place updates come from, and the last answer is remembered for offline starts.
 */
const SOURCE = 'https://raw.githubusercontent.com/kirby2xx/voxora/main/server.json', KEY = 'voxora.home', OWN = 'voxora.own';
const read = (k: string) => { try { return localStorage.getItem(k) || null; } catch { return null; } };
export const ownServer = () => read(OWN);
export const setOwnServer = (u: string | null) => { try { if (u) localStorage.setItem(OWN, u); else localStorage.removeItem(OWN); } catch { /* asked again next time */ } };
export async function homeServer(): Promise<string | null> {
  try {
    const r = await fetch(SOURCE, { cache: 'no-store', signal: AbortSignal.timeout(6000) }); if (!r.ok) return read(KEY);
    const v = ((await r.json()) as { server?: unknown }).server; if (typeof v !== 'string' || !/^https?:\/\//.test(v)) return read(KEY);
    const u = new URL(v).origin; try { localStorage.setItem(KEY, u); } catch { /* fetched again next time */ } return u;
  } catch { return read(KEY); }
}
