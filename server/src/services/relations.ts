import type { Relation } from '@voxora/shared';
import { db } from '../db.js';
import { publicUser, userSelect } from './serialize.js';

const inc = { requester: { select: userSelect }, addressee: { select: userSelect } };
export async function relationsOf(userId: string): Promise<Relation[]> {
  const [fs, bs] = await Promise.all([
    db.friendship.findMany({ where: { OR: [{ requesterId: userId }, { addresseeId: userId }] }, include: inc }),
    db.block.findMany({ where: { blockerId: userId }, include: { blocked: { select: userSelect } } }),
  ]);
  return [
    ...fs.map((f): Relation => {
      const mine = f.requesterId === userId;
      return { user: publicUser(mine ? f.addressee : f.requester), type: f.accepted ? 'friend' : mine ? 'outgoing' : 'incoming', since: f.createdAt.toISOString() };
    }),
    ...bs.map((b): Relation => ({ user: publicUser(b.blocked), type: 'blocked', since: b.createdAt.toISOString() })),
  ];
}
