import { Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { ServerEmoji } from '@voxora/shared';
import { api, file } from '../lib/api';
import { usePrefs } from '../state/prefs';
import { useStore } from '../state/store';
import { cx, Empty, Spinner } from './ui';

export interface E { emoji: string; name: string; slug: string }
let data: { name: string; slug: string; emojis: E[] }[] | null = null;
/** The emoji list is only loaded the first time it's needed. */
export async function loadEmoji() { data ??= (await import('unicode-emoji-json/data-by-group.json')).default as unknown as typeof data; return data!; }
export const emojiCode = (e: ServerEmoji) => `<:${e.name}:${e.id}:${e.url.split('/').pop()!.replace('.webp', '')}>`;
export async function findEmoji(q: string, n = 8) { const d = await loadEmoji(), out: E[] = []; for (const g of d) for (const e of g.emojis) if (e.slug.includes(q)) out.push(e); return out.sort((a, b) => Number(!a.slug.startsWith(q)) - Number(!b.slug.startsWith(q)) || a.slug.length - b.slug.length).slice(0, n); }
export const remember = (e: string) => { const p = usePrefs.getState(); p.set({ recentEmoji: [e, ...p.recentEmoji.filter((x) => x !== e)].slice(0, 24) }); };

export function EmojiPicker({ onPick, serverId }: { onPick: (text: string, reaction: string) => void; serverId: string | null }) {
  const [d, setD] = useState(data), [q, setQ] = useState(''), servers = useStore((s) => s.servers), recent = usePrefs((p) => p.recentEmoji), box = useRef<HTMLDivElement>(null);
  useEffect(() => { void loadEmoji().then(setD); }, []);
  const list = useMemo(() => Object.values(servers).filter((s) => s.emojis.length).sort((a, b) => Number(b.id === serverId) - Number(a.id === serverId)), [servers, serverId]);
  const k = q.trim().toLowerCase().replace(/\s+/g, '_'), pick = (e: string) => { remember(e); onPick(e, e); }, B = ({ e }: { e: E }) => <button title={e.slug} aria-label={e.name} onClick={() => pick(e.emoji)} className="grid size-9 place-items-center rounded-lg text-[1.45rem] hover:bg-active">{e.emoji}</button>;
  const H = ({ t }: { t: string }) => <h4 className="sticky top-0 z-10 bg-raised py-1.5 text-xs font-semibold text-dim">{t}</h4>;
  return <div className="flex h-96 w-[21.5rem] flex-col">
    <label className="m-3 mb-1 flex items-center gap-2 rounded-lg bg-bg px-3 ring-1 ring-line ring-inset"><Search size={15} className="text-faint" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find an emoji" aria-label="Find an emoji" className="h-9 flex-1 bg-transparent" /></label>
    <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-3 pb-2">
      {!k && recent.length > 0 && <><H t="Recently used" /><div className="grid grid-cols-8">{recent.slice(0, 16).map((e) => <button key={e} onClick={() => pick(e)} className="grid size-9 place-items-center rounded-lg text-[1.45rem] hover:bg-active">{e}</button>)}</div></>}
      {list.map((s) => { const m = s.emojis.filter((e) => e.name.toLowerCase().includes(k)); return m.length ? <section key={s.id}><H t={s.name} /><div className="grid grid-cols-8">{m.map((e) => <button key={e.id} title={`:${e.name}:`} aria-label={e.name} onClick={() => onPick(emojiCode(e), `${e.name}:${e.id}`)} className="grid size-9 place-items-center rounded-lg hover:bg-active"><img src={file(e.url)} alt="" className="size-7 object-contain" loading="lazy" /></button>)}</div></section> : null; })}
      {!d ? <div className="grid h-40 place-items-center"><Spinner /></div> : d.map((g) => { const m = k ? g.emojis.filter((e) => e.slug.includes(k)) : g.emojis; return m.length ? <section key={g.slug} id={`e-${g.slug}`} style={{ contentVisibility: 'auto', containIntrinsicSize: `auto ${Math.ceil(m.length / 8) * 36 + 30}px` }}><H t={g.name} /><div className="grid grid-cols-8">{m.map((e) => <B key={e.slug} e={e} />)}</div></section> : null; })}
    </div>
    {d && !k && <nav className="flex justify-between border-t border-line px-3 py-1.5">{d.map((g) => <button key={g.slug} title={g.name} aria-label={g.name} onClick={() => box.current?.querySelector(`#e-${g.slug}`)?.scrollIntoView()} className="grid size-8 place-items-center rounded-lg text-lg opacity-70 hover:bg-active hover:opacity-100">{g.emojis[0]!.emoji}</button>)}</nav>}
  </div>;
}
interface Gif { id: string; title: string; preview: string; width: number; height: number; url: string }
export function GifPicker({ onPick }: { onPick: (url: string) => void }) {
  const on = useStore((s) => s.info?.gifsEnabled), fav = usePrefs((p) => p.favouriteGifs), [q, setQ] = useState(''), [l, setL] = useState<Gif[] | null>(null), [err, setErr] = useState('');
  useEffect(() => { if (!on) return; const t = setTimeout(() => { api.get<Gif[]>(`/gifs?q=${encodeURIComponent(q)}`).then((x) => { setL(x); setErr(''); }, (e) => setErr(e.message)); }, q ? 350 : 0); return () => clearTimeout(t); }, [q, on]);
  return <div className="flex h-96 w-[25rem] flex-col">
    {on && <label className="m-3 mb-2 flex items-center gap-2 rounded-lg bg-bg px-3 ring-1 ring-line ring-inset"><Search size={15} className="text-faint" /><input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search GIPHY" aria-label="Search GIFs" className="h-9 flex-1 bg-transparent" /></label>}
    <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
      {!q && fav.length > 0 && <><h4 className="py-2 text-xs font-semibold text-dim">Your saved GIFs</h4><div className="columns-2 gap-2">{fav.map((u) => <button key={u} onClick={() => onPick(u)} className="mb-2 block w-full truncate rounded-lg bg-bg px-3 py-3 text-left text-[.8125rem] text-dim hover:text-text">{decodeURIComponent(u.split('/').pop() ?? u)}</button>)}</div></>}
      {!on ? <Empty title="GIF search isn’t set up here">Paste a GIF link or attach a GIF file and it will play in chat. The server’s host can turn on search by adding a free GIPHY key.</Empty> : err ? <Empty title="No GIFs right now">{err}</Empty> : !l ? <div className="grid h-40 place-items-center"><Spinner /></div> : l.length ? <div className="columns-2 gap-2">{l.map((g) => <button key={g.id} onClick={() => onPick(g.url)} aria-label={g.title || 'GIF'} className="mb-2 block w-full overflow-hidden rounded-lg bg-bg ring-accent hover:ring-2"><img src={file(g.preview)} alt="" loading="lazy" className="w-full" style={{ aspectRatio: g.width / g.height }} /></button>)}</div> : <Empty title="Nothing found">Try another word.</Empty>}
    </div>{on && <div className={cx('border-t border-line px-3 py-1.5 text-right text-xs text-faint')}>Powered by GIPHY</div>}
  </div>;
}
