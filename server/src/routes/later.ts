import { Router } from 'express';
import { has, LIMITS, P } from '@voxora/shared';
import { z } from 'zod';
import { db } from '../db.js';
import { bad, denied, missing, parse } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { limit } from '../lib/limit.js';
import { channel } from '../services/access.js';
import { changed, deliver, laterOf } from '../services/later.js';
import { mayWrite } from '../services/messages.js';
import { auth } from '../services/sessions.js';

/* Scheduled messages, and saved messages with reminders. */
export const laterRoutes = Router();
const r = laterRoutes; r.use(auth);
const id = z.string().regex(/^\d{19}$/), text = z.string().max(LIMITS.message).transform((s) => s.replace(/\u0000/g, '').trim());
const future = z.iso.datetime({ offset: true }).transform((s) => new Date(s)).refine((d) => +d > Date.now() - 30_000, 'Pick a time that hasn’t passed.').refine((d) => +d < Date.now() + 366 * 86400_000, 'Pick a time within the next year.');

r.get('/me/later', async (req, res) => { res.json(await laterOf(req.userId)); });
r.post('/channels/:id/scheduled', limit('schedule', 20, 60), async (req, res) => {
  const me = req.userId, c = await channel(String(req.params.id), me, 'SEND_MESSAGES'), b = parse(z.object({ content: text.default(''), sendAt: future, replyToId: id.optional(), attachmentIds: z.array(id).max(LIMITS.attachmentsPerMessage).default([]), spoilers: z.array(id).max(10).default([]) }), req.body);
  await mayWrite(c, me); if (!b.content && !b.attachmentIds.length) throw bad('Write something first.');
  if (b.attachmentIds.length) {
    if (!has(c.perms, P.ATTACH_FILES)) throw denied('You can’t attach files here.'); const mine = { id: { in: b.attachmentIds }, uploaderId: me, messageId: null };
    if ((await db.attachment.count({ where: mine })) !== new Set(b.attachmentIds).size) throw bad('One of those uploads is no longer available. Attach it again.');
    if (b.spoilers.length) await db.attachment.updateMany({ where: { ...mine, id: { in: b.spoilers.filter((x) => b.attachmentIds.includes(x)) } }, data: { spoiler: true } });
  }
  if ((await db.scheduledMessage.count({ where: { userId: me } })) >= LIMITS.scheduledPerUser) throw bad(`You can have up to ${LIMITS.scheduledPerUser} scheduled messages.`);
  const s = await db.scheduledMessage.create({ data: { id: newId(), userId: me, channelId: c.id, content: b.content, sendAt: b.sendAt, replyToId: b.replyToId, attachmentIds: b.attachmentIds } });
  changed(me); res.status(201).json({ id: s.id });
});
const own = async (sid: unknown, userId: string) => { const s = await db.scheduledMessage.findFirst({ where: { id: String(sid), userId, state: { not: 'sending' } } }); if (!s) throw missing('That scheduled message'); return s; };
r.patch('/scheduled/:id', async (req, res) => {
  const s = await own(req.params.id, req.userId), b = parse(z.object({ content: text, sendAt: future }).partial().strict(), req.body); if (b.content === '' && !s.attachmentIds.length) throw bad('Write something first.');
  const n = await db.scheduledMessage.updateMany({ where: { id: s.id, state: s.state }, data: { ...b, ...(b.sendAt && { state: 'waiting', error: null }) } }); if (!n.count) throw missing('That scheduled message'); changed(req.userId); res.json({ ok: true });
});
r.post('/scheduled/:id/send', async (req, res) => { const s = await own(req.params.id, req.userId); await deliver(s.id, s.state as 'waiting' | 'failed'); const left = await db.scheduledMessage.findUnique({ where: { id: s.id } }); if (left) throw bad(left.error ?? 'Slow mode is on. It will go out as soon as it can.'); res.json({ ok: true }); });
r.delete('/scheduled/:id', async (req, res) => { const s = await own(req.params.id, req.userId); await db.scheduledMessage.deleteMany({ where: { id: s.id, state: { not: 'sending' } } }); changed(req.userId); res.json({ ok: true }); });

r.put('/me/saved/:mid', limit('save', 60, 60), async (req, res) => {
  const me = req.userId, b = parse(z.object({ remindAt: future.nullable().optional() }), req.body), m = await db.message.findUnique({ where: { id: String(req.params.mid) }, select: { id: true, channelId: true } }); if (!m) throw missing('That message');
  const c = await channel(m.channelId, me).catch(() => { throw missing('That message'); }); if (!has(c.perms, P.READ_HISTORY)) throw missing('That message');
  const key = { userId: me, messageId: m.id }; if (!(await db.bookmark.count({ where: key })) && (await db.bookmark.count({ where: { userId: me } })) >= LIMITS.savedPerUser) throw bad(`You can save up to ${LIMITS.savedPerUser} messages. Remove some first.`);
  const t = b.remindAt === undefined ? {} : { remindAt: b.remindAt, remindedAt: null }; await db.bookmark.upsert({ where: { userId_messageId: key }, create: { ...key, ...t }, update: t }); changed(me); res.json({ ok: true });
});
r.delete('/me/saved/:mid', async (req, res) => { await db.bookmark.deleteMany({ where: { userId: req.userId, messageId: String(req.params.mid) } }); changed(req.userId); res.json({ ok: true }); });
