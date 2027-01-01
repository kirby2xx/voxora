import type { Embed } from '@voxora/shared';
import { config } from '../config.js';
import { db } from '../db.js';
import { readLimited, safeFetch } from '../lib/safeFetch.js';
import { io, room } from '../realtime/hub.js';
import { proxied } from '../routes/files.js';

const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e: string) => {
  if (e[0] !== '#') return ENT[e.toLowerCase()] ?? m;
  const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : Number(e.slice(1)); return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
}).replace(/\s+/g, ' ').trim();
export function readMeta(html: string) {
  const head = html.slice(0, 300_000), out: Record<string, string> = {};
  for (const t of head.match(/<meta\b[^>]{1,2000}>/gi) ?? []) {
    const k = t.match(/\b(?:property|name)\s*=\s*["']([^"']{1,60})["']/i)?.[1]?.toLowerCase(), v = t.match(/\bcontent\s*=\s*"([^"]*)"/i)?.[1] ?? t.match(/\bcontent\s*=\s*'([^']*)'/i)?.[1];
    if (k && v && !out[k]) out[k] = decode(v);
  }
  out.title = out['og:title'] ?? out['twitter:title'] ?? decode(head.match(/<title[^>]*>([^<]{1,500})/i)?.[1] ?? '');
  return out;
}
export function linksIn(content: string) {
  const plain = content.replace(/```[\s\S]*?```|`[^`]*`/g, ' ').replace(/<https?:[^>\s]+>/g, ' ');
  return [...new Set(plain.match(/https?:\/\/[^\s<>"'|)\]]{4,1000}/g) ?? [])].slice(0, 4);
}
async function preview(link: string): Promise<Embed | null> {
  const { res, url } = await safeFetch(link, 'text/html,image/*;q=0.9,video/mp4;q=0.8');
  const type = (res.headers.get('content-type') ?? '').toLowerCase();
  if (!res.ok) { await res.body?.cancel(); return null; }
  if (/^image\/(png|jpe?g|gif|webp|avif)/.test(type)) { await res.body?.cancel(); return { url: link, kind: 'image', imageUrl: proxied(url.href) }; }
  if (/^video\/(mp4|webm)/.test(type)) { await res.body?.cancel(); return { url: link, kind: 'video', imageUrl: proxied(url.href) }; }
  if (!type.includes('html')) { await res.body?.cancel(); return null; }
  const m = readMeta((await readLimited(res, 600_000)).data.toString('utf8'));
  if (!m.title) return null;
  let image: string | undefined; const src = m['og:image:secure_url'] ?? m['og:image'] ?? m['twitter:image'];
  if (src) try { const a = new URL(src, url); if (/^https?:$/.test(a.protocol)) image = proxied(a.href); } catch { /* unusable picture, leave it out */ }
  const gif = /(^|\.)(giphy|tenor)\.com$/.test(url.hostname) && image;
  return { url: link, kind: gif ? 'image' : 'link', title: m.title.slice(0, 200), description: (m['og:description'] ?? m.description ?? '').slice(0, 320) || undefined, siteName: (m['og:site_name'] ?? url.hostname.replace(/^www\./, '')).slice(0, 80),
    imageUrl: image, imageWidth: Number(m['og:image:width']) || undefined, imageHeight: Number(m['og:image:height']) || undefined };
}
/** Runs after the message is already delivered, so a slow site never delays chat. */
export async function addPreviews(id: string, channelId: string, content: string) {
  if (!config.LINK_PREVIEWS) return;
  const links = linksIn(content); if (!links.length) return;
  const embeds = (await Promise.all(links.map((l) => preview(l).catch(() => null)))).filter((e) => e !== null);
  if (!embeds.length) return;
  const n = await db.message.updateMany({ where: { id, content }, data: { embeds: embeds as object[] } });
  if (n.count) io.to(room.channel(channelId)).emit('message:embeds', { channelId, id, embeds });
}
