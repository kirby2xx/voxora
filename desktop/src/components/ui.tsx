import { X } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { VisibleStatus } from '@voxora/shared';
import { file } from '../lib/api';
import { avatarOf, close, fail, nameOf, useStore } from '../state/store';

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');
export const Logo = ({ size = 28, live }: { size?: number; live?: boolean }) => (
  <svg viewBox="0 0 100 100" width={size} height={size} className={live ? 'logo-live' : undefined} aria-hidden>
    <defs><linearGradient id="vx" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse"><stop offset=".1" stopColor="var(--accent-text)" /><stop offset=".9" stopColor="var(--accent)" /></linearGradient></defs>
    <g fill="url(#vx)"><rect x="9" y="14" width="11" height="40" rx="5.5" /><rect x="26.75" y="30" width="11" height="44" rx="5.5" /><rect x="44.5" y="50" width="11" height="38" rx="5.5" /><rect x="62.25" y="30" width="11" height="44" rx="5.5" /><rect x="80" y="14" width="11" height="40" rx="5.5" /></g>
  </svg>
);

type Kind = 'main' | 'soft' | 'ghost' | 'danger' | 'ok';
const KINDS: Record<Kind, string> = { main: 'bg-accent text-on-accent hover:brightness-110', soft: 'bg-active text-text hover:bg-line', ghost: 'text-dim hover:text-text hover:bg-hover', danger: 'bg-[#c9353b] text-white hover:brightness-110', ok: 'bg-[#1f8f5f] text-white hover:brightness-110' };
export function Button({ kind = 'main', busy, small, className, children, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: Kind; busy?: boolean; small?: boolean }) {
  return <button {...p} disabled={p.disabled || busy} className={cx('inline-flex shrink-0 items-center justify-center gap-2 rounded-lg font-semibold whitespace-nowrap transition active:scale-[.98] disabled:opacity-50 disabled:active:scale-100', small ? 'h-8 px-3 text-[.8125rem]' : 'h-10 px-4', KINDS[kind], className)}>{busy ? <Spinner size={16} /> : children}</button>;
}
/** A button that runs something, shows progress, and reports any error. */
export function Action({ run, ...p }: Omit<Parameters<typeof Button>[0], 'onClick'> & { run: () => Promise<unknown> | unknown }) { const [b, s] = useState(false); return <Button {...p} busy={b} onClick={async () => { s(true); try { await run(); } catch (e) { fail(e); } finally { s(false); } }} />; }
export const Spinner = ({ size = 20 }: { size?: number }) => <span className="inline-block animate-spin rounded-full border-2 border-current border-t-transparent" style={{ width: size, height: size }} role="status" aria-label="Loading" />;
export function Icon({ label, on, danger, size = 32, children, className, side, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; on?: boolean; danger?: boolean; size?: number; side?: 'top' | 'right' | 'bottom' }) {
  return <Tip text={label} side={side}><button {...p} aria-label={label} aria-pressed={on} style={{ width: size, height: size }} className={cx('grid shrink-0 place-items-center rounded-lg transition active:scale-95 disabled:opacity-40', danger ? 'text-bad hover:bg-bad/15' : on ? 'bg-active text-text' : 'text-dim hover:bg-hover hover:text-text', className)}>{children}</button></Tip>;
}
export function Tip({ text, side = 'top', children }: { text: ReactNode; side?: 'top' | 'right' | 'bottom'; children: ReactNode }) {
  const ref = useRef<HTMLSpanElement>(null), [at, setAt] = useState<{ x: number; y: number } | null>(null), t = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = () => { t.current = setTimeout(() => { const b = (ref.current?.firstElementChild ?? ref.current)?.getBoundingClientRect(); if (b) setAt(side === 'right' ? { x: b.right + 10, y: b.top + b.height / 2 } : side === 'bottom' ? { x: b.left + b.width / 2, y: b.bottom + 8 } : { x: b.left + b.width / 2, y: b.top - 8 }); }, 350); }, hide = () => { clearTimeout(t.current); setAt(null); };
  useEffect(() => hide, []);
  return <span ref={ref} className="contents" onPointerEnter={show} onPointerLeave={hide} onPointerDown={hide} onFocus={(e) => (e.target as HTMLElement).matches(':focus-visible') && show()} onBlur={hide}>{children}{at && createPortal(<div role="tooltip" className="a-fade pointer-events-none fixed z-[200] max-w-64 rounded-lg border border-line bg-raised px-2.5 py-1.5 text-[.8125rem] font-medium shadow-xl" style={{ left: Math.min(innerWidth - 8, Math.max(8, at.x)), top: at.y, transform: side === 'right' ? 'translateY(-50%)' : `translate(${at.x < 90 ? '-15%' : at.x > innerWidth - 90 ? '-85%' : '-50%'}, ${side === 'top' ? '-100%' : '0'})` }}>{text}</div>, document.body)}</span>;
}

export const field = 'w-full rounded-lg border border-line bg-bg px-3 text-text placeholder:text-faint transition focus:border-accent';
export function Input({ label, hint, error, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: ReactNode; error?: string }) {
  const id = useId(); return <div className={className}>{label && <label htmlFor={id} className="mb-1.5 block text-[.8125rem] font-semibold text-dim">{label}</label>}<input id={id} {...p} aria-invalid={!!error} className={cx(field, 'selectable h-10', error && 'border-bad')} />{(error || hint) && <p className={cx('mt-1.5 text-[.8125rem]', error ? 'text-bad' : 'text-faint')}>{error || hint}</p>}</div>;
}
export function Area({ label, max, value, onChange, rows = 4, placeholder }: { label?: string; max: number; value: string; onChange: (v: string) => void; rows?: number; placeholder?: string }) {
  const id = useId(); return <div>{label && <label htmlFor={id} className="mb-1.5 flex justify-between text-[.8125rem] font-semibold text-dim">{label}<span className="font-normal text-faint tabular-nums">{value.length}/{max}</span></label>}<textarea id={id} rows={rows} maxLength={max} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className={cx(field, 'selectable resize-none py-2.5')} /></div>;
}
export function Select<T extends string>({ label, value, options, onChange, className, disabled }: { label?: string; value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; className?: string; disabled?: boolean }) {
  const id = useId(); return <div className={className}>{label && <label htmlFor={id} className="mb-1.5 block text-[.8125rem] font-semibold text-dim">{label}</label>}<select id={id} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value as T)} className={cx(field, 'h-10 cursor-pointer pr-8 disabled:opacity-50')}>{options.map((o) => <option key={o.value} value={o.value} className="bg-raised">{o.label}</option>)}</select></div>;
}
export function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) { return <button role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} className={cx('relative h-6 w-10.5 shrink-0 rounded-full transition disabled:opacity-40', on ? 'bg-accent' : 'bg-line ring-1 ring-line ring-inset')}><span className={cx('absolute top-1 left-1 size-4 rounded-full bg-white shadow transition', on && 'translate-x-4.5')} /></button>; }
/** One setting per row: what it is on the left, the control on the right. */
export function Row({ title, hint, children, stack }: { title: ReactNode; hint?: ReactNode; children?: ReactNode; stack?: boolean }) { return <div className={cx('border-b border-line py-4 last:border-0', stack ? 'space-y-3' : 'flex items-center justify-between gap-6')}><div className="min-w-0"><div className="font-semibold">{title}</div>{hint && <div className="mt-0.5 max-w-prose text-[.8125rem] text-faint">{hint}</div>}</div>{children}</div>; }
export const Toggle = ({ title, hint, on, onChange, disabled }: { title: string; hint?: ReactNode; on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) => <Row title={title} hint={hint}><Switch label={title} on={on} onChange={onChange} disabled={disabled} /></Row>;
export function Slider({ label, value, min, max, step = 1, onChange, show }: { label: string; value: number; min: number; max: number; step?: number; onChange: (v: number) => void; show?: (v: number) => string }) {
  return <label className="block"><span className="flex justify-between text-[.8125rem] font-semibold text-dim">{label}<span className="tabular-nums">{show ? show(value) : value}</span></span><input type="range" aria-label={label} min={min} max={max} step={step} value={value} style={{ '--v': `${((value - min) / (max - min)) * 100}%` } as CSSProperties} onChange={(e) => onChange(Number(e.target.value))} /></label>;
}
export function Tabs<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) { return <div role="radiogroup" className="inline-flex rounded-lg bg-bg p-1 ring-1 ring-line ring-inset">{options.map((o) => <button key={o.value} role="radio" aria-checked={value === o.value} onClick={() => onChange(o.value)} className={cx('h-8 rounded-md px-3 text-[.8125rem] font-semibold transition', value === o.value ? 'bg-active text-text' : 'text-dim hover:text-text')}>{o.label}</button>)}</div>; }
export const Note = ({ children, kind = 'info' }: { children: ReactNode; kind?: 'info' | 'warn' | 'bad' }) => <div className={cx('rounded-lg border px-3.5 py-2.5 text-[.8125rem]', kind === 'info' ? 'border-line bg-hover text-dim' : kind === 'warn' ? 'border-warn/30 bg-warn/10 text-warn' : 'border-bad/30 bg-bad/10 text-bad')}>{children}</div>;
export const Empty = ({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) => <div className="grid h-full place-items-center p-8 text-center"><div className="a-rise max-w-sm">{icon && <div className="mb-3 flex justify-center text-faint">{icon}</div>}<h3 className="text-base font-bold">{title}</h3>{children && <div className="mt-1.5 text-dim">{children}</div>}</div></div>;

export function Modal({ title, sub, children, foot, wide, onClose = close }: { title: string; sub?: ReactNode; children?: ReactNode; foot?: ReactNode; wide?: boolean | string; onClose?: () => void }) {
  const ref = useRef<HTMLDivElement>(null), id = useId();
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null, el = ref.current!; (el.querySelector<HTMLElement>('[autofocus], input:not([type=hidden]), textarea') ?? el).focus();
    const key = (e: KeyboardEvent) => { if (!el.contains(document.activeElement) && document.activeElement !== document.body) return; if (e.key === 'Escape') { e.stopPropagation(); onClose(); } if (e.key === 'Tab') { const f = [...el.querySelectorAll<HTMLElement>('button:not(:disabled),input,select,textarea,a[href],[tabindex="0"]')].filter((x) => x.offsetParent); const a = f[0], z = f.at(-1); if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z?.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a?.focus(); } } };
    addEventListener('keydown', key, true); return () => { removeEventListener('keydown', key, true); before?.focus?.(); };
  }, [onClose]);
  return <div className="a-fade fixed inset-0 top-9 z-50 grid place-items-center bg-black/70 p-6" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
    <div ref={ref} role="dialog" aria-modal aria-labelledby={id} tabIndex={-1} className={cx('a-pop flex max-h-full w-full flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-2xl outline-none', typeof wide === 'string' ? wide : wide ? 'max-w-3xl' : 'max-w-md')}>
      <header className="flex items-start gap-4 px-6 pt-5 pb-4"><div className="min-w-0 flex-1"><h2 id={id} className="text-lg font-bold text-balance">{title}</h2>{sub && <div className="mt-1 text-dim">{sub}</div>}</div><Icon label="Close" onClick={onClose}><X size={18} /></Icon></header>
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>{foot && <footer className="flex justify-end gap-2.5 border-t border-line px-6 py-4">{foot}</footer>}
    </div></div>;
}
export interface Item { label: string; icon?: ReactNode; run?: () => unknown; danger?: boolean; line?: boolean; checked?: boolean; hint?: string; custom?: ReactNode; off?: boolean }
let openMenu: ((m: { x: number; y: number; items: Item[] } | null) => void) | null = null;
export const menu = (e: { clientX: number; clientY: number; preventDefault(): void; stopPropagation?(): void }, items: (Item | false | null | undefined)[]) => { e.preventDefault(); e.stopPropagation?.(); openMenu?.({ x: e.clientX, y: e.clientY, items: items.filter((i): i is Item => !!i) }); };
export function MenuHost() {
  const [m, setM] = useState<{ x: number; y: number; items: Item[] } | null>(null), ref = useRef<HTMLDivElement>(null); openMenu = setM;
  useLayoutEffect(() => { const el = ref.current; if (!m || !el) return; const b = { width: el.offsetWidth, height: el.offsetHeight }; el.style.left = `${Math.max(8, Math.min(m.x, innerWidth - b.width - 8))}px`; el.style.top = `${Math.max(8, Math.min(m.y, innerHeight - b.height - 8))}px`; el.querySelector<HTMLElement>('button')?.focus(); }, [m]);
  useEffect(() => { if (!m) return; const off = (e: Event) => { if (!ref.current?.contains(e.target as Node)) setM(null); }, key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setM(null); } if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const b = [...ref.current!.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement); b[(i + (e.key === 'ArrowDown' ? 1 : -1) + b.length) % b.length]?.focus(); } }; addEventListener('pointerdown', off, true); addEventListener('keydown', key, true); addEventListener('blur', () => setM(null), { once: true }); return () => { removeEventListener('pointerdown', off, true); removeEventListener('keydown', key, true); }; }, [m]);
  if (!m) return null;
  return createPortal(<div ref={ref} role="menu" className="a-pop fixed z-[150] max-h-[min(34rem,calc(100vh-1rem))] min-w-48 overflow-y-auto rounded-xl border border-line bg-raised p-1.5 shadow-2xl" style={{ left: m.x, top: m.y }}>{m.items.map((i, n) => i.custom ? <div key={n} className="px-2.5 py-2">{i.custom}</div> : <div key={n}>{i.line && <div className="my-1.5 h-px bg-line" />}<button role="menuitem" disabled={i.off} onClick={() => { setM(null); void i.run?.(); }} className={cx('flex w-full items-center gap-2.5 rounded-lg px-2.5 text-left font-medium disabled:opacity-40', i.hint ? 'h-12' : 'h-8.5', i.danger ? 'text-bad hover:bg-bad/15' : 'hover:bg-active')}><span className="grid w-4 place-items-center text-dim [button:hover_&]:text-current">{i.icon}</span><span className="flex-1">{i.label}{i.hint && <span className="block text-xs font-normal text-faint">{i.hint}</span>}</span>{i.checked && <span className="text-accent-text">✓</span>}</button></div>)}</div>, document.body);
}

const DOT: Record<VisibleStatus, string> = { online: '#3ddc97', idle: '#f5b84b', dnd: '#f2555a', offline: '#75747f' };
export const STATUS: Record<VisibleStatus, string> = { online: 'Online', idle: 'Idle', dnd: 'Do not disturb', offline: 'Offline' };
/** Each status has its own shape as well as colour, so it reads without colour vision. */
export const Dot = ({ status, size = 10 }: { status: VisibleStatus; size?: number }) => <svg viewBox="0 0 10 10" width={size} height={size} role="img" aria-label={STATUS[status]} className="block shrink-0">{status === 'online' ? <circle cx="5" cy="5" r="5" fill={DOT.online} /> : status === 'idle' ? <path d="M5 0a5 5 0 1 0 5 5.6A3.6 3.6 0 0 1 5 0Z" fill={DOT.idle} /> : status === 'dnd' ? <path fillRule="evenodd" d="M5 0a5 5 0 1 0 0 10A5 5 0 0 0 5 0ZM2.5 4h5v2h-5Z" fill={DOT.dnd} /> : <circle cx="5" cy="5" r="3.9" fill="none" stroke={DOT.offline} strokeWidth="2.2" />}</svg>;
const HUES = ['#6d4bd8', '#3b6fd6', '#16877d', '#b3541e', '#a83279', '#4c7a2b', '#8a5a14', '#9b3b3b', '#2b7c9c', '#8b46c9', '#5a67b8'];
export const hue = (id: string) => HUES[/^\d{19}$/.test(id) ? Number((BigInt(id) >> 22n) % 11n) : 0]!;
export function Face({ url, name, id, size = 40, round = 0.36, className }: { url: string | null | undefined; name: string; id: string; size?: number; round?: number; className?: string }) {
  const [bad, setBad] = useState(false); useEffect(() => setBad(false), [url]); const r = `calc(${size * round}px * var(--round))`;
  return url && !bad ? <img src={file(url)} alt="" draggable={false} loading="lazy" onError={() => setBad(true)} className={cx('shrink-0 object-cover', className)} style={{ width: size, height: size, borderRadius: r }} /> : <span aria-hidden className={cx('grid shrink-0 place-items-center font-bold text-white', className)} style={{ width: size, height: size, borderRadius: r, background: hue(id), fontSize: size * 0.4 }}>{[...name.trim()][0]?.toUpperCase() ?? '?'}</span>;
}
export function Avatar({ id, serverId, size = 40, status, speaking, ringBg = 'var(--panel)' }: { id: string; serverId?: string | null; size?: number; status?: boolean; speaking?: boolean; ringBg?: string }) {
  const url = useStore((s) => avatarOf(s, id, serverId)), name = useStore((s) => nameOf(s, id, serverId)), p = useStore((s) => s.presence[id]?.status ?? 'offline'), d = Math.max(9, size * 0.28);
  return <span className="relative shrink-0" style={{ width: size, height: size }}><span className="block transition-shadow duration-100" style={{ borderRadius: `calc(${size * 0.36}px * var(--round))`, boxShadow: speaking ? `0 0 0 2px ${ringBg}, 0 0 0 4px var(--color-ok)` : undefined }}><Face url={url} name={name} id={id} size={size} /></span>{status && <span className="absolute -right-0.5 -bottom-0.5 rounded-full p-[2.5px]" style={{ background: ringBg }}><Dot status={p} size={d} /></span>}</span>;
}
export function Drag({ onMove, label, inside }: { onMove: (dx: number) => void; label: string; inside?: boolean }) {
  return <div role="separator" aria-orientation="vertical" aria-label={label} tabIndex={0} onKeyDown={(e) => { if (e.key === 'ArrowLeft') onMove(-16); if (e.key === 'ArrowRight') onMove(16); }} style={{ width: 'max(8px, var(--gap))', margin: inside ? '0 -4px' : '0 calc((max(8px, var(--gap)) + var(--gap)) / -2)' }} className="group z-10 flex shrink-0 cursor-col-resize justify-center outline-none" onPointerDown={(e) => { e.preventDefault(); let x = e.clientX; const el = e.currentTarget; el.setPointerCapture(e.pointerId); const mv = (v: PointerEvent) => { onMove(v.clientX - x); x = v.clientX; }, up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); }; el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); }}><span className="h-full w-0.5 rounded-full bg-accent opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100 group-active:opacity-100" /></div>;
}
export function Pick({ label, accept, onFile, children, kind = 'soft' }: { label: string; accept: string; onFile: (f: File) => Promise<unknown> | unknown; children?: ReactNode; kind?: Kind }) {
  const ref = useRef<HTMLInputElement>(null), [b, s] = useState(false); return <><Button kind={kind} small busy={b} onClick={() => ref.current?.click()}>{children ?? label}</Button><input ref={ref} type="file" hidden aria-label={label} accept={accept} onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; s(true); try { await onFile(f); } catch (x) { fail(x); } finally { s(false); } }} /></>;
}
export const IMAGES = 'image/png,image/jpeg,image/gif,image/webp,image/avif';
