import { Router, type Request } from 'express';
import { z } from 'zod';
import { LIMITS, USERNAME_RE } from '@voxora/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { burnPassword, checkPassword, checkTotp, codeHash, decrypt, encrypt, hashPassword, newTotpSecret, same, sha256 } from '../lib/crypto.js';
import { ApiError, bad, parse } from '../lib/errors.js';
import { digits, newId, shortCode } from '../lib/ids.js';
import { hit, limit } from '../lib/limit.js';
import { mailEnabled, sendCode } from '../lib/mail.js';
import { removeUrl, storage } from '../lib/storage.js';
import { evict, toUser } from '../realtime/hub.js';
import * as voice from '../realtime/voice.js';
import { guild } from '../services/access.js';
import { selfUser } from '../services/serialize.js';
import { auth, createSession, refreshSession, revoke, revokeAll } from '../services/sessions.js';

export const authRoutes = Router();
const r = authRoutes;
const username = z.string().trim().toLowerCase().regex(USERNAME_RE, 'Usernames are 3 to 22 characters: letters, numbers, dots and underscores, starting and ending with a letter or number.')
  .refine((u) => !u.includes('..') && !u.startsWith('deleted.'), 'That username isn’t allowed.');
const email = z.string().trim().toLowerCase().max(254).pipe(z.email('Enter a valid email address.'));
const COMMON = ['password', '1234567890', 'qwertyuiop', 'letmein', 'iloveyou', 'voxora'];
const password = z.string().min(LIMITS.password.min, `Use at least ${LIMITS.password.min} characters.`).max(LIMITS.password.max)
  .refine((p) => new Set(p).size >= 5 && !COMMON.some((c) => p.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/\d{0,4}$/, '') === c || p.toLowerCase() === c), 'That password is too easy to guess.');
const device = (req: Request) => String(req.headers['x-voxora-device'] ?? req.headers['user-agent'] ?? 'Unknown device');

async function issueCode(userId: string, to: string, kind: 'verify' | 'reset' | 'email', subject: string, intro: string) {
  const code = digits(6);
  await db.emailToken.deleteMany({ where: { userId, kind } });
  await db.emailToken.create({ data: { id: newId(), userId, kind, codeHash: codeHash(userId, code), email: to, expiresAt: new Date(Date.now() + 30 * 60_000) } });
  await sendCode(to, subject, intro, code);
}
async function useCode(userId: string, kind: string, code: string) {
  const fail = () => bad('That code is wrong or has expired.', 'bad_code');
  const t = await db.emailToken.findFirst({ where: { userId, kind, usedAt: null, expiresAt: { gt: new Date() } } });
  if (!t) throw fail();
  // Count the attempt before checking, so parallel guesses can't slip past the limit.
  const n = await db.emailToken.updateMany({ where: { id: t.id, usedAt: null, attempts: { lt: 6 } }, data: { attempts: { increment: 1 } } });
  if (!n.count || !same(t.codeHash, codeHash(userId, code.trim()))) throw fail();
  await db.emailToken.update({ where: { id: t.id }, data: { usedAt: new Date() } });
  return t;
}
/** Accepts an authenticator code or a one-time backup code. */
async function secondFactor(u: { id: string; totpSecret: string | null; totpLastStep: number; backupCodes: string[] }, code: string) {
  await hit('2fa', u.id, 10, 600, 'Too many codes tried. Wait ten minutes.');
  const c = code.replace(/\s|-/g, '');
  if (/^\d{6}$/.test(c) && u.totpSecret) {
    const step = checkTotp(decrypt(u.totpSecret), c, u.totpLastStep);
    if (step) return (await db.user.updateMany({ where: { id: u.id, totpLastStep: { lt: step } }, data: { totpLastStep: step } })).count === 1;
  }
  const h = sha256(c);
  if (!u.backupCodes.includes(h)) return false;
  return (await db.user.updateMany({ where: { id: u.id, backupCodes: { has: h } }, data: { backupCodes: u.backupCodes.filter((b) => b !== h) } })).count === 1;
}
async function confirmIdentity(userId: string, pw: string, code?: string) {
  await hit('confirm', userId, 10, 600, 'Too many attempts. Wait ten minutes.');
  const u = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!(await checkPassword(u.passwordHash, pw))) throw new ApiError(403, 'That password isn’t right.', 'bad_password');
  if (u.totpEnabled && !(code && (await secondFactor(u, code)))) throw new ApiError(403, 'Enter a current code from your authenticator app.', 'totp_required');
  return u;
}

r.post('/register', limit('register', 10, 3600), async (req, res) => {
  const b = parse(z.object({ username, email, password, displayName: z.string().trim().max(LIMITS.displayName).optional(), code: z.string().optional() }), req.body);
  if (config.REGISTRATION === 'closed') throw new ApiError(403, 'This server isn’t accepting new accounts.');
  if (config.REGISTRATION === 'code' && !same(sha256(b.code ?? ''), sha256(config.REGISTRATION_CODE!))) throw new ApiError(403, 'That registration code isn’t right. Ask the server’s host for it.', 'bad_code');
  const taken = await db.user.findFirst({ where: { OR: [{ username: b.username }, { email: b.email }] }, select: { username: true } });
  if (taken) throw new ApiError(409, taken.username === b.username ? 'That username is taken.' : 'That email already has an account.', taken.username === b.username ? 'username_taken' : 'email_taken');
  const first = (await db.user.count()) === 0;
  const u = await db.user.create({ data: { id: newId(), username: b.username, displayName: b.displayName || b.username, email: b.email, passwordHash: await hashPassword(b.password), isAdmin: first } })
    .catch((e) => { if (e.code === 'P2002') throw new ApiError(409, 'That username or email was just taken.'); throw e; });
  await issueCode(u.id, u.email, 'verify', 'Your Voxora verification code', `Welcome to ${config.INSTANCE_NAME}, ${u.displayName.replace(/[<>&]/g, '')}. Enter this code in the app to verify your email.`);
  res.status(201).json({ ...(await createSession(u.id, device(req), req.ip ?? '')), user: selfUser(u) });
});

r.post('/login', limit('login-ip', 40, 600, (q) => q.ip ?? ''), async (req, res) => {
  const b = parse(z.object({ login: z.string().trim().toLowerCase().min(1).max(254), password: z.string().min(1).max(200), code: z.string().max(20).optional() }), req.body);
  await hit('login', `${b.login}:${req.ip}`, 10, 600, 'Too many sign-in attempts. Wait ten minutes, or reset your password.');
  const u = await db.user.findFirst({ where: { deletedAt: null, OR: [{ username: b.login }, { email: b.login }] } });
  const ok = u ? await checkPassword(u.passwordHash, b.password) : await burnPassword(b.password);
  if (!u || !ok) throw new ApiError(401, 'That username or password isn’t right.', 'bad_login');
  if (u.totpEnabled) {
    if (!b.code) throw new ApiError(401, 'Enter the code from your authenticator app.', 'totp_required');
    if (!(await secondFactor(u, b.code))) throw new ApiError(401, 'That code isn’t right. Codes change every 30 seconds and work once.', 'bad_totp');
  }
  res.json({ ...(await createSession(u.id, device(req), req.ip ?? '')), user: selfUser(u) });
});
r.post('/refresh', limit('refresh', 120, 600), async (req, res) => { res.json(await refreshSession(parse(z.object({ refreshToken: z.string().min(20).max(100) }), req.body).refreshToken, req.ip ?? '')); });
r.post('/logout', auth, async (req, res) => { await revoke([req.sessionId]); res.json({ ok: true }); });

r.post('/verify-email', auth, limit('verify', 12, 600), async (req, res) => {
  await useCode(req.userId, 'verify', parse(z.object({ code: z.string().max(12) }), req.body).code);
  const u = await db.user.update({ where: { id: req.userId }, data: { emailVerifiedAt: new Date() } });
  toUser(u.id).emit('user:self', selfUser(u)); res.json({ user: selfUser(u) });
});
r.post('/verify-email/resend', auth, limit('resend', 3, 600), async (req, res) => {
  if (!mailEnabled && config.isProd) throw new ApiError(503, 'This server can’t send email. Its host needs to set SMTP_URL.', 'email_disabled');
  const u = await db.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (!u.emailVerifiedAt) await issueCode(u.id, u.email, 'verify', 'Your Voxora verification code', 'Enter this code in the app to verify your email.');
  res.json({ ok: true });
});
r.post('/forgot', limit('forgot', 5, 900), async (req, res) => {
  const b = parse(z.object({ email }), req.body);
  if (!mailEnabled && config.isProd) throw new ApiError(503, 'This server can’t send email. Ask its host to reset your password for you.', 'email_disabled');
  const u = await db.user.findFirst({ where: { email: b.email, deletedAt: null } });
  if (u) void issueCode(u.id, u.email, 'reset', 'Reset your Voxora password', 'Enter this code in the app to choose a new password.').catch(() => {});
  res.json({ ok: true }); // same answer either way, so this can't be used to look up accounts
});
r.post('/reset', limit('reset', 10, 900), async (req, res) => {
  const b = parse(z.object({ email, code: z.string().max(12), password }), req.body);
  const u = await db.user.findFirst({ where: { email: b.email, deletedAt: null } });
  if (!u) throw bad('That code is wrong or has expired.', 'bad_code');
  await useCode(u.id, 'reset', b.code);
  await db.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(b.password), emailVerifiedAt: u.emailVerifiedAt ?? new Date() } });
  await revokeAll(u.id); res.json({ ok: true });
});

r.post('/password', auth, async (req, res) => {
  const b = parse(z.object({ current: z.string(), password, code: z.string().optional() }), req.body);
  await confirmIdentity(req.userId, b.current, b.code);
  await db.user.update({ where: { id: req.userId }, data: { passwordHash: await hashPassword(b.password) } });
  await revokeAll(req.userId, req.sessionId); res.json({ ok: true });
});
r.post('/email', auth, async (req, res) => {
  const b = parse(z.object({ email, password: z.string(), code: z.string().optional() }), req.body);
  await confirmIdentity(req.userId, b.password, b.code);
  if (await db.user.count({ where: { email: b.email } })) throw new ApiError(409, 'That email already has an account.');
  const u = await db.user.update({ where: { id: req.userId }, data: { email: b.email, emailVerifiedAt: null } });
  await issueCode(u.id, u.email, 'verify', 'Verify your new email', 'Enter this code in the app to verify your new email address.');
  toUser(u.id).emit('user:self', selfUser(u)); res.json({ user: selfUser(u) });
});
r.post('/username', auth, limit('username', 3, 86400), async (req, res) => {
  const b = parse(z.object({ username, password: z.string(), code: z.string().optional() }), req.body);
  await confirmIdentity(req.userId, b.password, b.code);
  const u = await db.user.update({ where: { id: req.userId }, data: { username: b.username } }).catch((e) => { if (e.code === 'P2002') throw new ApiError(409, 'That username is taken.'); throw e; });
  toUser(u.id).emit('user:self', selfUser(u)); res.json({ user: selfUser(u) });
});

r.post('/2fa/setup', auth, async (req, res) => {
  const u = await db.user.findUniqueOrThrow({ where: { id: req.userId } });
  if (u.totpEnabled) throw bad('Two-factor is already on.');
  const secret = newTotpSecret();
  await db.user.update({ where: { id: u.id }, data: { totpSecret: encrypt(secret), totpLastStep: 0 } });
  res.json({ secret, uri: `otpauth://totp/${encodeURIComponent(`Voxora:${u.username}`)}?secret=${secret}&issuer=Voxora&algorithm=SHA1&digits=6&period=30` });
});
r.post('/2fa/enable', auth, limit('2fa-enable', 10, 600), async (req, res) => {
  const b = parse(z.object({ code: z.string(), password: z.string() }), req.body);
  const u = await confirmIdentity(req.userId, b.password);
  const step = u.totpSecret && checkTotp(decrypt(u.totpSecret), b.code.replace(/\s/g, ''), 0);
  if (!step) throw bad('That code isn’t right. Check your phone’s clock is set automatically.', 'bad_totp');
  const codes = Array.from({ length: 10 }, () => shortCode(10));
  const n = await db.user.update({ where: { id: u.id }, data: { totpEnabled: true, totpLastStep: step, backupCodes: codes.map(sha256) } });
  await revokeAll(u.id, req.sessionId);
  toUser(u.id).emit('user:self', selfUser(n)); res.json({ backupCodes: codes });
});
r.post('/2fa/disable', auth, async (req, res) => {
  const b = parse(z.object({ password: z.string(), code: z.string() }), req.body);
  await confirmIdentity(req.userId, b.password, b.code);
  const u = await db.user.update({ where: { id: req.userId }, data: { totpEnabled: false, totpSecret: null, backupCodes: [], totpLastStep: 0 } });
  toUser(u.id).emit('user:self', selfUser(u)); res.json({ ok: true });
});

r.get('/sessions', auth, async (req, res) => {
  const s = await db.session.findMany({ where: { userId: req.userId }, orderBy: { lastUsedAt: 'desc' } });
  res.json(s.map((x) => ({ id: x.id, device: x.device, ip: x.ip, createdAt: x.createdAt, lastUsedAt: x.lastUsedAt, current: x.id === req.sessionId })));
});
r.delete('/sessions/:id', auth, async (req, res) => {
  if (req.params.id === 'others') await revokeAll(req.userId, req.sessionId);
  else if (await db.session.count({ where: { id: String(req.params.id), userId: req.userId } })) await revoke([String(req.params.id)]);
  res.json({ ok: true });
});

r.post('/delete-account', auth, async (req, res) => {
  const b = parse(z.object({ password: z.string(), code: z.string().optional(), deleteMessages: z.boolean().default(false) }), req.body);
  const u = await confirmIdentity(req.userId, b.password, b.code);
  const owned = await db.server.findMany({ where: { ownerId: u.id }, select: { name: true } });
  if (owned.length) throw new ApiError(409, `You still own ${owned.map((s) => s.name).join(', ')}. Transfer or delete ${owned.length > 1 ? 'them' : 'it'} first.`, 'owns_servers');
  await voice.leave(u.id);
  const mine = await db.member.findMany({ where: { userId: u.id }, select: { serverId: true } });
  const files = b.deleteMessages ? await db.attachment.findMany({ where: { uploaderId: u.id } }) : await db.attachment.findMany({ where: { uploaderId: u.id, messageId: null } });
  for (const m of mine) { const g = await guild(m.serverId); evict(m.serverId, [u.id], g.channels.map((c) => c.id)); }
  await db.$transaction([
    ...(b.deleteMessages ? [db.message.deleteMany({ where: { authorId: u.id } })] : []),
    db.attachment.deleteMany({ where: { id: { in: files.map((f) => f.id) } } }),
    db.member.deleteMany({ where: { userId: u.id } }), db.friendship.deleteMany({ where: { OR: [{ requesterId: u.id }, { addresseeId: u.id }] } }),
    db.block.deleteMany({ where: { OR: [{ blockerId: u.id }, { blockedId: u.id }] } }), db.reaction.deleteMany({ where: { userId: u.id } }),
    db.readState.deleteMany({ where: { userId: u.id } }), db.notifySetting.deleteMany({ where: { userId: u.id } }), db.emailToken.deleteMany({ where: { userId: u.id } }),
    db.invite.deleteMany({ where: { creatorId: u.id } }), db.scheduledMessage.deleteMany({ where: { userId: u.id } }), db.bookmark.deleteMany({ where: { userId: u.id } }),
    // The row stays as an empty shell so other people's conversations still make sense.
    db.user.update({ where: { id: u.id }, data: {
      username: `deleted.${u.id}`, displayName: 'Deleted user', email: `deleted.${u.id}@invalid`, passwordHash: '!', emailVerifiedAt: null, totpSecret: null, totpEnabled: false, backupCodes: [],
      bio: '', customStatus: '', avatarUrl: null, bannerUrl: null, accentColor: null, badges: [], profileEffect: 'none', privacy: {}, isAdmin: false, deletedAt: new Date(),
    } }),
  ]);
  for (const f of files) void storage.del(f.key).catch(() => {});
  removeUrl(u.avatarUrl); removeUrl(u.bannerUrl);
  for (const m of mine) { const { io, room } = await import('../realtime/hub.js'); io.to(room.server(m.serverId)).emit('member:remove', { serverId: m.serverId, userId: u.id }); }
  await revokeAll(u.id); res.json({ ok: true });
});
