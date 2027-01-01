import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, protocol, screen, session, shell, Tray, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import { cpus, release, totalmem } from 'node:os';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { OverlayState, SystemInfo } from './api';
import { choose, listSources, wireCapture } from './capture';
import { processNames, watchGames } from './games';
import { createHost } from './host';
import { hotkeysAvailable, startHotkeys } from './hotkeys';
import { createOverlay } from './overlay';
import { getSecret, log, logDir, readJson, saveSettings, setSecret, settings, writeJson } from './store';
import { createUpdater } from './updater';

const DEV = !app.isPackaged && process.env.VOXORA_DEV_URL; const BASE = DEV || 'app://voxora';
app.setAppUserModelId('app.voxora.desktop');
if (process.env.VOXORA_USER_DATA && !app.isPackaged) app.setPath('userData', process.env.VOXORA_USER_DATA);
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
// Lets a self-hosted server without HTTPS (a home network or VPN address) show its pictures. The app warns before connecting to one.
app.commandLine.appendSwitch('disable-features', 'AutoupgradeMixedContent');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (!settings().hardwareAcceleration) app.disableHardwareAcceleration();

let win: BrowserWindow | null = null, tray: Tray | null = null, quitting = false, pendingLink: string | null = null;
let voice = { connected: false, muted: false, deafened: false };
const send = (ch: string, ...a: unknown[]) => { if (win && !win.isDestroyed()) win.webContents.send(ch, ...a); };
const asset = (n: string) => path.join(__dirname, '../assets', n);
const inviteFrom = (argv: string[]) => argv.map((a) => a.match(/^voxora:\/\/invite\/([A-Za-z0-9]{4,20})(?:\?server=([^&\s]{1,300}))?\/?$/)).find(Boolean)?.slice(1).filter(Boolean).join('|') ?? null;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => { show(); const i = inviteFrom(argv); if (i) send('link', i); });
  void app.whenReady().then(boot);
}
function show() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

const CSP = ["default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline'", "font-src 'self'", "img-src 'self' data: blob: http: https:", "media-src 'self' blob: http: https:", 'connect-src http: https: ws: wss:', "worker-src 'self' blob:", "object-src 'none'", "frame-src 'none'", "base-uri 'none'", "form-action 'none'"].join('; ');
function serveApp() {
  const root = path.join(__dirname, '../renderer');
  protocol.handle('app', async (req) => {
    const u = new URL(req.url); const rel = decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname), file = path.normalize(path.join(root, rel));
    if (u.host !== 'voxora' || !file.startsWith(root + path.sep)) return new Response('Not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(file).toString()).catch(() => null); if (!r) return new Response('Not found', { status: 404 });
    const h = new Headers(r.headers); h.set('content-security-policy', CSP); h.set('x-content-type-options', 'nosniff'); return new Response(r.body, { status: r.status, headers: h });
  });
}

function createWindow() {
  const s = readJson('window.json', { width: 1360, height: 840, x: undefined as number | undefined, y: undefined as number | undefined, maximized: false });
  const onScreen = s.x !== undefined && screen.getAllDisplays().some((d) => s.x! < d.bounds.x + d.bounds.width - 80 && s.x! + s.width > d.bounds.x + 80 && s.y! >= d.bounds.y - 10 && s.y! < d.bounds.y + d.bounds.height - 80);
  win = new BrowserWindow({
    width: s.width, height: s.height, ...(onScreen && { x: s.x, y: s.y }), minWidth: 860, minHeight: 540, frame: false, backgroundColor: '#000000', show: false, title: 'Voxora', icon: asset(process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, nodeIntegrationInWorker: false, webSecurity: true, allowRunningInsecureContent: true, webviewTag: false, spellcheck: true },
  });
  if (s.maximized) win.maximize();
  const startHidden = settings().startMinimized && process.argv.includes('--autostart');
  win.once('ready-to-show', () => { if (!startHidden) win?.show(); });
  const state = () => { if (win) send('window:state', { maximized: win.isMaximized(), focused: win.isFocused(), fullscreen: win.isFullScreen() }); };
  for (const e of ['maximize', 'unmaximize', 'focus', 'blur', 'enter-full-screen', 'leave-full-screen'] as const) win.on(e as 'focus', state);
  win.webContents.on('did-finish-load', () => { state(); if (games) send('game', games.current()); if (pendingLink) { send('link', pendingLink); pendingLink = null; } });
  win.on('minimize', () => { if (settings().minimizeToTray) win?.hide(); });
  win.on('close', (e) => {
    if (win) { const b = win.getNormalBounds(); writeJson('window.json', { ...b, maximized: win.isMaximized() }); }
    if (!quitting && settings().closeToTray && tray) { e.preventDefault(); win?.hide(); }
  });
  win.on('closed', () => { win = null; if (process.platform !== 'darwin') app.quit(); });
  // The page can't leave the app, open windows or embed other sites. Web links go to the real browser.
  win.webContents.setWindowOpenHandler(({ url }) => { void openSafely(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(BASE + '/')) { e.preventDefault(); void openSafely(url); } });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (_e, d) => { log(`interface stopped: ${d.reason}`); if (d.reason !== 'clean-exit') win?.reload(); });
  win.webContents.on('context-menu', (_e, p) => {
    const t: Electron.MenuItemConstructorOptions[] = [];
    for (const w of p.dictionarySuggestions.slice(0, 5)) t.push({ label: w, click: () => win?.webContents.replaceMisspelling(w) });
    if (p.misspelledWord) t.push({ label: 'Add to dictionary', click: () => { win?.webContents.session.addWordToSpellCheckerDictionary(p.misspelledWord); } }, { type: 'separator' });
    if (p.isEditable) t.push({ role: 'cut', enabled: p.editFlags.canCut }, { role: 'copy', enabled: p.editFlags.canCopy }, { role: 'paste' }, { role: 'selectAll' }); else if (p.selectionText) t.push({ role: 'copy' });
    if (t.length) Menu.buildFromTemplate(t).popup({ window: win! });
  });
  win.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && (i.key === 'F12' || (i.control && i.shift && i.key.toLowerCase() === 'i'))) { e.preventDefault(); win?.webContents.toggleDevTools(); } });
  void win.loadURL(DEV ? DEV : `${BASE}/index.html`);
}
async function openSafely(raw: unknown) {
  if (typeof raw !== 'string' || raw.length > 4000) return false;
  let u: URL; try { u = new URL(raw); } catch { return false; }
  if (!['https:', 'http:', 'mailto:'].includes(u.protocol) && !/^steam:\/\/run\/\d{1,12}$/.test(raw)) return false;
  await shell.openExternal(u.href).catch(() => {}); return true;
}
function buildTray() {
  if (!tray) { tray = new Tray(nativeImage.createFromPath(asset(process.platform === 'win32' ? 'icon.ico' : 'tray.png'))); tray.setToolTip('Voxora'); tray.on('click', show); }
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Voxora', click: show }, { type: 'separator' },
    { label: 'Mute', type: 'checkbox', checked: voice.muted, click: () => send('tray', 'mute') }, { label: 'Deafen', type: 'checkbox', checked: voice.deafened, click: () => send('tray', 'deafen') },
    { label: 'Leave voice', enabled: voice.connected, click: () => send('tray', 'disconnect') }, { type: 'separator' },
    { label: 'Settings', click: () => { show(); send('tray', 'settings'); } }, { label: 'Quit Voxora', click: () => { quitting = true; app.quit(); } },
  ]));
}
const badges = new Map<string, Electron.NativeImage>();
function badge(n: number) {
  if (process.platform !== 'win32' || !win) return;
  if (!n) return win.setOverlayIcon(null, '');
  const k = n > 9 ? 'plus' : String(n); let img = badges.get(k); if (!img) badges.set(k, (img = nativeImage.createFromPath(asset(`badge-${k}.png`)))); win.setOverlayIcon(img, `${n} unread`);
}

let games: ReturnType<typeof watchGames> | undefined;
function boot() {
  Menu.setApplicationMenu(null); if (!DEV) serveApp();
  if (app.isPackaged) app.setAsDefaultProtocolClient('voxora'); pendingLink = inviteFrom(process.argv);
  const ses = session.defaultSession, trusted = (u: string) => { try { return new URL(u).origin === new URL(BASE).origin || u.startsWith(BASE); } catch { return false; } };
  const ALLOWED = new Set(['media', 'display-capture', 'fullscreen', 'clipboard-sanitized-write', 'speaker-selection', 'local-network', 'local-network-access', 'loopback-network', 'screen-wake-lock']);
  ses.setPermissionRequestHandler((wc, p, cb) => cb(wc === win?.webContents && ALLOWED.has(p))); ses.setPermissionCheckHandler((_wc, p, origin) => ALLOWED.has(p) && (trusted(origin) || origin === ''));
  wireCapture(ses); ses.setSpellCheckerEnabled(settings().spellcheck);

  /* Every message from the page is checked twice: it must come from our own page, and each value is validated before use. */
  const ours = (e: IpcMainEvent | IpcMainInvokeEvent) => e.sender === win?.webContents && e.senderFrame === win.webContents.mainFrame && trusted(e.senderFrame.url);
  const on = (ch: string, fn: (...a: unknown[]) => void) => ipcMain.on(ch, (e, ...a) => { if (ours(e)) fn(...a); else log(`refused ${ch}`); });
  const handle = (ch: string, fn: (...a: unknown[]) => unknown) => ipcMain.handle(ch, (e, ...a) => { if (!ours(e)) throw new Error('refused'); return fn(...a); });
  const str = (v: unknown, max: number) => { if (typeof v !== 'string' || v.length > max) throw new Error('invalid value'); return v; };
  const origin = (v: unknown) => { const u = new URL(str(v, 300)); if (!/^https?:$/.test(u.protocol)) throw new Error('invalid server'); return u.origin; };

  const overlay = createOverlay(BASE), updater = createUpdater((s) => send('update', s));
  const keys = startHotkeys((a, down) => { if (a === 'toggleOverlay') { if (down) { const s = saveSettings({ overlayEnabled: !settings().overlayEnabled }); overlay.sync(); send('settings', s); } } else send('hotkey', a, down); });
  games = watchGames((g) => { send('game', g); overlay.game(!!g); });
  createWindow(); try { buildTray(); } catch (e) { log(`tray unavailable: ${(e as Error).message}`); }

  on('window', (a) => { if (!win) return; if (a === 'minimize') win.minimize(); else if (a === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); } else if (a === 'close') win.close(); else if (a === 'fullscreen') win.setFullScreen(true); else if (a === 'windowed') win.setFullScreen(false); });
  const applyStartup = () => { if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings().startWithWindows, path: process.env.PORTABLE_EXECUTABLE_FILE ?? process.execPath, args: ['--autostart'] }); };
  handle('settings:get', () => settings());
  handle('settings:set', (p) => { const s = saveSettings(p); applyStartup(); ses.setSpellCheckerEnabled(s.spellcheck); keys.apply(); overlay.sync(); games?.now(); return s; });
  on('relaunch', () => { quitting = true; app.relaunch(); app.quit(); });
  handle('secret:get', (s) => getSecret(origin(s))); handle('secret:set', (s, t) => setSecret(origin(s), t === null ? null : str(t, 200)));
  handle('capture:sources', () => listSources([win!.getMediaSourceId(), overlay.id() ?? '']));
  handle('capture:choose', (id, a) => { if (!/^(screen|window):\d+:\d+$/.test(str(id, 80)) || !['none', 'system', 'app'].includes(a as string)) throw new Error('invalid source'); return choose(id as string, a as 'none'); });
  handle('games:processes', () => processNames()); on('hotkeys:suspend', (v) => keys.suspend(v === true)); handle('hotkeys:available', () => hotkeysAvailable());
  on('overlay', (s) => {
    const o = s as OverlayState | null; if (o !== null && (typeof o !== 'object' || !Array.isArray(o.people))) return;
    overlay.update(o && { channel: String(o.channel).slice(0, 60), people: o.people.slice(0, 16).map((p) => ({ id: String(p.id).slice(0, 20), name: String(p.name).slice(0, 40), avatar: typeof p.avatar === 'string' && /^https?:\/\//.test(p.avatar) ? p.avatar.slice(0, 500) : null, speaking: !!p.speaking, muted: !!p.muted, deafened: !!p.deafened })) });
  });
  const host = createHost((s) => send('host', s));
  handle('host:status', () => host.status()); handle('host:start', () => host.start()); handle('host:stop', () => host.stop(true)); handle('host:signups', (v) => host.signups(v === true)); on('host:folder', () => void shell.openPath(host.folder()));
  if (host.status().auto && host.status().available) void host.start();
  const live = new Set<Notification>();
  on('notify', (n) => {
    const v = n as { title?: unknown; body?: unknown; tag?: unknown }; if (!Notification.isSupported()) return;
    const x = new Notification({ title: str(v.title, 200), body: str(v.body, 400), silent: true, icon: asset('icon.png') }); live.add(x); const done = () => live.delete(x);
    x.on('click', () => { show(); send('notify:click', str(v.tag, 60)); done(); }); x.on('close', done); x.show(); if (win && !win.isFocused()) win.flashFrame(true);
  });
  on('badge', (n) => { if (Number.isInteger(n)) badge(n as number); });
  on('voice:status', (s) => { const v = s as typeof voice; voice = { connected: !!v?.connected, muted: !!v?.muted, deafened: !!v?.deafened }; if (tray) buildTray(); win?.webContents.setBackgroundThrottling(!voice.connected); });
  handle('update:status', () => updater.status()); on('update:check', () => void updater.check()); on('update:download', () => void updater.download()); on('update:install', () => { quitting = true; void host.stop(false).then(() => updater.install()); });
  handle('system:info', async (): Promise<SystemInfo> => {
    const g = (await app.getGPUInfo('complete').catch(() => null)) as { gpuDevice?: { vendorId: number; deviceString?: string; driverVendor?: string }[]; auxAttributes?: { glRenderer?: string } } | null;
    const vendor: Record<number, string> = { 0x1002: 'AMD', 0x10de: 'NVIDIA', 0x8086: 'Intel' };
    return { app: app.getVersion(), electron: process.versions.electron!, chrome: process.versions.chrome!, os: `${process.platform === 'win32' ? 'Windows' : process.platform} ${release()}`, arch: process.arch, portable: !!process.env.PORTABLE_EXECUTABLE_DIR, packaged: app.isPackaged,
      cpu: cpus()[0]?.model ?? 'Unknown', cores: cpus().length, memoryGb: Math.round(totalmem() / 2 ** 30), gpu: [...new Set((g?.gpuDevice ?? []).map((d) => d.deviceString || vendor[d.vendorId]).filter((x): x is string => !!x).concat(g?.auxAttributes?.glRenderer ?? []))],
      gpuFeatures: app.getGPUFeatureStatus() as unknown as Record<string, string>, displays: screen.getAllDisplays().map((d) => ({ label: d.label, width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor), hz: d.displayFrequency, scale: d.scaleFactor })) };
  });
  handle('system:stats', () => { const m = app.getAppMetrics(); return { cpu: m.reduce((a, x) => a + x.cpu.percentCPUUsage, 0), memoryMb: Math.round(m.reduce((a, x) => a + (x.memory.privateBytes ?? x.memory.workingSetSize), 0) / 1024), processes: m.length }; });
  handle('system:idle', () => powerMonitor.getSystemIdleTime()); handle('system:open', (u) => openSafely(u));
  handle('cache:size', () => ses.getCacheSize()); handle('cache:clear', async () => { await ses.clearCache(); await ses.clearCodeCaches({}); });
  on('logs', () => void shell.openPath(logDir()));
  handle('save:text', async (name, text) => { const r = await dialog.showSaveDialog(win!, { defaultPath: path.basename(str(name, 120)) }); if (r.canceled || !r.filePath) return false; await writeFile(r.filePath, str(text, 50_000_000)); return true; });
  const names = new Map<string, string>();
  on('download', (u, name) => { const url = new URL(str(u, 2000)); if (!/^https?:$/.test(url.protocol)) return; names.set(url.href, path.basename(str(name, 200)).replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')); win?.webContents.downloadURL(url.href); });
  ses.on('will-download', (_e, item) => { const n = names.get(item.getURLChain()[0] ?? item.getURL()); item.setSaveDialogOptions({ defaultPath: path.join(app.getPath('downloads'), n ?? item.getFilename()) }); });
  app.on('before-quit', (e) => {
    quitting = true; keys.stop();
    // Close the database properly before leaving. Give up after a while, because PostgreSQL recovers by itself from being cut off.
    if (host.active()) { e.preventDefault(); win?.hide(); void Promise.race([host.stop(false), new Promise((r) => setTimeout(r, 15_000))]).finally(() => { setTimeout(() => app.exit(0), 3000); if (!host.active()) app.quit(); else app.exit(0); }); }
  }); app.on('activate', show); applyStartup(); log(`started ${app.getVersion()}`);
}
app.on('web-contents-created', (_e, c) => c.on('will-attach-webview', (e) => e.preventDefault()));
process.on('uncaughtException', (e) => { log(`main error: ${e.stack ?? e.message}`); });
