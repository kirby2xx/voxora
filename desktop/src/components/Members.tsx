import { Crown } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { has, channelPermissions, basePermissions, P, type Channel, type Member, type PublicUser, type Role } from '@voxora/shared';
import { api } from '../lib/api';
import { addUsers, fail, set, topRole, useStore } from '../state/store';
import { Name } from './Message';
import { memberSort, userMenu } from './people';
import { RoleIcon } from './roles';
import { Avatar } from './ui';

const loaded = new Map<string, unknown>();
/** Fetched once per server and connection. Later changes arrive live. */
export function useMembers(serverId: string | null) {
  const online = useStore((s) => s.connected), m = useStore((s) => (serverId ? s.members[serverId] : undefined));
  useEffect(() => { if (!serverId || !online || loaded.get(serverId) === online + String(useStore.getState().me.id)) return; loaded.set(serverId, online + String(useStore.getState().me.id)); const all: Member[] = []; const page = async (after = '') => { const l = await api.get<Member[]>(`/servers/${serverId}/members?after=${after}`); all.push(...l); if (l.length === 500 && all.length < 5000) await page(l.at(-1)!.userId); }; page().then(() => { addUsers(all.map((x) => x.user)); set((s) => ({ members: { ...s.members, [serverId]: Object.fromEntries(all.map((x) => [x.userId, x])) } })); }, (e) => { loaded.delete(serverId); fail(e); }); }, [serverId, online]);
  useEffect(() => { if (!online) loaded.clear(); }, [online]); return m;
}
function Person({ u, serverId, owner }: { u: PublicUser; serverId: string | null; owner?: boolean }) {
  const p = useStore((s) => s.presence[u.id]), off = !p || p.status === 'offline', status = useStore((s) => s.users[u.id]?.customStatus);
  return <button onClick={(e) => { const b = e.currentTarget.getBoundingClientRect(); set({ popover: { userId: u.id, serverId, x: b.left - 330, y: b.top } }); }} onContextMenu={(e) => userMenu(e, u, serverId)} className="flex h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left transition hover:bg-hover" style={{ opacity: off ? 0.5 : 1, contentVisibility: 'auto', containIntrinsicSize: 'auto 44px' }}><Avatar id={u.id} serverId={serverId} size={32} status={!off} /><span className="min-w-0 flex-1"><span className="flex items-center gap-1.5"><Name id={u.id} serverId={serverId} className="font-medium" />{owner && <Crown size={12} className="shrink-0 text-warn" aria-label="Owner" />}</span>{(p?.activity || status) && <span className="block truncate text-xs text-faint">{p?.activity ? `Playing ${p.activity.name}` : status}</span>}</span></button>;
}
export function Members({ c }: { c: Channel }) {
  const members = useMembers(c.serverId), sv = useStore((s) => (c.serverId ? s.servers[c.serverId] : undefined)), pres = useStore((s) => s.presence);
  const groups = useMemo((): { id?: string; name: string; role?: Role; l: PublicUser[] }[] => {
    if (!sv) { const l = c.recipients ?? [], on = l.filter((u) => pres[u.id]); return [{ name: 'Online', l: on }, { name: 'Offline', l: l.filter((u) => !on.includes(u)) }]; }
    const dr = sv.roles.find((r) => r.isDefault)!.id, l = Object.values(members ?? {}).filter((m) => has(channelPermissions({ base: basePermissions({ isOwner: sv.ownerId === m.userId, roles: sv.roles, memberRoleIds: m.roleIds }), userId: m.userId, memberRoleIds: m.roleIds, defaultRoleId: dr, overwrites: c.overwrites }), P.VIEW_CHANNEL)).sort(memberSort), on = l.filter((m) => pres[m.userId] && pres[m.userId]!.status !== 'offline'), by = new Map<string, Member[]>();
    for (const m of on) { const r = topRole(sv, m.roleIds, (x) => x.hoist)?.id ?? ''; by.set(r, [...(by.get(r) ?? []), m]); }
    return [...sv.roles.filter((r) => by.has(r.id)).sort((a, b) => b.position - a.position).map((r) => ({ id: r.id, name: r.name, role: r, l: by.get(r.id)!.map((m) => m.user) })), { name: 'Online', l: (by.get('') ?? []).map((m) => m.user) }, { name: 'Offline', l: l.filter((m) => !on.includes(m)).map((m) => m.user) }];
  }, [members, sv, pres, c]);
  return <div className="h-full overflow-y-auto px-2 py-3">{groups.filter((g) => g.l.length).map((g) => <section key={g.id ?? g.name} className="mb-3"><h3 className="flex items-center gap-1.5 px-2 py-1.5 text-xs font-semibold text-faint">{g.role && <RoleIcon r={g.role} size={13} />}<span className="truncate">{g.name}, {g.l.length}</span></h3>{g.l.map((u) => <Person key={u.id} u={u} serverId={c.serverId} owner={sv?.ownerId === u.id} />)}</section>)}</div>;
}
