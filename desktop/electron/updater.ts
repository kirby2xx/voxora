import { app } from 'electron';
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { UpdateStatus } from './api';
import { log, settings } from './store';

/** Updates come from the release feed built into the installer. electron-updater checks each download's SHA-512 against that feed, and the publisher signature too once builds are signed. */
export function createUpdater(emit: (s: UpdateStatus) => void) {
  const portable = !!process.env.PORTABLE_EXECUTABLE_DIR, feed = app.isPackaged && existsSync(path.join(process.resourcesPath, 'app-update.yml'));
  let st: UpdateStatus = feed && !portable ? { state: 'idle' } : { state: 'unsupported', message: portable ? 'The portable version doesn’t update itself. Download the new one when it’s out.' : 'Updates work in the installed app.' };
  const set = (s: UpdateStatus) => { st = s; emit(s); };
  let up: typeof import('electron-updater').autoUpdater | null = null;
  const load = async () => {
    if (up || st.state === 'unsupported') return up;
    up = (await import('electron-updater')).autoUpdater; up.autoDownload = false; up.autoInstallOnAppQuit = true; up.allowDowngrade = false; up.logger = null;
    up.on('update-available', (i) => set({ state: 'available', version: i.version, notes: typeof i.releaseNotes === 'string' ? i.releaseNotes.replace(/<[^>]+>/g, '').slice(0, 4000) : undefined, checkedAt: Date.now() }));
    up.on('update-not-available', () => set({ state: 'idle', checkedAt: Date.now() })); up.on('download-progress', (p) => set({ state: 'downloading', version: st.version, percent: p.percent }));
    up.on('update-downloaded', (i) => set({ state: 'ready', version: i.version }));
    up.on('error', (e) => { log(`update: ${e.message}`); set({ state: 'error', message: /404|latest\.yml/.test(e.message) ? 'No published release was found yet.' : 'Couldn’t reach the update server.', checkedAt: Date.now() }); });
    return up;
  };
  const check = async () => { const u = await load(); if (!u || ['downloading', 'ready'].includes(st.state)) return; set({ state: 'checking' }); await u.checkForUpdates().catch(() => {}); };
  if (st.state !== 'unsupported') { setTimeout(() => { if (settings().autoCheckUpdates) void check(); }, 15_000); setInterval(() => { if (settings().autoCheckUpdates) void check(); }, 6 * 3600_000); }
  return { status: () => st, check, download: async () => { const u = await load(); if (u && st.state === 'available') { set({ ...st, state: 'downloading', percent: 0 }); await u.downloadUpdate().catch(() => {}); } }, install: () => { if (st.state === 'ready') up?.quitAndInstall(false, true); } };
}
