/** Bit flags, kept as BigInt so the set can grow past 32 entries. Serialised as decimal strings. */
export const P = {
  VIEW_CHANNEL: 1n << 0n,
  SEND_MESSAGES: 1n << 1n,
  ATTACH_FILES: 1n << 2n,
  EMBED_LINKS: 1n << 3n,
  ADD_REACTIONS: 1n << 4n,
  MENTION_EVERYONE: 1n << 5n,
  MANAGE_MESSAGES: 1n << 6n,
  READ_HISTORY: 1n << 7n,
  CONNECT: 1n << 8n,
  SPEAK: 1n << 9n,
  VIDEO: 1n << 10n,
  STREAM: 1n << 11n,
  USE_SOUNDBOARD: 1n << 12n,
  MUTE_MEMBERS: 1n << 13n,
  DEAFEN_MEMBERS: 1n << 14n,
  MOVE_MEMBERS: 1n << 15n,
  CREATE_INVITE: 1n << 16n,
  CHANGE_NICKNAME: 1n << 17n,
  MANAGE_NICKNAMES: 1n << 18n,
  KICK_MEMBERS: 1n << 19n,
  BAN_MEMBERS: 1n << 20n,
  TIMEOUT_MEMBERS: 1n << 21n,
  MANAGE_CHANNELS: 1n << 22n,
  MANAGE_ROLES: 1n << 23n,
  MANAGE_EXPRESSIONS: 1n << 24n,
  VIEW_AUDIT_LOG: 1n << 25n,
  MANAGE_SERVER: 1n << 26n,
  ADMINISTRATOR: 1n << 27n,
} as const;
export type PermissionName = keyof typeof P;
export const ALL_PERMISSIONS = Object.values(P).reduce((a, b) => a | b, 0n);

export const DEFAULT_PERMISSIONS =
  P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ATTACH_FILES | P.EMBED_LINKS | P.ADD_REACTIONS | P.READ_HISTORY |
  P.CONNECT | P.SPEAK | P.VIDEO | P.STREAM | P.USE_SOUNDBOARD | P.CREATE_INVITE | P.CHANGE_NICKNAME;

/** Everything a member of a DM or group may do. */
export const DM_PERMISSIONS =
  P.VIEW_CHANNEL | P.SEND_MESSAGES | P.ATTACH_FILES | P.EMBED_LINKS | P.ADD_REACTIONS | P.READ_HISTORY |
  P.CONNECT | P.SPEAK | P.VIDEO | P.STREAM;

/** What a timed-out member keeps. */
export const TIMEOUT_MASK = P.VIEW_CHANNEL | P.READ_HISTORY;

/** Power over the server or other people. A role holding any of these can't be handed out automatically or taken by members themselves. */
export const STAFF_PERMISSIONS = P.MENTION_EVERYONE | P.MANAGE_MESSAGES | P.MUTE_MEMBERS | P.DEAFEN_MEMBERS | P.MOVE_MEMBERS | P.MANAGE_NICKNAMES | P.KICK_MEMBERS | P.BAN_MEMBERS | P.TIMEOUT_MEMBERS |
  P.MANAGE_CHANNELS | P.MANAGE_ROLES | P.MANAGE_EXPRESSIONS | P.VIEW_AUDIT_LOG | P.MANAGE_SERVER | P.ADMINISTRATOR;

/** Flags that make sense as channel overrides. */
export const CHANNEL_PERMISSIONS: PermissionName[] = [
  'VIEW_CHANNEL', 'SEND_MESSAGES', 'ATTACH_FILES', 'EMBED_LINKS', 'ADD_REACTIONS', 'MENTION_EVERYONE', 'MANAGE_MESSAGES', 'READ_HISTORY',
  'CONNECT', 'SPEAK', 'VIDEO', 'STREAM', 'USE_SOUNDBOARD', 'MUTE_MEMBERS', 'MOVE_MEMBERS', 'CREATE_INVITE', 'MANAGE_CHANNELS',
];

export const PERMISSION_INFO: Record<PermissionName, { label: string; help: string; group: string }> = {
  VIEW_CHANNEL: { group: 'General', label: 'View channels', help: 'See channels and who is in them.' },
  MANAGE_CHANNELS: { group: 'General', label: 'Manage channels', help: 'Create, edit, reorder and delete channels.' },
  MANAGE_ROLES: { group: 'General', label: 'Manage roles', help: 'Create and edit roles below their own highest role.' },
  MANAGE_EXPRESSIONS: { group: 'General', label: 'Manage emoji and sounds', help: 'Add or remove server emoji and soundboard sounds.' },
  VIEW_AUDIT_LOG: { group: 'General', label: 'View audit log', help: 'See who changed what, and review message reports.' },
  MANAGE_SERVER: { group: 'General', label: 'Manage server', help: 'Change the name, icon, banner and visibility.' },
  CREATE_INVITE: { group: 'Members', label: 'Create invites', help: 'Invite new people.' },
  CHANGE_NICKNAME: { group: 'Members', label: 'Change own server profile', help: 'Set a nickname, avatar, banner and bio for this server.' },
  MANAGE_NICKNAMES: { group: 'Members', label: 'Manage nicknames', help: 'Change other members’ nicknames.' },
  KICK_MEMBERS: { group: 'Members', label: 'Kick members', help: 'Remove members. They can rejoin with an invite.' },
  BAN_MEMBERS: { group: 'Members', label: 'Ban members', help: 'Remove members and block them from rejoining.' },
  TIMEOUT_MEMBERS: { group: 'Members', label: 'Time out members', help: 'Stop members from chatting or talking for a while.' },
  SEND_MESSAGES: { group: 'Text', label: 'Send messages', help: 'Post in text channels.' },
  ATTACH_FILES: { group: 'Text', label: 'Attach files', help: 'Upload images, video and files.' },
  EMBED_LINKS: { group: 'Text', label: 'Show link previews', help: 'Links they post get a preview card.' },
  ADD_REACTIONS: { group: 'Text', label: 'Add reactions', help: 'React to messages with emoji.' },
  MENTION_EVERYONE: { group: 'Text', label: 'Mention everyone and roles', help: 'Notify the whole server or a whole role.' },
  MANAGE_MESSAGES: { group: 'Text', label: 'Manage messages', help: 'Delete and pin other people’s messages.' },
  READ_HISTORY: { group: 'Text', label: 'Read message history', help: 'See messages sent before they opened the channel.' },
  CONNECT: { group: 'Voice', label: 'Connect', help: 'Join voice channels.' },
  SPEAK: { group: 'Voice', label: 'Speak', help: 'Talk in voice channels.' },
  VIDEO: { group: 'Voice', label: 'Use camera', help: 'Turn on a webcam.' },
  STREAM: { group: 'Voice', label: 'Share screen', help: 'Share a screen or application.' },
  USE_SOUNDBOARD: { group: 'Voice', label: 'Use soundboard', help: 'Play soundboard sounds for the channel.' },
  MUTE_MEMBERS: { group: 'Voice', label: 'Mute members', help: 'Mute others for everyone in the channel.' },
  DEAFEN_MEMBERS: { group: 'Voice', label: 'Deafen members', help: 'Deafen others in voice channels.' },
  MOVE_MEMBERS: { group: 'Voice', label: 'Move members', help: 'Move or disconnect others in voice channels.' },
  ADMINISTRATOR: { group: 'Advanced', label: 'Administrator', help: 'Every permission, and bypasses channel overrides. Give this out carefully.' },
};

export interface OverwriteLike { targetType: 'role' | 'member'; targetId: string; allow: string | bigint; deny: string | bigint }
export interface RoleLike { id: string; permissions: string | bigint; isDefault: boolean; position: number }

export const has = (perms: bigint, flag: bigint) => (perms & P.ADMINISTRATOR) !== 0n || (perms & flag) === flag;

export function basePermissions(o: { isOwner: boolean; roles: RoleLike[]; memberRoleIds: string[] }): bigint {
  if (o.isOwner) return ALL_PERMISSIONS;
  let p = 0n;
  for (const r of o.roles) if (r.isDefault || o.memberRoleIds.includes(r.id)) p |= BigInt(r.permissions);
  return p & P.ADMINISTRATOR ? ALL_PERMISSIONS : p;
}

/**
 * Order of precedence: server roles, then the @everyone override, then role overrides combined
 * (allow beats deny), then the member override. Losing VIEW_CHANNEL removes everything.
 */
export function channelPermissions(o: {
  base: bigint; userId: string; memberRoleIds: string[]; defaultRoleId: string; overwrites: OverwriteLike[]; timedOut?: boolean;
}): bigint {
  if (o.base & P.ADMINISTRATOR) return ALL_PERMISSIONS;
  let p = o.base;
  const apply = (allow: bigint, deny: bigint) => { p = (p & ~deny) | allow; };
  const every = o.overwrites.find((w) => w.targetType === 'role' && w.targetId === o.defaultRoleId);
  if (every) apply(BigInt(every.allow), BigInt(every.deny));
  let allow = 0n, deny = 0n;
  for (const w of o.overwrites) {
    if (w.targetType === 'role' && w.targetId !== o.defaultRoleId && o.memberRoleIds.includes(w.targetId)) {
      allow |= BigInt(w.allow); deny |= BigInt(w.deny);
    }
  }
  apply(allow, deny);
  const mine = o.overwrites.find((w) => w.targetType === 'member' && w.targetId === o.userId);
  if (mine) apply(BigInt(mine.allow), BigInt(mine.deny));
  if (o.timedOut) p &= TIMEOUT_MASK;
  return p & P.VIEW_CHANNEL ? p : 0n;
}
