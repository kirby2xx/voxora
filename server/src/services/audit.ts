import { db, type Prisma } from '../db.js';
import { newId } from '../lib/ids.js';
export const audit = (serverId: string, actorId: string, action: string, t: { id?: string; name?: string; changes?: Record<string, unknown>; reason?: string } = {}) =>
  db.auditLog.create({ data: { id: newId(), serverId, actorId, action, targetId: t.id, targetName: t.name, changes: t.changes as Prisma.InputJsonValue, reason: t.reason || null } });
