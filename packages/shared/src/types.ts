import type { ProfileBadge, ProfileEffect } from './limits.js';

export type StatusChoice = 'online' | 'idle' | 'dnd' | 'invisible';
export type VisibleStatus = 'online' | 'idle' | 'dnd' | 'offline';
export interface Activity { name: string; appId?: string; startedAt: number }

export interface PublicUser {
  id: string; username: string; displayName: string;
  avatarUrl: string | null; bannerUrl: string | null; accentColor: string | null;
  bio: string; customStatus: string; profileEffect: ProfileEffect; badges: ProfileBadge[];
  createdAt: string;
}
export interface SelfUser extends PublicUser {
  email: string; emailVerified: boolean; totpEnabled: boolean; status: StatusChoice; isAdmin: boolean; privacy: PrivacySettings;
}
export interface PrivacySettings {
  /** Who may open a new DM without being a friend. */
  dmFrom: 'friends' | 'servers' | 'everyone';
  friendRequestsFrom: 'everyone' | 'mutuals' | 'nobody';
  showActivity: boolean;
  readMutuals: boolean;
}
export const DEFAULT_PRIVACY: PrivacySettings = { dmFrom: 'servers', friendRequestsFrom: 'everyone', showActivity: true, readMutuals: true };

export interface Presence { userId: string; status: VisibleStatus; activity: Activity | null }

export type RelationType = 'friend' | 'incoming' | 'outgoing' | 'blocked';
export interface Relation { user: PublicUser; type: RelationType; since: string }

export interface Role {
  id: string; serverId: string; name: string; color: string | null; permissions: string;
  position: number; hoist: boolean; mentionable: boolean; isDefault: boolean;
  /* Missing when the server is older than 1.4. */
  color2?: string | null; iconUrl?: string | null; emoji?: string | null; autoAssign?: boolean; selfAssign?: boolean;
}
export interface Member {
  userId: string; serverId: string; nick: string | null; avatarUrl: string | null; bannerUrl: string | null; bio: string | null;
  roleIds: string[]; joinedAt: string; timeoutUntil: string | null; user: PublicUser;
}
export type ChannelType = 'text' | 'voice' | 'category' | 'dm' | 'group';
export interface Overwrite { targetType: 'role' | 'member'; targetId: string; allow: string; deny: string }
export interface Channel {
  id: string; serverId: string | null; type: ChannelType; name: string; topic: string; parentId: string | null; position: number;
  slowmode: number; bitrate: number; userLimit: number; overwrites: Overwrite[];
  ownerId: string | null; iconUrl: string | null; recipients?: PublicUser[]; lastMessageId: string | null;
}
export interface ServerEmoji { id: string; serverId: string; name: string; url: string; animated: boolean }
export interface Sound { id: string; serverId: string; name: string; emoji: string; url: string; uploaderId: string }
export interface Server {
  id: string; name: string; description: string; iconUrl: string | null; bannerUrl: string | null; isPublic: boolean; ownerId: string;
  memberCount: number; roles: Role[]; channels: Channel[]; emojis: ServerEmoji[]; sounds: Sound[]; me: Member; createdAt: string;
}
export interface Attachment {
  id: string; filename: string; contentType: string; size: number; width: number | null; height: number | null; url: string; spoiler: boolean;
}
export interface Embed { url: string; title?: string; description?: string; siteName?: string; imageUrl?: string; imageWidth?: number; imageHeight?: number; kind: 'link' | 'image' | 'video' }
export interface GameInvite { game: string; launchUrl: string | null; voiceChannelId: string | null }
export interface ReactionGroup { emoji: string; count: number; userIds: string[] }
export type MessageType = 'default' | 'join' | 'call' | 'pin' | 'game_invite' | 'group';
export interface Message {
  id: string; channelId: string; type: MessageType; author: PublicUser; content: string;
  createdAt: string; editedAt: string | null; pinned: boolean;
  replyTo: { id: string; author: PublicUser; content: string; hasAttachment: boolean } | null; replyMissing: boolean;
  mentionUserIds: string[]; mentionRoleIds: string[]; mentionEveryone: boolean;
  attachments: Attachment[]; embeds: Embed[]; reactions: ReactionGroup[]; gameInvite: GameInvite | null;
  /** Echoed back so the sender can match an optimistic row. */
  nonce?: string;
}
export interface ReadState { channelId: string; lastReadId: string | null; mentions: number }
export type NotifyLevel = 'all' | 'mentions' | 'none';
export interface NotifySetting { targetId: string; level: NotifyLevel; mutedUntil: string | null }
export interface VoiceState {
  userId: string; channelId: string; serverId: string | null;
  selfMute: boolean; selfDeaf: boolean; serverMute: boolean; serverDeaf: boolean; video: boolean; streaming: boolean; joinedAt: number;
}
export interface Invite {
  code: string; serverId: string; channelId: string | null; creator: PublicUser; maxUses: number; uses: number; expiresAt: string | null; createdAt: string;
}
export interface InvitePreview {
  code: string; expiresAt: string | null;
  server: { id: string; name: string; iconUrl: string | null; bannerUrl: string | null; description: string; memberCount: number; onlineCount: number };
  inviter: PublicUser | null; joined: boolean;
}
export interface AuditEntry {
  id: string; action: string; actor: PublicUser | null; targetId: string | null; targetName: string | null; changes: Record<string, unknown> | null; reason: string | null; createdAt: string;
}
export interface Report {
  id: string; reporter: PublicUser | null; target: PublicUser | null; reason: string; details: string; excerpt: string; channelId: string | null; messageId: string | null; status: 'open' | 'resolved' | 'dismissed'; createdAt: string;
}
export interface SessionInfo { id: string; device: string; ip: string; createdAt: string; lastUsedAt: string; current: boolean }
export interface ServerInfo {
  name: string; version: string; registration: 'open' | 'code' | 'closed'; emailEnabled: boolean; emailRequired: boolean;
  voiceEnabled: boolean; gifsEnabled: boolean; maxUploadBytes: number; gifProvider: string | null;
}
export interface ReadyPayload {
  user: SelfUser; relations: Relation[]; servers: Server[]; dms: Channel[]; readStates: ReadState[]; notify: NotifySetting[];
  presences: Presence[]; voiceStates: VoiceState[]; calls: CallInfo[];
}
export interface CallInfo { channelId: string; startedBy: string; ringing: string[]; startedAt: number; video: boolean }

/** Server to client events. */
export interface Scheduled { id: string; channelId: string; content: string; files: number; sendAt: string; error: string | null }
/** `message` is null when you can no longer read where it was posted. */
export interface Saved { messageId: string; message: Message | null; remindAt: string | null; due: boolean; createdAt: string }
export interface Later { scheduled: Scheduled[]; saved: Saved[] }

export interface ServerEvents {
  /** Your scheduled or saved messages changed. */
  'later': (p: { reminders: Message[]; failed: string | null }) => void;
  ready: (p: ReadyPayload) => void;
  'session:revoked': () => void;
  'user:self': (u: SelfUser) => void;
  'user:update': (u: PublicUser) => void;
  'presence': (p: Presence) => void;
  'relation:set': (r: Relation) => void;
  'relation:remove': (p: { userId: string }) => void;
  'server:set': (s: Server) => void;
  'server:remove': (p: { serverId: string }) => void;
  'member:set': (m: Member) => void;
  'member:remove': (p: { serverId: string; userId: string }) => void;
  'channel:set': (c: Channel) => void;
  'channel:remove': (p: { channelId: string; serverId: string | null }) => void;
  'message:new': (m: Message) => void;
  'message:edit': (m: Message) => void;
  'message:delete': (p: { channelId: string; ids: string[] }) => void;
  'message:embeds': (p: { channelId: string; id: string; embeds: Embed[] }) => void;
  'message:pin': (p: { channelId: string; id: string; pinned: boolean }) => void;
  'reaction:add': (p: { channelId: string; messageId: string; emoji: string; userId: string }) => void;
  'reaction:remove': (p: { channelId: string; messageId: string; emoji: string; userId: string }) => void;
  'typing': (p: { channelId: string; userId: string }) => void;
  'read': (p: ReadState) => void;
  'notify:set': (p: NotifySetting) => void;
  'voice:state': (p: VoiceState) => void;
  'voice:leave': (p: { userId: string; channelId: string; serverId: string | null }) => void;
  'voice:force': (p: { channelId: string | null; reason: string }) => void;
  'call:set': (p: CallInfo) => void;
  'call:end': (p: { channelId: string }) => void;
  'soundboard': (p: { channelId: string; soundId: string; userId: string; url: string }) => void;
}
export type Ack<T = unknown> = (r: { ok: true; data: T } | { ok: false; error: string }) => void;
/** Client to server events. Everything else goes through REST. */
export interface ClientEvents {
  'typing': (p: { channelId: string }) => void;
  'presence:set': (p: { status?: StatusChoice; activity?: Activity | null; afk?: boolean }) => void;
  'voice:update': (p: { selfMute: boolean; selfDeaf: boolean; video: boolean; streaming: boolean }) => void;
  'voice:leave': () => void;
  'call:decline': (p: { channelId: string }) => void;
  'soundboard:play': (p: { soundId: string }, ack: Ack) => void;
  'ping:rtt': (ack: () => void) => void;
}
