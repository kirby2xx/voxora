import '@fontsource-variable/onest';
import type { OverlayState } from '../electron/api';
declare const overlay: { on(cb: (s: OverlayState | null, corner: string) => void): void };
const list = document.getElementById('l')!, title = document.getElementById('c')!;
overlay.on((s, corner) => {
  if (!s) return;
  document.body.className = corner.endsWith('r') ? 'r' : ''; title.textContent = s.channel;
  list.replaceChildren(...s.people.map((p) => {
    const row = document.createElement('div'), a = document.createElement('div'), n = document.createElement('div');
    row.className = `p${p.speaking ? ' s' : ''}${p.muted ? ' m' : ''}${p.deafened ? ' d' : ''}`; a.className = 'a'; n.className = 'n'; n.textContent = p.name;
    if (p.avatar) a.style.backgroundImage = `url(${JSON.stringify(p.avatar)})`; else a.textContent = p.name.slice(0, 1).toUpperCase();
    row.append(a, n); return row;
  }));
});
