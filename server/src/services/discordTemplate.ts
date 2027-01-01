import { ALL_PERMISSIONS, CHANNEL_PERMISSIONS, LIMITS, P } from '@voxora/shared';
import { z } from 'zod';
import { ApiError } from '../lib/errors.js';
import { newId } from '../lib/ids.js';
import { readLimited, safeFetch } from '../lib/safeFetch.js';

/** Discord permission bit -> what it allows here. Discord uses one permission for both webcam and screen sharing. Anything not listed has no equivalent. */
const BITS: [number, bigint][] = [
  [0, P.CREATE_INVITE], [1, P.KICK_MEMBERS], [2, P.BAN_MEMBERS], [3, P.ADMINISTRATOR], [4, P.MANAGE_CHANNELS], [5, P.MANAGE_SERVER], [6, P.ADD_REACTIONS], [7, P.VIEW_AUDIT_LOG], [9, P.STREAM | P.VIDEO], [10, P.VIEW_CHANNEL],
  [11, P.SEND_MESSAGES], [13, P.MANAGE_MESSAGES], [14, P.EMBED_LINKS], [15, P.ATTACH_FILES], [16, P.READ_HISTORY], [17, P.MENTION_EVERYONE], [20, P.CONNECT], [21, P.SPEAK], [22, P.MUTE_MEMBERS], [23, P.DEAFEN_MEMBERS], [24, P.MOVE_MEMBERS],
  [26, P.CHANGE_NICKNAME], [27, P.MANAGE_NICKNAMES], [28, P.MANAGE_ROLES], [30, P.MANAGE_EXPRESSIONS], [40, P.TIMEOUT_MEMBERS], [42, P.USE_SOUNDBOARD],
];
export const fromDiscord = (v: string) => { const d = BigInt(v); return BITS.reduce((a, [b, p]) => (d & (1n << BigInt(b)) ? a | p : a), 0n) & ALL_PERMISSIONS; };
const CHANNEL_MASK = CHANNEL_PERMISSIONS.reduce((a, p) => a | P[p], 0n);
/** text, voice, category, announcement, stage, forum, media */
const TYPES: Record<number, 'text' | 'voice' | 'category'> = { 0: 'text', 2: 'voice', 4: 'category', 5: 'text', 13: 'voice', 15: 'text', 16: 'text' };
const CHANGED: Record<number, string> = { 5: 'announcement', 13: 'stage', 15: 'forum', 16: 'media' };

const id = z.union([z.number(), z.string()]).transform(String), bits = z.union([z.string().regex(/^\d{1,30}$/), z.number().int().min(0)]).transform(String).catch('0'), text = z.string().nullish().transform((s) => s ?? '');
const schema = z.object({
  name: text, description: text,
  serialized_source_guild: z.object({
    name: text, description: text,
    roles: z.array(z.object({ id, name: text, permissions: bits, color: z.number().nullish(), hoist: z.boolean().nullish(), mentionable: z.boolean().nullish() })).max(600),
    channels: z.array(z.object({ id, type: z.number(), name: text, topic: text, position: z.number().nullish(), bitrate: z.number().nullish(), user_limit: z.number().nullish(), rate_limit_per_user: z.number().nullish(), parent_id: id.nullish(),
      permission_overwrites: z.array(z.object({ id, type: z.union([z.number(), z.string()]).nullish(), allow: bits, deny: bits })).nullish() })).max(1000),
  }),
});
export const templateCode = (v: string) => v.trim().match(/^(?:(?:https?:\/\/)?(?:www\.)?(?:discord\.new\/|(?:ptb\.|canary\.)?discord(?:app)?\.com\/template\/))?([A-Za-z0-9]{2,32})\/?(?:\?.*)?$/i)?.[1] ?? null;

const cut = (s: string, n: number) => [...s.trim()].slice(0, n).join('').slice(0, n).replace(/[\ud800-\udbff]$/, '');
const num = (v: number | null | undefined, lo: number, hi: number, d: number) => Math.min(hi, Math.max(lo, Math.round(v ?? d)));
/** Turns Discord's snapshot into rows for a new server, and lists anything that couldn't come across exactly. */
export function convertTemplate(raw: unknown) {
  const r = schema.safeParse(raw); if (!r.success) throw new ApiError(422, 'Discord sent that template in a form Voxora doesn’t recognise.', 'bad_template');
  const g = r.data.serialized_source_guild, notes: string[] = [], roleIds = new Map<string, string>(), channelIds = new Map<string, string>();
  const every = g.roles.find((x) => x.id === '0') ?? g.roles.find((x) => x.name === '@everyone'); let rest = g.roles.filter((x) => x !== every);
  if (rest.length > LIMITS.rolesPerServer - 1) { notes.push(`Only the top ${LIMITS.rolesPerServer - 1} of ${rest.length} roles were kept.`); rest = rest.slice(-(LIMITS.rolesPerServer - 1)); }
  const roles = [{ id: newId(), name: 'everyone', isDefault: true, position: 0, color: null as string | null, hoist: false, mentionable: false, permissions: every ? fromDiscord(every.permissions) : 0n },
    // Discord lists roles from lowest to highest.
    ...rest.map((x, i) => ({ id: newId(), name: cut(x.name, 40) || 'role', isDefault: false, position: i + 1, color: x.color ? `#${(x.color & 0xffffff).toString(16).padStart(6, '0')}` : null, hoist: !!x.hoist, mentionable: !!x.mentionable, permissions: fromDiscord(x.permissions) }))];
  if (every) roleIds.set(every.id, roles[0]!.id); rest.forEach((x, i) => roleIds.set(x.id, roles[i + 1]!.id));

  const known = g.channels.filter((c) => TYPES[c.type]), skipped = g.channels.length - known.length; if (skipped) notes.push(`${skipped} unsupported channel${skipped > 1 ? 's were' : ' was'} left out.`);
  let list = [...known].sort((a, b) => Number(b.type === 4) - Number(a.type === 4) || (a.position ?? 0) - (b.position ?? 0));
  if (list.length > LIMITS.channelsPerServer) { notes.push(`Only ${LIMITS.channelsPerServer} of ${list.length} channels were kept.`); list = list.slice(0, LIMITS.channelsPerServer); }
  for (const c of list) channelIds.set(c.id, newId()); const cats = new Set(list.filter((c) => c.type === 4).map((c) => c.id)), next = new Map<string, number>();
  const overwrites: { channelId: string; targetType: string; targetId: string; allow: bigint; deny: bigint }[] = [];
  const channels = list.map((c) => {
    const type = TYPES[c.type]!, parent = type !== 'category' && c.parent_id && cats.has(c.parent_id) ? channelIds.get(c.parent_id)! : null, key = `${parent}:${type}`, position = next.get(key) ?? 0; next.set(key, position + 1); const cid = channelIds.get(c.id)!;
    for (const o of c.permission_overwrites ?? []) { const target = roleIds.get(o.id), allow = fromDiscord(o.allow) & CHANNEL_MASK, deny = fromDiscord(o.deny) & CHANNEL_MASK & ~allow; if (target && (allow || deny) && !overwrites.some((x) => x.channelId === cid && x.targetId === target)) overwrites.push({ channelId: cid, targetType: 'role', targetId: target, allow, deny }); }
    const name = type === 'text' ? cut(c.name.trim().toLowerCase().replace(/\s+/g, '-').replace(/[#@:`]/g, ''), LIMITS.channelName) || 'channel' : cut(c.name, LIMITS.channelName) || 'Channel';
    return { id: cid, type, name, topic: type === 'text' ? cut(c.topic, LIMITS.topic) : '', parentId: parent, position, slowmode: num(c.rate_limit_per_user, 0, 21600, 0), bitrate: num(c.bitrate, 16000, 320000, 64000), userLimit: type === 'voice' ? num(c.user_limit, 0, 99, 0) : 0 };
  });
  for (const [t, label] of Object.entries(CHANGED)) { const n = list.filter((c) => c.type === +t).length; if (n) notes.push(`${n} ${label} channel${n > 1 ? 's' : ''} became ${n > 1 ? '' : 'a '}normal ${TYPES[+t]} channel${n > 1 ? 's' : ''}.`); }
  return { name: cut(g.name || r.data.name, LIMITS.serverName) || 'Imported server', description: cut(g.description || r.data.description, 200), roles, channels, overwrites, notes };
}
export type Converted = ReturnType<typeof convertTemplate>;
/** The one place that talks to Discord. Held in an object so tests can stand in for it. */
export const discord = { async load(code: string) { const { res } = await safeFetch(`https://discord.com/api/v10/guilds/templates/${code}`, 'application/json'); return { status: res.status, ...(await readLimited(res, 4_000_000)) }; } };
export async function fetchTemplate(link: string): Promise<Converted> {
  const code = templateCode(link); if (!code) throw new ApiError(400, 'That isn’t a Discord template link. It looks like https://discord.new/abc123.', 'invalid');
  const { status, data, truncated } = await discord.load(code).catch(() => { throw new ApiError(502, 'Couldn’t reach Discord. Check the connection and try again.', 'discord'); });
  if (status === 404) throw new ApiError(404, 'Discord doesn’t know that template. Check the link, or make a new one in Discord.', 'discord');
  if (status === 429) throw new ApiError(429, 'Discord is busy. Wait a minute and try again.', 'discord');
  if (status !== 200 || truncated) throw new ApiError(502, 'Discord wouldn’t share that template right now.', 'discord');
  let j: unknown; try { j = JSON.parse(data.toString('utf8')); } catch { throw new ApiError(502, 'Discord’s answer couldn’t be read.', 'discord'); } return convertTemplate(j);
}
