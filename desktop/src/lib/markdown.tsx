import { Volume2 } from 'lucide-react';
import { memo, useEffect, useState, type ReactNode } from 'react';
import { file } from './api';
import { nameOf, set, useStore, visit, type State } from '../state/store';
import { readable } from '../state/prefs';

/* Markdown becomes React elements directly. Message text is never turned into HTML, so there is nothing for a script to hide in. */
type Ctx = { serverId: string | null; key: number };
const INLINE: [RegExp, (m: RegExpExecArray, c: Ctx) => ReactNode][] = [
  [/^\\([\\`*_~|<>#[\]()!-])/, (m) => m[1]],
  [/^(`+)([\s\S]*?[^`])\1(?!`)/, (m, c) => <code key={c.key++}>{m[2]!.replace(/^ (.+) $/, '$1')}</code>],
  [/^\|\|([\s\S]+?)\|\|/, (m, c) => <Spoiler key={c.key++}>{inline(m[1]!, c)}</Spoiler>],
  [/^\*\*\*([\s\S]+?)\*\*\*/, (m, c) => <strong key={c.key++}><em>{inline(m[1]!, c)}</em></strong>],
  [/^\*\*([\s\S]+?)\*\*(?!\*)/, (m, c) => <strong key={c.key++}>{inline(m[1]!, c)}</strong>],
  [/^__([\s\S]+?)__(?!_)/, (m, c) => <u key={c.key++}>{inline(m[1]!, c)}</u>],
  [/^\*(?!\s)([^*\n]+?)\*(?!\*)/, (m, c) => <em key={c.key++}>{inline(m[1]!, c)}</em>],
  [/^_(?!\s)([^_\n]+?)_(?![A-Za-z0-9_])/, (m, c) => <em key={c.key++}>{inline(m[1]!, c)}</em>],
  [/^~~([\s\S]+?)~~/, (m, c) => <s key={c.key++}>{inline(m[1]!, c)}</s>],
  [/^<@(\d{19})>/, (m, c) => <UserMention key={c.key++} id={m[1]!} serverId={c.serverId} />], [/^<@&(\d{19})>/, (m, c) => <RoleMention key={c.key++} id={m[1]!} serverId={c.serverId} />], [/^<#(\d{19})>/, (m, c) => <ChannelMention key={c.key++} id={m[1]!} />],
  [/^@(everyone|here)\b/, (m, c) => <span key={c.key++} className="mention">@{m[1]}</span>],
  [/^<a?:([a-z0-9_]{2,32}):(\d{19}):([A-Za-z0-9_-]{16,64})>/i, (m, c) => <img key={c.key++} className="emoji" draggable={false} src={file(`/files/emoji/${m[3]}.webp`)} alt={`:${m[1]}:`} title={`:${m[1]}:`} />],
  [/^\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]{1,1500})\)/, (m, c) => <Link key={c.key++} url={m[2]!}>{inline(m[1]!, { ...c, key: 0 })}</Link>],
  [/^<(https?:\/\/[^\s>]{1,1500})>/, (m, c) => <Link key={c.key++} url={m[1]!}>{m[1]}</Link>],
  [/^https?:\/\/[^\s<>"'|]{2,1500}/, (m, c) => { const u = trimUrl(m[0]); return [<Link key={c.key++} url={u}>{u}</Link>, m[0].slice(u.length)]; }],
];
/** Leave closing punctuation outside the link, unless its opening bracket is part of the address. */
function trimUrl(u: string) { let x = u.replace(/[.,!?;:*_~]+$/, ''); while (x.endsWith(')') && x.split('(').length < x.split(')').length) x = x.slice(0, -1).replace(/[.,!?;:]+$/, ''); return x; }
function inline(t: string, c: Ctx): ReactNode[] {
  const out: ReactNode[] = []; let text = '', i = 0, prev = '';
  while (i < t.length) {
    const ch = t[i]!; let hit = false;
    if ('\\`|*_~<@[h'.includes(ch) && !((ch === 'h' || ch === '_' || ch === '@') && /[A-Za-z0-9]/.test(prev))) for (const [re, f] of INLINE) { const m = re.exec(t.slice(i, i + 4200)); if (m) { if (text) { out.push(text); text = ''; } out.push(f(m, c)); i += m[0].length; prev = m[0].at(-1)!; hit = true; break; } }
    if (!hit) { text += ch; prev = ch; i++; }
  }
  if (text) out.push(text); return out;
}
function blocks(src: string, c: Ctx): ReactNode[] {
  const out: ReactNode[] = [], parts = src.split(/(```[\s\S]*?```)/g);
  for (const p of parts) {
    const code = p.match(/^```(?:([A-Za-z0-9+#-]{1,20})\n)?([\s\S]*?)```$/);
    if (code && code[2]!.trim()) { out.push(<Code key={c.key++} lang={code[1] ?? ''} text={code[2]!.replace(/^\n|\n$/g, '')} />); continue; }
    const lines = p.replace(/^\n|\n$/g, '').split('\n'); let buf: string[] = []; const flush = () => { if (buf.length) { const t = buf.join('\n'); if (t) out.push(<div key={c.key++}>{inline(t, c)}</div>); buf = []; } };
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i]!, h = l.match(/^(#{1,3}) (.+)/);
      if (h) { flush(); const T = `h${h[1]!.length}` as 'h1'; out.push(<T key={c.key++}>{inline(h[2]!, c)}</T>); }
      else if (/^>(>>)? /.test(l)) { flush(); const q: string[] = []; if (l.startsWith('>>> ')) { q.push(l.slice(4), ...lines.slice(i + 1)); i = lines.length; } else { while (i < lines.length && lines[i]!.startsWith('> ')) q.push(lines[i++]!.slice(2)); i--; } out.push(<blockquote key={c.key++}>{inline(q.join('\n'), c)}</blockquote>); }
      else if (/^(\s*[-*] |\s*\d{1,4}[.)] )\S/.test(l)) { flush(); const num = /^\s*\d/.test(l), re = num ? /^\s*\d{1,4}[.)] (.+)/ : /^\s*[-*] (.+)/, items: string[] = []; const start = num ? parseInt(l.trim(), 10) : undefined; while (i < lines.length && re.test(lines[i]!)) items.push(lines[i++]!.match(re)![1]!); i--; const li = items.map((x, n) => <li key={n}>{inline(x, c)}</li>); out.push(num ? <ol key={c.key++} start={start}>{li}</ol> : <ul key={c.key++}>{li}</ul>); }
      else buf.push(l);
    }
    flush();
  }
  return out;
}
export const Markdown = memo(function Markdown({ text, serverId }: { text: string; serverId: string | null }) {
  const big = /^(?:\p{Extended_Pictographic}(?:\ufe0f|\u200d\p{Extended_Pictographic}|\p{Emoji_Modifier})*\s*|<a?:[a-z0-9_]+:\d{19}:[\w-]+>\s*){1,8}$/iu.test(text);
  return <div className="md selectable" style={big ? { fontSize: '2.3em', lineHeight: 1.25 } : undefined}>{blocks(text, { serverId, key: 0 })}</div>;
});
/** Message text as one plain line, for notifications and reply previews. */
export function plain(t: string, s: State, serverId?: string | null) {
  return t.replace(/```[\s\S]*?```/g, '(code)').replace(/\|\|[\s\S]+?\|\|/g, '(spoiler)').replace(/<@(\d{19})>/g, (_, i) => '@' + nameOf(s, i, serverId)).replace(/<@&(\d{19})>/g, (_, i) => '@' + (s.servers[serverId ?? '']?.roles.find((r) => r.id === i)?.name ?? 'role')).replace(/<#(\d{19})>/g, (_, i) => '#' + (s.channels[i]?.name ?? 'channel')).replace(/<a?:([a-z0-9_]+):\d{19}:[\w-]+>/gi, ':$1:').replace(/\[([^\]]+)\]\(https?:[^)]+\)/g, '$1').replace(/(\*\*|__|~~|`)/g, '').replace(/\s+/g, ' ').trim();
}
function Spoiler({ children }: { children: ReactNode }) { const [o, s] = useState(false); return <span role="button" tabIndex={0} aria-label={o ? undefined : 'Spoiler. Press to show'} className={`spoiler ${o ? 'open' : ''}`} onClick={() => s(true)} onKeyDown={(e) => e.key === 'Enter' && s(true)}>{children}</span>; }
export function Link({ url, children }: { url: string; children: ReactNode }) {
  return <a href={url} title={url} onClick={(e) => { e.preventDefault(); const shown = typeof children === 'string' ? children : ''; const inv = url.match(/\/invite\/([A-Za-z0-9]{4,20})\/?$/); if (inv) return set((s) => ({ modals: [...s.modals, { t: 'join', code: inv[1]! }] })); if (shown === url) return void window.voxora.system.openExternal(url); set((s) => ({ modals: [...s.modals, { t: 'confirm', title: 'Open this link?', body: url, yes: 'Open', run: () => window.voxora.system.openExternal(url) }] })); }}>{children}</a>;
}
function UserMention({ id, serverId }: { id: string; serverId: string | null }) { const n = useStore((s) => nameOf(s, id, serverId)); return <button className="mention" onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); set({ popover: { userId: id, serverId, x: b.right + 8, y: b.top } }); }}>@{n}</button>; }
function RoleMention({ id, serverId }: { id: string; serverId: string | null }) { const r = useStore((s) => s.servers[serverId ?? '']?.roles.find((x) => x.id === id)); return <span className="mention" style={r?.color ? { color: readable(r.color, '#1a1a1f'), background: r.color2 ? `linear-gradient(90deg, ${r.color}33, ${r.color2}33)` : r.color + '26' } : undefined}>@{r?.name ?? 'deleted role'}</span>; }
function ChannelMention({ id }: { id: string }) { const c = useStore((s) => s.channels[id]); return c ? <button className="mention" title={c.type === 'voice' ? 'Shows the channel. You won’t join until you press Join voice.' : undefined} onClick={() => visit(id)}>{c.type === 'voice' ? <Volume2 size="1em" className="mr-1 inline align-[-.12em]" aria-label="Voice channel" /> : '#'}{c.name}</button> : <span className="mention">#no-access</span>; }
interface Node { type: string; value?: string; properties?: { className?: string[] }; children?: Node[] }
const toReact = (n: Node, i: number): ReactNode => (n.type === 'text' ? n.value : <span key={i} className={n.properties?.className?.join(' ')}>{n.children?.map(toReact)}</span>);
function Code({ lang, text }: { lang: string; text: string }) {
  const [tree, setTree] = useState<ReactNode>(null), [ok, setOk] = useState(false);
  useEffect(() => { if (!lang || text.length > 20000) return; let on = true; void import('./highlight').then(({ highlight }) => { const t = highlight(lang, text); if (on && t) setTree((t as unknown as Node).children!.map(toReact)); }); return () => { on = false; }; }, [lang, text]);
  return <div className="group/code relative"><pre><code>{tree ?? text}</code></pre><button className="absolute right-2 top-2 rounded-md bg-raised px-2 py-1 text-xs text-dim opacity-0 hover:text-text focus-visible:opacity-100 group-hover/code:opacity-100" onClick={() => { void navigator.clipboard.writeText(text); setOk(true); setTimeout(() => setOk(false), 1500); }}>{ok ? 'Copied' : 'Copy'}</button></div>;
}
