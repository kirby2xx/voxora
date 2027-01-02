import { has, type Later, P } from '@voxora/shared';
import { db } from '../db.js';
import { ApiError, bad } from '../lib/errors.js';
import { log } from '../lib/log.js';
import { toUser } from '../realtime/hub.js';
import { channel } from './access.js';
import { mayWrite, post, slowmode } from './messages.js';
import { messageInclude, messageOut } from './serialize.js';

/** A message more than this late isn't sent by itself, because it may no longer make sense. Happens when the server was off. */
const LATE = 3600_000, STUCK = 120_000;
export const changed = (userId: string, p: { reminders?: ReturnType<typeof messageOut>[]; failed?: string | null } = {}) => toUser(userId).emit('later', { reminders: p.reminders ?? [], failed: p.failed ?? null });

/** Channels are checked every time, so losing access to one also hides what was saved from it. */
async function readable(userId: string, ids: string[]) {
  const ok = new Set<string>();
  await Promise.all([...new Set(ids)].map(async (id) => { const c = await channel(id, userId).catch(() => null); if (c && has(c.perms, P.READ_HISTORY)) ok.add(id); }));
  return ok;
}
export async function laterOf(userId: string): Promise<Later> {
  const [s, b] = await Promise.all([db.scheduledMessage.findMany({ where: { userId }, orderBy: { sendAt: 'asc' } }), db.bookmark.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, include: { message: { include: messageInclude } } })]);
  const ok = await readable(userId, b.map((x) => x.message.channelId)), now = Date.now();
  return {
    scheduled: s.map((x) => ({ id: x.id, channelId: x.channelId, content: x.content, files: x.attachmentIds.length, sendAt: x.sendAt.toISOString(), error: x.error })),
    saved: b.map((x) => ({ messageId: x.messageId, message: ok.has(x.message.channelId) ? messageOut(x.message) : null, remindAt: x.remindAt?.toISOString() ?? null, due: !!x.remindAt && +x.remindAt <= now, createdAt: x.createdAt.toISOString() })),
  };
}

/** Sends one scheduled message. Claiming it first means it can't go out twice. */
export async function deliver(id: string, from: 'waiting' | 'failed' = 'waiting') {
  const claim = await db.scheduledMessage.updateMany({ where: { id, state: from }, data: { state: 'sending' } }); if (!claim.count) return;
  const s = await db.scheduledMessage.findUniqueOrThrow({ where: { id } });
  try {
    const c = await channel(s.channelId, s.userId, 'SEND_MESSAGES'); await mayWrite(c, s.userId);
    if (s.attachmentIds.length && !has(c.perms, P.ATTACH_FILES)) throw bad('You can’t attach files there any more.');
    await slowmode(c, s.userId);
    const replyToId = s.replyToId && (await db.message.count({ where: { id: s.replyToId, channelId: c.id } })) ? s.replyToId : undefined;
    await post({ channelId: c.id, authorId: s.userId, content: s.content, replyToId, attachmentIds: s.attachmentIds, ctx: c }).catch((e) => { throw e.code === 'ATTACH' ? bad('Its files are no longer available.') : e; });
    await db.scheduledMessage.delete({ where: { id } }); changed(s.userId);
  } catch (e) {
    if (e instanceof ApiError && e.code === 'slowmode') { await db.scheduledMessage.update({ where: { id }, data: { state: 'waiting' } }); return; }
    const error = e instanceof ApiError ? e.message : 'Something went wrong while sending it.'; if (!(e instanceof ApiError)) log.error('scheduled message failed', { error: (e as Error).message?.split('\n').pop() });
    await db.scheduledMessage.update({ where: { id }, data: { state: 'failed', error } }); changed(s.userId, { failed: error });
  }
}
let busy = false;
export async function tick(now = new Date()) {
  if (busy) return; busy = true;
  try {
    // Stopped halfway, so it may or may not have gone out. Sending it again could post it twice.
    for (const s of await db.scheduledMessage.findMany({ where: { state: 'sending', updatedAt: { lt: new Date(+now - STUCK) } } })) { await db.scheduledMessage.updateMany({ where: { id: s.id, state: 'sending' }, data: { state: 'failed', error: 'The server stopped while sending this. Check the channel before sending it again.' } }); changed(s.userId); }
    for (const s of await db.scheduledMessage.findMany({ where: { state: 'waiting', sendAt: { lte: now } }, orderBy: { sendAt: 'asc' }, take: 50 })) {
      // Judged against when it was due, unless slow mode is what's holding it.
      if (+now - +s.sendAt > LATE && +now - +s.updatedAt > STUCK) { const error = 'The server was off at the time, so this wasn’t sent.'; const n = await db.scheduledMessage.updateMany({ where: { id: s.id, state: 'waiting' }, data: { state: 'failed', error } }); if (n.count) changed(s.userId, { failed: error }); } else await deliver(s.id);
    }
    const due = await db.bookmark.findMany({ where: { remindedAt: null, remindAt: { lte: now } }, include: { message: { include: messageInclude } }, take: 100 });
    for (const b of due) {
      const n = await db.bookmark.updateMany({ where: { userId: b.userId, messageId: b.messageId, remindedAt: null }, data: { remindedAt: now } }); if (!n.count) continue;
      changed(b.userId, { reminders: (await readable(b.userId, [b.message.channelId])).size ? [messageOut(b.message)] : [] });
    }
  } catch (e) { log.error('scheduled work failed', { error: (e as Error).message?.split('\n').pop() }); } finally { busy = false; }
}
