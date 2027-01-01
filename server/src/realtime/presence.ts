import type { Activity, Presence, StatusChoice, VisibleStatus } from '@voxora/shared';
import { db } from '../db.js';
import { kv } from '../lib/kv.js';
import { privacyOf } from '../services/serialize.js';
import { io, room, toUser } from './hub.js';

interface Conn { afk: boolean; activity: Activity | null }
interface Entry { conns: Record<string, Conn>; status: StatusChoice; showActivity: boolean }
const queue = new Map<string, Promise<unknown>>();
/** Changes for one person run in order, so two connections opening together can't overwrite each other. */
function serial<T>(id: string, fn: () => Promise<T>) {
  const p = (queue.get(id) ?? Promise.resolve()).then(fn, fn);
  queue.set(id, p); void p.finally(() => { if (queue.get(id) === p) queue.delete(id); }).catch(() => {});
  return p;
}
const read = (raw: string | null): Entry | null => (raw ? JSON.parse(raw) : null);
function view(userId: string, e: Entry | null): Presence {
  const conns = Object.values(e?.conns ?? {});
  if (!e || !conns.length || e.status === 'invisible') return { userId, status: 'offline', activity: null };
  const status: VisibleStatus = e.status === 'online' && conns.every((c) => c.afk) ? 'idle' : e.status;
  return { userId, status, activity: e.showActivity ? conns.find((c) => c.activity)?.activity ?? null : null };
}
export const presencesOf = async (ids: string[]) => (await kv.hmget('pres', ids)).map((r, i) => view(ids[i]!, read(r)));

async function announce(userId: string, p: Presence) {
  const [friends, servers] = await Promise.all([
    db.friendship.findMany({ where: { accepted: true, OR: [{ requesterId: userId }, { addresseeId: userId }] } }),
    db.member.findMany({ where: { userId }, select: { serverId: true } }),
  ]);
  const rooms = [room.user(userId), ...servers.map((s) => room.server(s.serverId)), ...friends.map((f) => room.user(f.requesterId === userId ? f.addresseeId : f.requesterId))];
  io.to(rooms).emit('presence', p);
}
function change(userId: string, fn: (e: Entry) => void | Promise<void>) {
  return serial(userId, async () => {
    const old = read(await kv.hget('pres', userId));
    let e = old;
    if (!e) {
      const u = await db.user.findUnique({ where: { id: userId }, select: { status: true, privacy: true } });
      if (!u) return;
      e = { conns: {}, status: u.status as StatusChoice, showActivity: privacyOf(u).showActivity };
    }
    const before = JSON.stringify(view(userId, old));
    await fn(e);
    if (Object.keys(e.conns).length) await kv.hset('pres', userId, JSON.stringify(e)); else await kv.hdel('pres', userId);
    const after = view(userId, e);
    if (JSON.stringify(after) !== before) await announce(userId, after);
  });
}
export const connect = (userId: string, sid: string) => change(userId, (e) => { e.conns[sid] = { afk: false, activity: null }; });
export const disconnect = (userId: string, sid: string) => change(userId, (e) => { delete e.conns[sid]; });
export const setConn = (userId: string, sid: string, p: Partial<Conn>) => change(userId, (e) => { if (e.conns[sid]) Object.assign(e.conns[sid], p); });
export const setStatus = (userId: string, status: StatusChoice) => change(userId, async (e) => { e.status = status; await db.user.update({ where: { id: userId }, data: { status } }); });
export const setShowActivity = (userId: string, v: boolean) => change(userId, (e) => { e.showActivity = v; });
/** Share presence straight away with a new friend or server. */
export const introduce = async (a: string, b: string) => {
  const [pa, pb] = await presencesOf([a, b]);
  if (pa && pb) { toUser(a).emit('presence', pb); toUser(b).emit('presence', pa); }
};
/** Drop connections left behind by a crash. */
export async function reconcile() {
  for (const [userId, raw] of Object.entries(await kv.hall('pres'))) {
    const live = new Set((await io.in(room.user(userId)).fetchSockets()).map((s) => s.id));
    const gone = Object.keys(read(raw)!.conns).filter((s) => !live.has(s));
    if (gone.length) await change(userId, (e) => { for (const s of gone) delete e.conns[s]; });
  }
}
