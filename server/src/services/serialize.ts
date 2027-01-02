import {
  DEFAULT_PRIVACY, type Attachment, type Channel, type Embed, type GameInvite, type Member, type Message, type MessageType, type PrivacySettings,
  type ProfileBadge, type ProfileEffect, type PublicUser, type Role, type SelfUser, type StatusChoice, type ChannelType,
} from '@voxora/shared';
import type { Prisma } from '../db.js';

type DbUser = Prisma.UserGetPayload<object>;
export const userSelect = {
  id: true, username: true, displayName: true, avatarUrl: true, bannerUrl: true, accentColor: true, bio: true, customStatus: true, profileEffect: true, badges: true, createdAt: true,
} satisfies Prisma.UserSelect;
type PubUser = Prisma.UserGetPayload<{ select: typeof userSelect }>;

export const publicUser = (u: PubUser): PublicUser => ({
  id: u.id, username: u.username, displayName: u.displayName, avatarUrl: u.avatarUrl, bannerUrl: u.bannerUrl, accentColor: u.accentColor,
  bio: u.bio, customStatus: u.customStatus, profileEffect: u.profileEffect as ProfileEffect, badges: u.badges as ProfileBadge[], createdAt: u.createdAt.toISOString(),
});
export const privacyOf = (u: { privacy: unknown }): PrivacySettings => ({ ...DEFAULT_PRIVACY, ...(u.privacy as Partial<PrivacySettings>) });
export const selfUser = (u: DbUser): SelfUser => ({
  ...publicUser(u), email: u.email, emailVerified: !!u.emailVerifiedAt, totpEnabled: u.totpEnabled, status: u.status as StatusChoice, isAdmin: u.isAdmin, privacy: privacyOf(u),
});

type DbRole = Prisma.RoleGetPayload<object>;
export const roleOut = (r: DbRole): Role => ({
  id: r.id, serverId: r.serverId, name: r.name, color: r.color, permissions: r.permissions.toString(), position: r.position, hoist: r.hoist, mentionable: r.mentionable, isDefault: r.isDefault,
  color2: r.color2, iconUrl: r.iconUrl, emoji: r.emoji, autoAssign: r.autoAssign, selfAssign: r.selfAssign,
});

export const memberInclude = { user: { select: userSelect }, roles: { select: { roleId: true } } } satisfies Prisma.MemberInclude;
export const memberOut = (m: Prisma.MemberGetPayload<{ include: typeof memberInclude }>): Member => ({
  userId: m.userId, serverId: m.serverId, nick: m.nick, avatarUrl: m.avatarUrl, bannerUrl: m.bannerUrl, bio: m.bio, roleIds: m.roles.map((r) => r.roleId),
  joinedAt: m.joinedAt.toISOString(), timeoutUntil: m.timeoutUntil && m.timeoutUntil > new Date() ? m.timeoutUntil.toISOString() : null, user: publicUser(m.user),
});

export type DbChannel = Prisma.ChannelGetPayload<{ include: { overwrites: true } }>;
export const channelOut = (c: DbChannel, recipients?: PublicUser[]): Channel => ({
  id: c.id, serverId: c.serverId, type: c.type as ChannelType, name: c.name, topic: c.topic, parentId: c.parentId, position: c.position, slowmode: c.slowmode,
  bitrate: c.bitrate, userLimit: c.userLimit, ownerId: c.ownerId, iconUrl: c.iconUrl, lastMessageId: c.lastMessageId, recipients,
  overwrites: c.overwrites.map((o) => ({ targetType: o.targetType as 'role' | 'member', targetId: o.targetId, allow: o.allow.toString(), deny: o.deny.toString() })),
});
export const dmInclude = { overwrites: true, recipients: { include: { user: { select: userSelect } }, orderBy: { addedAt: 'asc' } } } satisfies Prisma.ChannelInclude;
export const dmOut = (c: Prisma.ChannelGetPayload<{ include: typeof dmInclude }>) => channelOut(c, c.recipients.map((r) => publicUser(r.user)));

export const attachmentOut = (a: Prisma.AttachmentGetPayload<object>): Attachment => ({
  id: a.id, filename: a.filename, contentType: a.contentType, size: a.size, width: a.width, height: a.height, url: `/files/${a.key}`, spoiler: a.spoiler,
});

export const messageInclude = {
  author: { select: userSelect },
  attachments: { orderBy: { id: 'asc' } },
  reactions: { select: { emoji: true, userId: true }, orderBy: { createdAt: 'asc' } },
  replyTo: { select: { id: true, content: true, author: { select: userSelect }, _count: { select: { attachments: true } } } },
} satisfies Prisma.MessageInclude;
export function messageOut(m: Prisma.MessageGetPayload<{ include: typeof messageInclude }>): Message {
  const groups = new Map<string, string[]>();
  for (const r of m.reactions) groups.set(r.emoji, [...(groups.get(r.emoji) ?? []), r.userId]);
  return {
    id: m.id, channelId: m.channelId, type: m.type as MessageType, author: publicUser(m.author), content: m.content,
    createdAt: m.createdAt.toISOString(), editedAt: m.editedAt?.toISOString() ?? null, pinned: !!m.pinnedAt,
    replyTo: m.replyTo ? { id: m.replyTo.id, author: publicUser(m.replyTo.author), content: m.replyTo.content.slice(0, 240), hasAttachment: m.replyTo._count.attachments > 0 } : null,
    replyMissing: m.hasReply && !m.replyTo,
    mentionUserIds: m.mentionUserIds, mentionRoleIds: m.mentionRoleIds, mentionEveryone: m.mentionEveryone,
    attachments: m.attachments.map(attachmentOut), embeds: m.embeds as unknown as Embed[],
    reactions: [...groups].map(([emoji, userIds]) => ({ emoji, count: userIds.length, userIds })),
    gameInvite: (m.extra as { gameInvite?: GameInvite } | null)?.gameInvite ?? null,
  };
}
