import { lookup } from 'node:dns';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';
import { Agent, fetch, type Response } from 'undici';

/** True only for ordinary internet addresses. Blocks loopback, LAN, link-local and cloud metadata ranges. */
export function isPublicIp(ip: string) {
  try {
    let a = ipaddr.parse(ip);
    if (a.kind() === 'ipv6' && (a as ipaddr.IPv6).isIPv4MappedAddress()) a = (a as ipaddr.IPv6).toIPv4Address();
    return a.range() === 'unicast';
  } catch { return false; }
}
// The check runs inside the connection's own lookup, so a name can't resolve to one address for the check and another for the request.
const agent = new Agent({
  connectTimeout: 5000, headersTimeout: 8000, bodyTimeout: 8000,
  connect: {
    lookup: (host, opts, cb) => lookup(host, { ...opts, all: true }, (err, list) => {
      const ok = (list ?? []).filter((a) => isPublicIp(a.address));
      if (err || !ok.length) return cb(err ?? Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }), '', 4);
      if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: typeof ok) => void)(null, ok); else cb(null, ok[0]!.address, ok[0]!.family);
    }),
  },
});
/** Fetch a link a user posted without letting it reach this server's own network. */
export async function safeFetch(raw: string, accept: string): Promise<{ res: Response; url: URL }> {
  let url = new URL(raw);
  for (let i = 0; i < 4; i++) {
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('unsupported url');
    if (url.port && !['80', '443'].includes(url.port)) throw new Error('unsupported port');
    if (isIP(host) && !isPublicIp(host)) throw new Error('blocked address');
    const res = await fetch(url, { dispatcher: agent, redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { accept, 'user-agent': 'VoxoraBot/1.0 (link preview)' } });
    if (res.status < 300 || res.status >= 400) return { res, url };
    const to = res.headers.get('location');
    await res.body?.cancel();
    if (!to) throw new Error('bad redirect');
    url = new URL(to, url);
  }
  throw new Error('too many redirects');
}
export async function readLimited(res: Response, max: number) {
  const parts: Uint8Array[] = []; let n = 0;
  for await (const c of res.body ?? []) { n += (c as Uint8Array).length; parts.push(c as Uint8Array); if (n > max) break; }
  return { data: Buffer.concat(parts).subarray(0, max), truncated: n > max };
}
