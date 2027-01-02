import { AtSign, Clock, Film, Volume2, FileText, Gamepad2, Paperclip, Plus, SendHorizontal, Smile, X, EyeOff, Eye } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Attachment, Channel } from '@voxora/shared';
import { send, uploadFile } from '../lib/actions';
import { file } from '../lib/api';
import { bytes } from '../lib/format';
import { socket } from '../lib/socket';
import { usePrefs } from '../state/prefs';
import { can, channelName, historyOf, nameOf, open, set, toast, useStore } from '../state/store';
import { emojiCode, EmojiPicker, findEmoji, GifPicker, remember } from './Emoji';
import { Float } from './Message';
import { Avatar, cx, Icon, menu } from './ui';

interface Up { key: string; file: File; url: string | null; progress: number; done?: Attachment; error?: string; spoiler: boolean; stop: AbortController }
const drafts = new Map<string, string>(), ups = new Map<string, Up[]>();
interface Hint { key: string; label: string; sub?: string; pic?: React.ReactNode; insert: string }
/** What you see in the box is readable text. Names turn into ids only when the message is sent. */
function encode(text: string, c: Channel) {
  const s = useStore.getState(), sv = c.serverId ? s.servers[c.serverId] : undefined, people = (c.serverId ? Object.values(s.members[c.serverId] ?? {}).map((m) => m.user) : c.recipients) ?? [];
  const parts = text.split(/(```[\s\S]*?```|`[^`]*`)/g);
  return parts.map((p, i) => i % 2 ? p : p
    .replace(/(^|[^\w@/])@([a-z0-9][a-z0-9._]{1,20}[a-z0-9])/gi, (m, a: string, n: string) => { const u = people.find((x) => x.username === n.toLowerCase()); return u ? `${a}<@${u.id}>` : m; })
    .replace(/@\[([^\]]{1,40})\]/g, (m, n: string) => { const r = sv?.roles.find((x) => x.name === n); return r ? `<@&${r.id}>` : m; })
    .replace(/#\[([^\]]{1,40})\]/g, (m, n: string) => { const v = sv?.channels.find((x) => x.type === 'voice' && x.name === n); return v ? `<#${v.id}>` : m; })
    .replace(/(^|\s)#([^\s#]{1,40})/g, (m, a: string, n: string) => { const t = sv?.channels.find((x) => x.type === 'text' && x.name === n); return t ? `${a}<#${t.id}>` : m; })
    .replace(/:([a-z0-9_]{2,32}):/gi, (m, n: string) => { const e = [...(sv?.emojis ?? []), ...Object.values(s.servers).flatMap((x) => x.emojis)].find((x) => x.name === n); return e ? emojiCode(e) : m; })).join('');
}
export function Composer({ c }: { c: Channel }) {
  const [text, setText] = useState(drafts.get(c.id) ?? ''), [files, setFiles] = useState<Up[]>(ups.get(c.id) ?? []), [pop, setPop] = useState<'emoji' | 'gif' | null>(null), [hints, setHints] = useState<Hint[]>([]), [sel, setSel] = useState(0), [drop, setDrop] = useState(false), [wait, setWait] = useState(0), ref = useRef<HTMLTextAreaElement>(null), pickRef = useRef<HTMLInputElement>(null), at = useRef({ x: 0, y: 0 }), typed = useRef(0);
  const reply = useStore((s) => (s.reply?.channelId === c.id ? s.reply : null)), me = useStore((s) => s.me), write = useStore((s) => can(s, c.id, 'SEND_MESSAGES')), attach = useStore((s) => can(s, c.id, 'ATTACH_FILES')), bypass = useStore((s) => can(s, c.id, 'MANAGE_MESSAGES')), name = useStore((s) => channelName(s, c.id)), max = useStore((s) => s.info?.maxUploadBytes ?? 1e8), timeout = useStore((s) => (c.serverId ? s.servers[c.serverId]?.me.timeoutUntil : null)), enter = usePrefs((p) => p.sendOnEnter);
  const blocked = useStore((s) => c.type === 'dm' && s.relations[c.recipients?.find((r) => r.id !== me.id)?.id ?? '']?.type === 'blocked');
  useEffect(() => { drafts.set(c.id, text); const e = ref.current; if (e) { e.style.height = '0'; e.style.height = `${Math.min(e.scrollHeight, innerHeight * 0.45)}px`; } }, [text, c.id]); useEffect(() => { ups.set(c.id, files); }, [files, c.id]); useEffect(() => { ref.current?.focus(); }, [c.id, reply]);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const patch = (k: string, p: Partial<Up>) => setFiles((l) => l.map((x) => (x.key === k ? { ...x, ...p } : x)));
  const add = (list: File[]) => {
    if (!attach) return toast('You can’t attach files here.', 'bad'); const room = 10 - files.length; if (list.length > room) toast('You can send up to 10 files at once.', 'bad');
    for (const f of list.slice(0, room)) { if (f.size > max) { toast(`${f.name} is over this server’s ${bytes(max)} limit.`, 'bad'); continue; } const u: Up = { key: crypto.randomUUID(), file: f, url: f.type.startsWith('image/') ? URL.createObjectURL(f) : null, progress: 0, spoiler: false, stop: new AbortController() }; setFiles((l) => [...l, u]); uploadFile<Attachment>(f, (p) => patch(u.key, { progress: p }), u.stop.signal).then((d) => patch(u.key, { done: d, progress: 1 }), (e) => e.name !== 'AbortError' && patch(u.key, { error: e.message })); }
  };
  const drop1 = (u: Up) => { u.stop.abort(); if (u.url) URL.revokeObjectURL(u.url); setFiles((l) => l.filter((x) => x.key !== u.key)); };
  const suggest = async (v: string, pos: number) => {
    const b = v.slice(0, pos), s = useStore.getState(), sv = c.serverId ? s.servers[c.serverId] : undefined; let m; setSel(0);
    if ((m = b.match(/(?:^|\s)@([\w. ]{0,20})$/))) { const q = m[1]!.toLowerCase(); const ppl = (c.serverId ? Object.values(s.members[c.serverId] ?? {}).map((x) => x.user) : c.recipients ?? []).filter((u) => u.id !== me.id && (u.username.includes(q) || u.displayName.toLowerCase().includes(q) || nameOf(s, u.id, c.serverId).toLowerCase().includes(q))).slice(0, 7); return setHints([...ppl.map((u): Hint => ({ key: u.id, label: nameOf(s, u.id, c.serverId), sub: u.username, pic: <Avatar id={u.id} serverId={c.serverId} size={24} />, insert: `@${u.username} ` })), ...(sv ? [...(can(s, c.id, 'MENTION_EVERYONE') ? ['everyone'] : []).filter((x) => x.startsWith(q)).map((x): Hint => ({ key: x, label: '@' + x, sub: 'Notify the whole server', insert: `@${x} ` })), ...sv.roles.filter((r) => !r.isDefault && (r.mentionable || can(s, c.id, 'MENTION_EVERYONE')) && r.name.toLowerCase().includes(q)).slice(0, 4).map((r): Hint => ({ key: r.id, label: '@' + r.name, sub: 'Role', pic: <AtSign size={18} style={{ color: r.color ?? undefined }} />, insert: `@[${r.name}] ` }))] : [])]); }
    if (sv && (m = b.match(/(?:^|\s)#([^\s#]{0,30})$/))) { const q = m[1]!.toLowerCase(); return setHints(sv.channels.filter((x) => x.type !== 'category' && x.name.toLowerCase().includes(q)).slice(0, 8).map((x): Hint => x.type === 'voice' ? { key: x.id, label: x.name, sub: 'Voice', pic: <Volume2 size={17} />, insert: `#[${x.name}] ` } : { key: x.id, label: '#' + x.name, insert: `#${x.name} ` })); }
    if ((m = b.match(/(?:^|\s):([a-z0-9_]{2,30})$/i))) { const q = m[1]!.toLowerCase(), cu = Object.values(s.servers).flatMap((x) => x.emojis).filter((e) => e.name.toLowerCase().includes(q)).slice(0, 5); const u = await findEmoji(q, 8 - cu.length); return setHints([...cu.map((e): Hint => ({ key: e.id, label: `:${e.name}:`, pic: <img src={file(e.url)} alt="" className="size-6 object-contain" />, insert: `:${e.name}: ` })), ...u.map((e): Hint => ({ key: e.slug, label: `:${e.slug}:`, pic: <span className="text-xl">{e.emoji}</span>, insert: e.emoji + ' ' }))]); }
    setHints([]);
  };
  const insert = (t: string) => { const e = ref.current!, a = e.selectionStart, v = text.slice(0, a) + t + text.slice(e.selectionEnd); setText(v); requestAnimationFrame(() => { e.focus(); e.setSelectionRange(a + t.length, a + t.length); }); };
  const use = (h: Hint) => { const e = ref.current!, pos = e.selectionStart, b = text.slice(0, pos).replace(/(^|\s)[@#:][\w. ]*$/, (m) => (/^\s/.test(m) ? m[0]! : '')), v = b + h.insert + text.slice(pos); setText(v); setHints([]); requestAnimationFrame(() => { e.focus(); e.setSelectionRange(b.length + h.insert.length, b.length + h.insert.length); }); };
  const busy = files.some((f) => !f.done && !f.error), over = text.length > 4000;
  const go = (raw = text) => {
    const body = encode(raw.trim(), c); if ((!body && !files.some((f) => f.done)) || over || wait) return; if (busy) return toast('Your files are still uploading.');
    const ok = files.filter((f) => f.done); void send(c.id, body, { replyTo: reply, attachmentIds: ok.map((f) => f.done!.id), spoilers: ok.filter((f) => f.spoiler).map((f) => f.done!.id) });
    if (raw === text) { setText(''); setFiles([]); } set({ reply: null }); setHints([]); if (c.slowmode && !bypass) setWait(c.slowmode);
  };
  const later = (e: React.MouseEvent) => menu(e, [{ label: 'Schedule message', icon: <Clock size={15} />, run: schedule }]);
  const schedule = () => {
    const body = encode(text.trim(), c), ok = files.filter((f) => f.done); if (!body && !ok.length) return toast('Write the message first, then schedule it.'); if (over) return; if (busy) return toast('Your files are still uploading.');
    open({ t: 'schedule', channelId: c.id, content: body, files: ok.length, extra: { replyToId: reply?.id, attachmentIds: ok.map((f) => f.done!.id), spoilers: ok.filter((f) => f.spoiler).map((f) => f.done!.id) }, done: () => { drafts.set(c.id, ''); ups.set(c.id, []); setText(''); setFiles([]); set({ reply: null }); } });
  };
  const openPop = (k: 'emoji' | 'gif') => (e: React.MouseEvent) => { const b = e.currentTarget.getBoundingClientRect(); at.current = { x: b.right, y: b.top - 10 }; setPop(pop === k ? null : k); };
  const place = useMemo(() => (c.serverId ? `Message #${name}` : `Message ${name}`), [c.serverId, name]);
  if (!write || blocked || (timeout && Date.parse(timeout) > Date.now())) return <div className="px-5 pb-5"><div className="rounded-xl border border-line bg-raised px-4 py-3 text-dim">{blocked ? 'You blocked this person. Unblock them to send a message.' : timeout ? `You’re timed out in this server until ${new Date(timeout).toLocaleString()}.` : 'You can read this channel but not post in it.'}</div></div>;
  return <div className="relative px-5 pb-1.5" onDragOver={(e) => { e.preventDefault(); setDrop(true); }} onDragLeave={() => setDrop(false)} onDrop={(e) => { e.preventDefault(); setDrop(false); add([...e.dataTransfer.files]); }}>
    {hints.length > 0 && <div role="listbox" aria-label="Suggestions" className="a-rise absolute right-5 bottom-full left-5 z-20 mb-2 rounded-xl border border-line bg-raised p-1.5 shadow-2xl">{hints.map((h, i) => <button key={h.key} role="option" aria-selected={i === sel} onPointerEnter={() => setSel(i)} onClick={() => use(h)} className={cx('flex h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left', i === sel && 'bg-active')}>{h.pic && <span className="grid size-6 place-items-center">{h.pic}</span>}<span className="font-medium">{h.label}</span><span className="ml-auto text-[.8125rem] text-faint">{h.sub}</span></button>)}</div>}
    <div className={cx('rounded-xl border bg-raised transition', drop ? 'border-accent bg-accent-soft' : over ? 'border-bad' : 'border-line focus-within:border-faint/60')}>
      {reply && <div className="flex items-center gap-2 border-b border-line px-4 py-2 text-[.8125rem] text-dim"><span className="min-w-0 flex-1 truncate">Replying to <b className="text-text">{nameOf(useStore.getState(), reply.author.id, c.serverId)}</b></span><Icon label="Cancel reply" size={24} onClick={() => set({ reply: null })}><X size={14} /></Icon></div>}
      {files.length > 0 && <div className="flex gap-2.5 overflow-x-auto border-b border-line p-3">{files.map((f) => <div key={f.key} className="relative w-36 shrink-0 overflow-hidden rounded-lg border border-line bg-bg"><div className="grid h-24 place-items-center overflow-hidden">{f.url ? <img src={f.url} alt="" className={cx('h-full w-full object-cover', f.spoiler && 'blur-lg')} /> : <FileText className="text-faint" />}</div><div className="px-2.5 py-1.5"><div className="truncate text-xs font-medium">{f.file.name}</div><div className={cx('truncate text-[.6875rem]', f.error ? 'text-bad' : 'text-faint')}>{f.error ?? (f.done ? bytes(f.file.size) : `${Math.round(f.progress * 100)}%`)}</div></div>{!f.done && !f.error && <div className="absolute bottom-0 h-0.5 bg-accent transition-[width]" style={{ width: `${f.progress * 100}%` }} />}<div className="absolute top-1 right-1 flex gap-1"><button aria-label={f.spoiler ? 'Remove spoiler' : 'Mark as spoiler'} title={f.spoiler ? 'Remove spoiler' : 'Mark as spoiler'} onClick={() => patch(f.key, { spoiler: !f.spoiler })} className="grid size-6 place-items-center rounded-md bg-black/75 text-white">{f.spoiler ? <Eye size={13} /> : <EyeOff size={13} />}</button><button aria-label="Remove file" title="Remove" onClick={() => drop1(f)} className="grid size-6 place-items-center rounded-md bg-black/75 text-white"><X size={13} /></button></div></div>)}</div>}
      <div className="flex items-end gap-1 p-1.5">
        <Icon label="Add something" size={38} onClick={(e) => menu(e, [attach && { label: 'Attach files', icon: <Paperclip size={15} />, run: () => pickRef.current?.click() }, { label: 'Invite to play', icon: <Gamepad2 size={15} />, run: () => open({ t: 'gameInvite' }) }, useStore.getState().later && { label: 'Schedule message', icon: <Clock size={15} />, run: schedule }])}><Plus size={20} /></Icon><input ref={pickRef} type="file" multiple hidden aria-label="Attach files" onChange={(e) => { add([...(e.target.files ?? [])]); e.target.value = ''; }} />
        <textarea id="composer" ref={ref} rows={1} value={text} placeholder={wait ? `Slow mode: wait ${wait}s` : place} aria-label={place} spellCheck className="selectable min-h-9.5 flex-1 resize-none bg-transparent px-1.5 py-2" style={{ fontSize: 'var(--chat)' }}
          onPaste={(e) => { const f = [...e.clipboardData.files]; if (f.length) { e.preventDefault(); add(f); } }} onBlur={() => setTimeout(() => setHints([]), 150)} onSelect={(e) => void suggest(text, e.currentTarget.selectionStart)}
          onChange={(e) => { setText(e.target.value); void suggest(e.target.value, e.target.selectionStart); if (e.target.value && Date.now() - typed.current > 4000) { typed.current = Date.now(); socket()?.emit('typing', { channelId: c.id }); } }}
          onKeyDown={(e) => {
            if (hints.length) { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); return setSel((sel + (e.key === 'ArrowDown' ? 1 : -1) + hints.length) % hints.length); } const typedOut = e.key === 'Enter' && text.slice(0, e.currentTarget.selectionStart).toLowerCase().endsWith(hints[sel]!.insert.trim().toLowerCase()); if (e.key === 'Tab' || (e.key === 'Enter' && !typedOut)) { e.preventDefault(); return use(hints[sel]!); } if (e.key === 'Escape') { e.stopPropagation(); return setHints([]); } }
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && (enter ? !e.shiftKey : e.ctrlKey)) { e.preventDefault(); typed.current = 0; go(); }
            if (e.key === 'ArrowUp' && !text) { const m = historyOf(c.id).items.findLast((x) => x.author.id === me.id && x.type === 'default'); if (m) { e.preventDefault(); set({ editing: m.id }); } } if (e.key === 'Escape' && reply) { e.stopPropagation(); set({ reply: null }); }
            if (e.ctrlKey && !e.shiftKey && 'biu'.includes(e.key.toLowerCase())) { const el = e.currentTarget, a = el.selectionStart, b = el.selectionEnd, w = { b: '**', i: '*', u: '__' }[e.key.toLowerCase() as 'b']; if (a !== b) { e.preventDefault(); setText(text.slice(0, a) + w + text.slice(a, b) + w + text.slice(b)); } }
          }} />
        {text.length > 3600 && <span className={cx('self-center px-2 text-xs tabular-nums', over ? 'font-bold text-bad' : 'text-faint')}>{4000 - text.length}</span>}
        <Icon label="GIFs" size={38} on={pop === 'gif'} onClick={openPop('gif')}><Film size={19} /></Icon><Icon label="Emoji" size={38} on={pop === 'emoji'} onClick={openPop('emoji')}><Smile size={20} /></Icon>
        <Icon label="Send" size={38} disabled={(!text.trim() && !files.length) || over || !!wait} onClick={() => go()} onContextMenu={useStore.getState().later ? later : undefined} className="enabled:text-accent-text"><SendHorizontal size={19} /></Icon>
      </div>
    </div>
    {pop && <Float at={at.current} onClose={() => setPop(null)}>{pop === 'emoji' ? <EmojiPicker serverId={c.serverId} onPick={(t) => { const cu = t.match(/^<:(\w+):/); insert(cu ? `:${cu[1]}: ` : t); if (!cu) remember(t); }} /> : <GifPicker onPick={(u) => { setPop(null); void send(c.id, u, { replyTo: reply }); set({ reply: null }); }} />}</Float>}
  </div>;
}
