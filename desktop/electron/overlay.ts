import { BrowserWindow, screen } from 'electron';
import path from 'node:path';
import type { OverlayState } from './api';
import { settings } from './store';

/** An ordinary click-through window kept on top. It never touches the game, so it shows over borderless and windowed games but not exclusive fullscreen. */
let win: BrowserWindow | null = null, state: OverlayState | null = null, inGame = false;
const url = (base: string) => `${base}/overlay.html`;
export function createOverlay(base: string) {
  const sync = () => {
    const s = settings(), show = s.overlayEnabled && !!state && (inGame || !s.overlayOnlyInGame);
    if (!show) { win?.destroy(); win = null; return; } // no window, no cost
    const d = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, w = 260, h = Math.min(d.height, 60 + state!.people.length * 44);
    const box = { width: w, height: h, x: s.overlayCorner.endsWith('l') ? d.x + 12 : d.x + d.width - w - 12, y: s.overlayCorner.startsWith('t') ? d.y + 12 : d.y + d.height - h - 12 };
    if (!win) {
      win = new BrowserWindow({ ...box, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, hasShadow: false, show: false, title: 'Voxora overlay',
        webPreferences: { preload: path.join(__dirname, 'overlay-preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false } });
      win.setAlwaysOnTop(true, 'screen-saver'); win.setIgnoreMouseEvents(true); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', (e) => e.preventDefault());
      win.webContents.on('did-finish-load', () => { win?.webContents.send('overlay', state, settings().overlayCorner); win?.showInactive(); }); win.on('closed', () => { win = null; }); void win.loadURL(url(base));
    }
    win.setBounds(box); win.setOpacity(s.overlayOpacity); win.setContentProtection(s.overlayHideFromCapture); win.webContents.send('overlay', state, s.overlayCorner);
  };
  return { update: (v: OverlayState | null) => { state = v; sync(); }, game: (v: boolean) => { inGame = v; sync(); }, sync, id: () => win?.getMediaSourceId() };
}
