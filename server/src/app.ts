import { createServer } from 'node:http';
import cors from 'cors';
import express, { type ErrorRequestHandler } from 'express';
import helmet from 'helmet';
import type { ServerInfo } from '@voxora/shared';
import { config, VERSION } from './config.js';
import { db, migrate } from './db.js';
import { ApiError } from './lib/errors.js';
import { kv, redis } from './lib/kv.js';
import { log } from './lib/log.js';
import { mailEnabled } from './lib/mail.js';
import { limit } from './lib/limit.js';
import { storage } from './lib/storage.js';
import { createHub, io, originAllowed } from './realtime/hub.js';
import * as presence from './realtime/presence.js';
import { wireSockets } from './realtime/socket.js';
import { reconcileVoice, voiceHealthy } from './realtime/voice.js';
import { authRoutes } from './routes/auth.js';
import { clearTemp, fileRoutes, sweepUploads } from './routes/files.js';
import { laterRoutes } from './routes/later.js';
import { messageRoutes } from './routes/messages.js';
import { serverRoutes } from './routes/servers.js';
import { userRoutes } from './routes/users.js';
import { tick } from './services/later.js';
import { auth } from './services/sessions.js';

const probe = async (f: () => Promise<unknown>) => { const t = performance.now(); try { await Promise.race([f(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 3000))]); return { ok: true, ms: Math.round(performance.now() - t) }; } catch (e) { return { ok: false, error: (e as Error).message.split('\n')[0] }; } };

export async function start(port = config.PORT) {
  await migrate(); await storage.init(); await clearTemp();
  const app = express(), http = createServer(app);
  createHub(http); wireSockets();
  app.set('trust proxy', config.TRUST_PROXY); app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(cors({ origin: originAllowed, allowedHeaders: ['authorization', 'content-type', 'x-voxora-device'], maxAge: 86400 }));
  app.use(express.json({ limit: '256kb' }));

  const info: ServerInfo = { name: config.INSTANCE_NAME, version: VERSION, registration: config.REGISTRATION, emailEnabled: mailEnabled, emailRequired: config.REQUIRE_EMAIL_VERIFICATION, voiceEnabled: !!config.voice, gifsEnabled: !!config.GIPHY_API_KEY, gifProvider: config.GIPHY_API_KEY ? 'GIPHY' : null, maxUploadBytes: config.maxUploadBytes };
  app.get('/health', (_q, res) => { res.json({ ok: true, version: VERSION }); });
  app.get('/health/ready', limit('ready', 60, 60, (r) => r.ip ?? ''), async (_q, res) => {
    const [database, cache, files, voice] = await Promise.all([probe(() => db.$queryRaw`SELECT 1`), probe(() => kv.ping()), probe(() => storage.check()), probe(async () => { if ((await voiceHealthy()) === false) throw new Error('LiveKit is not reachable'); })]);
    // Voice being down doesn't take chat offline, so it is reported but doesn't fail the check.
    const ok = database.ok && cache.ok && files.ok;
    res.status(ok ? 200 : 503).json({ ok, checks: { database, cache: { ...cache, kind: redis ? 'redis' : 'memory' }, files: { ...files, kind: config.STORAGE_DRIVER }, voice: { ...voice, configured: !!config.voice } } });
  });
  app.get('/info', (_q, res) => { res.json(info); });
  // Opening an invite link in a browser offers to continue in the app.
  app.get('/invite/:code', (req, res) => {
    const code = req.params.code.replace(/[^A-Za-z0-9]/g, '').slice(0, 20), name = config.INSTANCE_NAME.replace(/[<>&"]/g, '');
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    res.type('html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Voxora invite</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#000;color:#ececf1;font:16px/1.5 system-ui,sans-serif;text-align:center}a{display:inline-block;margin:18px 0;padding:12px 22px;border-radius:11px;background:#8b5cf6;color:#fff;font-weight:600;text-decoration:none}p{color:#a3a2ad;margin:6px}</style><main><h1>You’re invited to ${name}</h1><p>Open it in Voxora to join.</p><a href="voxora://invite/${code}?server=${encodeURIComponent(`${req.protocol}://${(req.get('host') ?? '').replace(/[^\w.:[\]-]/g, '')}`)}">Open in Voxora</a><p>Don’t have the app yet? Install it, connect to this site’s address, then paste this link.</p></main></html>`);
  });
  const api = express.Router();
  api.use('/auth', authRoutes);
  api.get('/admin/health', auth, async (req, res) => {
    if (!(await db.user.count({ where: { id: req.userId, isAdmin: true } }))) throw new ApiError(403, 'Only this server’s host can see that.');
    const [users, servers, messages, size] = await Promise.all([db.user.count({ where: { deletedAt: null } }), db.server.count(), db.message.count(), db.attachment.aggregate({ _sum: { size: true } })]);
    const m = process.memoryUsage();
    res.json({ uptime: Math.round(process.uptime()), memoryMb: Math.round(m.rss / 1048576), connections: io.engine.clientsCount, users, servers, messages, uploadBytes: size._sum.size ?? 0, node: process.version });
  });
  // The file router answers before the signed-in routers, because pictures load without a header.
  app.use(fileRoutes);
  api.use(userRoutes); api.use(serverRoutes); api.use(messageRoutes); api.use(laterRoutes);
  app.use('/api', limit('api', 900, 60, (r) => r.ip ?? ''), api);
  app.use((_q, _s, next) => next(new ApiError(404, 'Nothing here.', 'not_found')));
  const onError: ErrorRequestHandler = (e, req, res, _next) => {
    if (res.headersSent) { res.destroy(); return; }
    if (e instanceof ApiError) { if (e.extra?.retryAfter) res.setHeader('retry-after', String(e.extra.retryAfter)); res.status(e.status).json({ error: e.message, code: e.code, ...e.extra }); return; }
    if (e.type === 'entity.parse.failed' || e.type === 'entity.too.large') { res.status(e.status).json({ error: 'That request couldn’t be read.', code: 'invalid' }); return; }
    log.error('request failed', { method: req.method, path: req.path.replace(/\d{19}/g, ':id'), error: e.message?.split('\n').pop() });
    res.status(500).json({ error: 'Something went wrong on the server. Try again.', code: 'internal' });
  };
  app.use(onError);

  const timers = [setInterval(() => { void tick(); }, 5_000), setInterval(() => { void presence.reconcile().catch(() => {}); void reconcileVoice().catch(() => {}); }, 60_000),
    setInterval(() => { void sweepUploads().catch(() => {}); void db.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {}); void db.emailToken.deleteMany({ where: { expiresAt: { lt: new Date() } } }).catch(() => {}); }, 3600_000)];
  await new Promise<void>((ok, no) => { http.once('error', no); http.listen(port, config.HOST, ok); });
  const actual = (http.address() as { port: number }).port;
  log.info('voxora server ready', { port: actual, storage: config.STORAGE_DRIVER, cache: redis ? 'redis' : 'memory', voice: !!config.voice, email: mailEnabled });
  return { port: actual, stop: async () => { timers.forEach(clearInterval); io.disconnectSockets(true); await io.close(); await db.$disconnect(); redis?.disconnect(); } };
}
