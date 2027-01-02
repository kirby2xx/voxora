import { Check, CircleAlert, X } from 'lucide-react';
import { lazy, Suspense, useEffect } from 'react';
import { markRead } from './lib/actions';
import { boot, pickServer, reachable } from './lib/servers';
import { serverUrl } from './lib/api';
import { drop, socket, totalBadge } from './lib/socket';
import { leave, setDeaf, setMute, setPtt, stopShare, useVoice } from './lib/voice';
import { applyTheme, prefs, usePrefs } from './state/prefs';
import { close, get, go, open, orderChannels, set, useStore, visit, type Modal } from './state/store';
import { Auth, Hosting, Loading, Offline, PickServer } from './components/Auth';
import { Chat } from './components/Chat';
import { Discover, Friends } from './components/Home';
import { LaterModal, RemindModal, ScheduleModal } from './components/Later';
import { ChannelSettings, Confirm, CreateChannel, CreateServer, GameInviteModal, GroupModal, ImageView, InviteModal, JoinServer, ReportModal, ScreenPicker, ServerProfile, Switcher, VerifyModal } from './components/Modals';
import { ProfilePopover } from './components/people';
import { PickRoles, ViewingAs } from './components/roles';
import { IncomingCall, Rail, Sidebar, TitleBar } from './components/Shell';
import { Empty, MenuHost } from './components/ui';

// Settings are large and rarely open, so they load on demand.
const Settings = lazy(() => import('./settings/Settings').then((m) => ({ default: m.Settings }))), ServerSettings = lazy(() => import('./settings/ServerSettings').then((m) => ({ default: m.ServerSettings })));
function Dialog({ m }: { m: Modal }) {
  switch (m.t) {
    case 'createServer': return <CreateServer />; case 'join': return <JoinServer code={m.code} />; case 'invite': return <InviteModal serverId={m.serverId} />; case 'createChannel': return <CreateChannel {...m} />; case 'channel': return <ChannelSettings channelId={m.channelId} />; case 'server': return <ServerSettings serverId={m.serverId} tab={m.tab} />; case 'settings': return <Settings tab={m.tab} />; case 'screen': return <ScreenPicker />; case 'pickRoles': return <PickRoles serverId={m.serverId} />; case 'later': return <LaterModal tab={m.tab} />; case 'remind': return <RemindModal m={m} />; case 'schedule': return <ScheduleModal m={m} />; case 'group': return <GroupModal channelId={m.channelId} />; case 'report': return <ReportModal {...m} />; case 'image': return <ImageView url={m.url} name={m.name} />; case 'switcher': return <Switcher />; case 'serverProfile': return <ServerProfile serverId={m.serverId} />; case 'gameInvite': return <GameInviteModal />; case 'verify': return <VerifyModal />; case 'confirm': return <Confirm m={m} />;
  }
}
const Toasts = () => { const l = useStore((s) => s.toasts); return <div role="status" aria-live="polite" className="pointer-events-none fixed top-12 left-1/2 z-[180] flex w-96 -translate-x-1/2 flex-col gap-2">{l.map((t) => <div key={t.id} className="a-rise pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-raised p-3.5 shadow-2xl">{t.kind === 'ok' ? <Check size={18} className="mt-px shrink-0 text-ok" /> : t.kind === 'bad' ? <CircleAlert size={18} className="mt-px shrink-0 text-bad" /> : null}<span className="selectable flex-1">{t.text}</span><button aria-label="Dismiss" className="text-faint hover:text-text" onClick={() => set((s) => ({ toasts: s.toasts.filter((x) => x !== t) }))}><X size={15} /></button></div>)}</div>; };
function Workspace() { const id = useStore((s) => s.channelId), sv = useStore((s) => s.serverId), tab = useStore((s) => s.homeTab); return <div className="flex min-h-0 flex-1 px-[var(--gap)] pb-[var(--gap)]" style={{ gap: 'var(--gap)' }}><Rail /><Sidebar /><main className="panel relative min-w-0 flex-1">{id ? <Chat key={id} id={id} /> : sv ? <Empty title="Pick a channel">Choose one from the list to start talking.</Empty> : tab === 'friends' ? <Friends /> : <Discover />}</main></div>; }

function shortcuts(e: KeyboardEvent) {
  if (get().phase !== 'ready' || e.defaultPrevented) return; const k = e.key.toLowerCase(), v = useVoice.getState(), hit = (f: () => void) => { e.preventDefault(); f(); };
  if (e.ctrlKey && !e.shiftKey && k === 'k') return hit(() => (get().modals.at(-1)?.t === 'switcher' ? close() : open({ t: 'switcher' }))); if (e.ctrlKey && e.shiftKey && k === 'm') return hit(() => setMute(!v.mute)); if (e.ctrlKey && e.shiftKey && k === 'd') return hit(() => setDeaf(!v.deaf)); if (e.ctrlKey && k === ',') return hit(() => open({ t: 'settings' }));
  if (get().modals.length) return; if (e.ctrlKey && k === 'f' && get().channelId) return hit(() => set({ panel: 'search' }));
  if (e.altKey && (k === 'arrowup' || k === 'arrowdown')) return hit(() => { const s = get(), l = s.serverId ? orderChannels(s.servers[s.serverId]!.channels).filter((c) => c.type !== 'category').map((c) => c.id) : s.dms, i = l.indexOf(s.channelId ?? ''); const n = l[(i + (k === 'arrowup' ? -1 : 1) + l.length) % l.length]; if (n) visit(n); });
  if (k === 'escape' && get().channelId) markRead(get().channelId!); const t = e.target as HTMLElement; if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && !t.closest('input,textarea,select,button,[role=menu]')) document.getElementById('composer')?.focus();
}
/** Status changes made by game rules are undone when the game closes, unless the person changed it meanwhile. */
let before: string | null = null;
export function App() {
  const phase = useStore((s) => s.phase), modals = useStore((s) => s.modals), pop = useStore((s) => s.popover);
  useEffect(() => { applyTheme(prefs()); return usePrefs.subscribe(applyTheme); }, []);
  useEffect(() => {
    const n = window.voxora, off = [
      n.hotkeys.onAction((a, down) => { const v = useVoice.getState(); if (a === 'ptt') return setPtt(down); if (!down) return; if (a === 'toggleMute') setMute(!v.mute); if (a === 'toggleDeafen') setDeaf(!v.deaf); if (a === 'disconnect' && v.channelId) void leave(); if (a === 'toggleStream' && v.status === 'connected') { if (v.sharing) void stopShare(); else if (v.canStream) open({ t: 'screen' }); } }),
      n.onTray((a) => { const v = useVoice.getState(); if (a === 'mute') setMute(!v.mute); if (a === 'deafen') setDeaf(!v.deaf); if (a === 'disconnect') void leave(); if (a === 'settings' && get().phase === 'ready') open({ t: 'settings' }); }),
      n.onNotifyClick((t) => (t === 'later' ? void (get().modals.some((m) => m.t === 'later') || open({ t: 'later' })) : t === 'friends' ? go(null, null) : visit(t))), n.updates.onStatus((u) => set({ update: u })), n.host.onStatus((h) => set({ host: h })), n.onLink((l) => { const [c, sv] = l.split('|') as [string, string?]; let at = ''; try { at = sv ? new URL(decodeURIComponent(sv)).origin : ''; } catch { /* no usable address in the link */ } const go1 = () => open({ t: 'join', code: c }); if (at && at !== reachable(serverUrl())) { const link = `${at}/invite/${c}`; if (get().phase === 'ready') open({ t: 'confirm', title: 'That invite is for another server', body: `Leave this one and connect to ${at}? You can switch back in Settings.`, yes: 'Switch', run: () => { void leave(); drop(); pickServer(link); } }); else pickServer(link); return; } if (get().phase === 'ready') go1(); else { const u = useStore.subscribe((s) => { if (s.phase === 'ready') { u(); go1(); } }); } }),
      n.games.onChange((g) => { set({ game: g }); const s = get(), sk = socket(); if (!sk || s.phase !== 'ready') return; sk.emit('presence:set', { activity: g && { name: g.name, appId: g.appId, startedAt: g.startedAt } }); const want = g ? prefs().gameRules[g.name.toLowerCase()]?.dnd ?? prefs().autoDnd : false; if (want && s.me.status === 'online') { before = 'online'; sk.emit('presence:set', { status: 'dnd' }); set({ me: { ...s.me, status: 'dnd' } }); } else if (!want && before) { if (s.me.status === 'dnd') { sk.emit('presence:set', { status: 'online' }); set({ me: { ...s.me, status: 'online' } }); } before = null; } }),
    ]; void n.host.status().then((h) => set({ host: h })); void n.updates.status().then((u) => set({ update: u })); addEventListener('keydown', shortcuts);
    let afk = false; const idle = setInterval(() => { const m = prefs().autoIdle; void n.system.idleSeconds().then((s) => { const now = m > 0 && s > m * 60; if (now !== afk) { afk = now; socket()?.emit('presence:set', { afk }); } }); }, 30_000);
    let last = -1; const count = setInterval(() => { if (get().phase !== 'ready') return; const c = totalBadge(); if (c !== last) { last = c; n.badge(c); document.title = c ? `(${c}) Voxora` : 'Voxora'; } }, 1000);
    try { set({ order: JSON.parse(localStorage.getItem('voxora.order') ?? '[]') }); } catch { /* default order */ } void boot();
    const stop = (e: DragEvent) => e.preventDefault(); addEventListener('dragover', stop); addEventListener('drop', stop); return () => { off.forEach((f) => f()); removeEventListener('keydown', shortcuts); clearInterval(idle); clearInterval(count); removeEventListener('dragover', stop); removeEventListener('drop', stop); };
  }, []);
  return <div className="flex h-full flex-col"><TitleBar />{phase === 'boot' || phase === 'loading' ? <Loading text={phase === 'loading' ? 'Connecting' : undefined} /> : phase === 'server' ? <PickServer /> : phase === 'host' ? <Hosting /> : phase === 'offline' ? <Offline /> : phase === 'auth' ? <Auth /> : <><div className="flex min-h-0 flex-1 flex-col" inert={modals.length > 0}><ViewingAs /><Workspace /></div><IncomingCall /></>}{phase === 'ready' && <Suspense>{modals.map((m, i) => <Dialog key={`${m.t}${i}`} m={m} />)}</Suspense>}{phase === 'ready' && pop && <ProfilePopover key={pop.userId + pop.x} />}<MenuHost /><Toasts /></div>;
}
