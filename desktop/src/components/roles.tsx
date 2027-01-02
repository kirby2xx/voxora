import { Check, Eye, Plus, X } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { has, P, type Role, type Server } from '@voxora/shared';
import { api, file } from '../lib/api';
import { readable } from '../state/prefs';
import { attempt, close, get, go, orderChannels, permsFor, serverPerms, set, toast, useStore } from '../state/store';
import { topOf } from './people';
import { Action, Button, cx, menu, Modal, Note } from './ui';

const panel = () => getComputedStyle(document.documentElement).getPropertyValue('--panel').trim() || '#0c0c0e';
/** Name colours are nudged until they can be read on the current theme. */
export const roleInk = (r: Pick<Role, 'color' | 'color2'> | null | undefined, on = panel()): React.CSSProperties | undefined => !r?.color ? undefined : r.color2 ? { backgroundImage: `linear-gradient(90deg, ${readable(r.color, on)}, ${readable(r.color2, on)})`, backgroundClip: 'text', WebkitBackgroundClip: 'text', color: 'transparent' } : { color: readable(r.color, on) };
export const roleFill = (r: Pick<Role, 'color' | 'color2'>) => (r.color2 && r.color ? `linear-gradient(135deg, ${r.color}, ${r.color2})` : r.color ?? 'var(--faint)');
export const RoleIcon = ({ r, size = 16 }: { r: Pick<Role, 'iconUrl' | 'emoji' | 'name'>; size?: number }) => r.iconUrl ? <img src={file(r.iconUrl)} alt="" title={r.name} draggable={false} className="inline-block shrink-0 object-contain" style={{ width: size, height: size }} /> : r.emoji ? <span aria-hidden title={r.name} className="inline-block shrink-0 leading-none" style={{ fontSize: size * 0.9 }}>{r.emoji}</span> : null;
export const RoleDot = ({ r, size = 12 }: { r: Role; size?: number }) => (r.iconUrl || r.emoji ? <RoleIcon r={r} size={size + 4} /> : <span className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: roleFill(r) }} />);
export const byRank = (l: Role[]) => [...l].sort((a, b) => b.position - a.position);
/** False on a server too old for icons, gradients, joining roles and self-picked roles. */
export const modern = (sv: Server) => sv.roles.some((r) => r.autoAssign !== undefined);

/** The role list on a profile. People who manage roles can add and remove them right there. */
export function RoleChips({ sv, userId, held }: { sv: Server; userId: string; held: string[] }) {
  const me = useStore((s) => s.me.id), mine = serverPerms(sv, me), top = topOf(sv, me, sv.me.roleIds), may = has(mine, P.MANAGE_ROLES) && get().viewAs?.serverId !== sv.id, list = byRank(sv.roles.filter((r) => !r.isDefault && held.includes(r.id))), left = byRank(sv.roles.filter((r) => !r.isDefault && !held.includes(r.id) && r.position < top));
  const put = (roleIds: string[]) => attempt(() => api.patch(`/servers/${sv.id}/members/${userId}`, { roleIds }));
  const add = (e: MouseEvent) => menu(e, left.map((r) => ({ label: r.name, icon: <RoleDot r={r} />, run: () => put([...held, r.id]) })));
  if (!list.length && !(may && left.length)) return null;
  return <div className="mt-3 flex flex-wrap gap-1.5" role="list" aria-label="Roles">{list.map((r) => <span key={r.id} role="listitem" className="group/chip flex h-6 max-w-full items-center gap-1.5 rounded-md bg-raised px-2 text-xs font-medium"><RoleDot r={r} size={10} /><span className="truncate">{r.name}</span>{may && r.position < top && <button aria-label={`Remove ${r.name}`} onClick={() => put(held.filter((x) => x !== r.id))} className="-mr-1 grid size-4 place-items-center rounded text-faint hover:bg-active hover:text-text"><X size={11} /></button>}</span>)}
    {may && left.length > 0 && <button aria-label="Add a role" title="Add a role" onClick={add} className="grid size-6 place-items-center rounded-md bg-raised text-dim hover:bg-active hover:text-text"><Plus size={13} /></button>}</div>;
}

/** Choosing from the roles this server offers its members. */
export function PickRoles({ serverId }: { serverId: string }) {
  const sv = useStore((s) => s.servers[serverId]), offer = byRank(sv?.roles.filter((r) => r.selfAssign) ?? []), had = offer.filter((r) => sv!.me.roleIds.includes(r.id)).map((r) => r.id), [on, setOn] = useState(had); if (!sv) return null;
  const now = on.filter((x) => offer.some((r) => r.id === x)), same = now.length === had.length && now.every((x) => had.includes(x));
  return <Modal title="Pick your roles" sub={`${sv.name} lets you choose these. Some may open extra channels.`} foot={<><Button kind="ghost" onClick={close}>Cancel</Button><Action disabled={same} run={async () => { await api.put(`/servers/${serverId}/members/me/roles`, { roleIds: now }); close(); toast('Your roles are updated.', 'ok'); }}>Save</Action></>}>
    {offer.length ? <div className="grid grid-cols-2 gap-2.5">{offer.map((r) => { const y = now.includes(r.id); return <button key={r.id} role="checkbox" aria-checked={y} aria-label={r.name} onClick={() => setOn(y ? now.filter((x) => x !== r.id) : [...now, r.id])} className={cx('flex h-14 items-center gap-3 rounded-xl border px-3.5 text-left font-semibold transition', y ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}><RoleDot r={r} size={14} /><span className="min-w-0 flex-1 truncate">{r.name}</span>{y && <Check size={17} className="text-accent-text" />}</button>; })}</div> : <Note>There are no roles to pick at the moment.</Note>}</Modal>;
}

/** Shows your own app as someone with these roles would see it. Nothing changes on the server. */
export function viewAs(serverId: string, roleIds: string[]) {
  set({ viewAs: { serverId, roleIds }, modals: [], popover: null }); const s = get(), ok = orderChannels(s.servers[serverId]!.channels).filter((c) => c.type !== 'category' && has(permsFor(s, c.id), P.VIEW_CHANNEL));
  const here = s.serverId === serverId && ok.some((c) => c.id === s.channelId); if (!here) go(serverId, (ok.find((c) => c.type === 'text') ?? ok[0])?.id ?? null);
}
export function ViewingAs() {
  const v = useStore((s) => s.viewAs), cur = useStore((s) => s.serverId), sv = useStore((s) => (s.viewAs ? s.servers[s.viewAs.serverId] : undefined)), lost = !!v && (!sv || cur !== v.serverId);
  useEffect(() => { if (lost) set({ viewAs: null }); }, [lost]); if (!v || !sv || lost) return null; const held = byRank(sv.roles.filter((r) => !r.isDefault && v.roleIds.includes(r.id)));
  const pick = (e: MouseEvent) => menu(e, byRank(sv.roles.filter((r) => !r.isDefault)).map((r) => ({ label: r.name, icon: <RoleDot r={r} />, checked: v.roleIds.includes(r.id), run: () => viewAs(sv.id, v.roleIds.includes(r.id) ? v.roleIds.filter((x) => x !== r.id) : [...v.roleIds, r.id]) })));
  return <div role="status" className="mx-[var(--gap)] mb-[var(--gap)] flex h-11 shrink-0 items-center gap-3 rounded-xl bg-accent px-4 text-on-accent"><Eye size={17} className="shrink-0" /><span className="min-w-0 flex-1 truncate font-semibold">Viewing {sv.name} as {held.length ? held.map((r) => r.name).join(', ') : 'someone with no roles'}. Anything you send is still from you.</span><button onClick={pick} className="h-7 rounded-md bg-black/20 px-3 text-[.8125rem] font-semibold hover:bg-black/35">Change roles</button><button onClick={() => set({ viewAs: null })} className="h-7 rounded-md bg-black/20 px-3 text-[.8125rem] font-semibold hover:bg-black/35">Stop viewing</button></div>;
}
