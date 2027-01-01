import { release } from 'node:os';
import { desktopCapturer, type Session } from 'electron';
import type { CaptureAudio, CaptureSource } from './api';
import { log } from './store';
import { win32 } from './win32';

let chosen: { id: string; audio: string | null; at: number } | null = null;
export async function listSources(ownIds: string[]): Promise<CaptureSource[]> {
  const s = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 384, height: 216 }, fetchWindowIcons: true });
  return s.filter((x) => !ownIds.includes(x.id)).map((x) => ({ id: x.id, name: x.name, kind: x.id.startsWith('screen') ? 'screen' : 'window', thumbnail: x.thumbnail.isEmpty() ? '' : x.thumbnail.toDataURL(), icon: x.appIcon && !x.appIcon.isEmpty() ? x.appIcon.resize({ width: 32 }).toDataURL() : null }));
}
const build = () => Number(release().split('.')[2] ?? 0);
/**
 * Windows 10 2004 and later can record one application, or everything except us. The second matters: without it, friends would hear their own
 * voices come back through the stream. Older builds only offer plain system sound.
 */
export async function choose(id: string, want: CaptureAudio): Promise<{ audio: CaptureAudio }> {
  let audio: string | null = null, got: CaptureAudio = 'none';
  if (process.platform === 'win32' && want !== 'none') {
    const modern = build() >= 19041, hwnd = id.match(/^window:(\d+):/)?.[1];
    if (want === 'app' && modern && hwnd) { const pid = win32()?.windowPid(Number(hwnd)); if (pid) { audio = `applicationLoopback:${pid}`; got = 'app'; } }
    if (!audio) { audio = modern ? 'loopbackWithoutChrome' : 'loopback'; got = 'system'; }
  }
  chosen = { id, audio, at: Date.now() }; return { audio: got };
}
export function wireCapture(ses: Session) {
  ses.setDisplayMediaRequestHandler(async (req, cb) => {
    const c = chosen; chosen = null;
    // Only answers a request the person just confirmed in the picker.
    if (!c || Date.now() - c.at > 15_000) return cb({});
    const src = (await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })).find((s) => s.id === c.id);
    if (!src) { log('capture source closed before it started'); return cb({}); }
    cb({ video: src, ...(c.audio && req.audioRequested ? { audio: c.audio as 'loopback' } : {}) });
  });
}
