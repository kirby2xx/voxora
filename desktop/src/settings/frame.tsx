import { X } from 'lucide-react';
import { useEffect, type ReactNode } from 'react';
import { close, get } from '../state/store';
import { cx, Icon } from '../components/ui';

export interface Section { id: string; label: string; icon: ReactNode; group?: string; view: () => ReactNode }
/** The full-window layout shared by app settings and server settings. */
export function Frame({ title, sections, tab, setTab, foot }: { title: string; sections: Section[]; tab: string; setTab: (t: string) => void; foot?: ReactNode }) {
  const cur = sections.find((s) => s.id === tab) ?? sections[0]!; let group = '';
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && ['settings', 'server'].includes(get().modals.at(-1)?.t ?? '') && !(e.target as HTMLElement).closest('[role=menu]')) close(); }; addEventListener('keydown', k); return () => removeEventListener('keydown', k); }, []);
  return <div role="dialog" aria-label={title} className="a-fade fixed inset-0 top-9 z-40 flex bg-bg p-[var(--gap)] pt-0"><nav aria-label={title} className="panel flex w-64 shrink-0 flex-col overflow-y-auto p-3"><h2 className="shrink-0 truncate px-3 pt-2 pb-3 text-lg font-bold">{title}</h2>{sections.map((s) => { const g = s.group && s.group !== group ? (group = s.group) : null; return <div key={s.id} className="shrink-0">{g && <h3 className="px-3 pt-4 pb-1.5 text-xs font-semibold text-faint">{g}</h3>}<button aria-current={s === cur ? 'page' : undefined} onClick={() => setTab(s.id)} className={cx('flex h-9 w-full items-center gap-3 rounded-lg px-3 text-left font-medium transition', s === cur ? 'bg-active text-text' : 'text-dim hover:bg-hover hover:text-text')}>{s.icon}{s.label}</button></div>; })}{foot && <div className="mt-auto shrink-0 pt-4">{foot}</div>}</nav>
    <main key={cur.id} className="panel a-rise relative ml-[var(--gap)] min-w-0 flex-1 overflow-y-auto"><div className="mx-auto max-w-3xl px-8 pt-8 pb-16"><h1 className="mb-5 pr-12 text-2xl font-bold">{cur.label}</h1>{cur.view()}</div></main><div className="absolute top-5 right-6"><Icon label="Close (Esc)" size={38} side="bottom" onClick={close}><X size={20} /></Icon></div></div>;
}
export const Group = ({ title, hint, children }: { title: string; hint?: ReactNode; children: ReactNode }) => <section className="mb-9"><h2 className="text-base font-bold">{title}</h2>{hint && <p className="mt-0.5 text-dim">{hint}</p>}<div className="mt-1">{children}</div></section>;
