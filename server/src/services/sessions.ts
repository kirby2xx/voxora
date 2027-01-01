import type { RequestHandler } from 'express';
import { jwtVerify, SignJWT } from 'jose';
import { db } from '../db.js';
import { jwtKey, sha256 } from '../lib/crypto.js';
import { ApiError } from '../lib/errors.js';
import { newId, token } from '../lib/ids.js';
import { io, room } from '../realtime/hub.js';

const ACCESS_MIN = 15, REFRESH_DAYS = 60;
const unauth = () => new ApiError(401, 'Your session has ended. Sign in again.', 'unauthorized');
const live = new Map<string, number>(); // session id -> checked at; saves a query per request for a few seconds

const access = (userId: string, sid: string) => new SignJWT({ sid }).setProtectedHeader({ alg: 'HS256' }).setSubject(userId).setIssuedAt().setIssuer('voxora').setExpirationTime(`${ACCESS_MIN}m`).sign(jwtKey);
const expiry = () => new Date(Date.now() + REFRESH_DAYS * 86400_000);

export async function createSession(userId: string, device: string, ip: string) {
  const id = newId(), refresh = token(32);
  await db.session.create({ data: { id, userId, tokenHash: sha256(refresh), device: device.slice(0, 120), ip, expiresAt: expiry() } });
  return { accessToken: await access(userId, id), refreshToken: refresh, expiresIn: ACCESS_MIN * 60 };
}
export async function refreshSession(refresh: string, ip: string) {
  const h = sha256(refresh);
  const s = await db.session.findFirst({ where: { OR: [{ tokenHash: h }, { prevHash: h }] } });
  if (!s || s.expiresAt < new Date()) throw unauth();
  // An old token is fine for a minute, in case the reply with the new one got lost. Later than that it was copied.
  if (s.prevHash === h && Date.now() - s.rotatedAt.getTime() > 60_000) { await revoke([s.id]); throw unauth(); }
  const next = token(32);
  await db.session.update({ where: { id: s.id }, data: { tokenHash: sha256(next), prevHash: h, rotatedAt: new Date(), lastUsedAt: new Date(), ip, expiresAt: expiry() } });
  return { accessToken: await access(s.userId, s.id), refreshToken: next, expiresIn: ACCESS_MIN * 60 };
}
export async function revoke(ids: string[]) {
  await db.session.deleteMany({ where: { id: { in: ids } } });
  for (const id of ids) { live.delete(id); io?.to(room.session(id)).emit('session:revoked'); io?.in(room.session(id)).disconnectSockets(true); }
}
export async function revokeAll(userId: string, except?: string) {
  const all = await db.session.findMany({ where: { userId, ...(except && { id: { not: except } }) }, select: { id: true } });
  await revoke(all.map((s) => s.id));
}
export async function verifyAccess(jwt: string) {
  const { payload } = await jwtVerify(jwt, jwtKey, { issuer: 'voxora', algorithms: ['HS256'] }).catch(() => { throw unauth(); });
  const userId = payload.sub!, sessionId = String(payload.sid);
  if ((live.get(sessionId) ?? 0) < Date.now() - 10_000) {
    if (!(await db.session.count({ where: { id: sessionId, userId } }))) { live.delete(sessionId); throw unauth(); }
    if (live.size > 5000) live.clear();
    live.set(sessionId, Date.now());
  }
  return { userId, sessionId };
}
export const auth: RequestHandler = async (req, _res, next) => {
  const h = req.headers.authorization;
  if (!h?.startsWith('Bearer ')) throw unauth();
  const a = await verifyAccess(h.slice(7));
  req.userId = a.userId; req.sessionId = a.sessionId; next();
};
