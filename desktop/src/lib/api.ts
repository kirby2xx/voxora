import type { ServerInfo } from '@voxora/shared';
export class HttpError extends Error { constructor(public status: number, message: string, public code = '') { super(message); } }
interface Tokens { accessToken: string; refreshToken: string; expiresIn: number }
let base = '', access = '', refreshToken: string | null = null, expires = 0, onSignedOut: () => void = () => {}, refreshing: Promise<boolean> | null = null;
export const serverUrl = () => base;
export const setServer = (u: string) => { base = u; access = ''; refreshToken = null; expires = 0; };
export const onAuthLost = (f: () => void) => { onSignedOut = f; };
/** Turn a stored path into a full address on the current server. */
export const file = (p: string | null | undefined) => (p ? (p.startsWith('/') ? base + p : p) : undefined);
const device = () => `Voxora for ${({ win32: 'Windows', linux: 'Linux', darwin: 'macOS' } as Record<string, string>)[window.voxora.platform] ?? 'desktop'}`;

export async function setTokens(t: Tokens | null) {
  access = t?.accessToken ?? ''; refreshToken = t?.refreshToken ?? null; expires = t ? Date.now() + t.expiresIn * 1000 : 0;
  await window.voxora.secrets.set(base, refreshToken);
}
export function normaliseServer(raw: string) {
  let v = raw.trim().replace(/\/+$/, ''); if (!v) throw new Error('Enter a server address.');
  if (!/^https?:\/\//i.test(v)) v = (/^(localhost|127\.|10\.|192\.168\.|100\.|172\.(1[6-9]|2\d|3[01])\.|\[)/.test(v) ? 'http://' : 'https://') + v;
  try { return new URL(v).origin; } catch { throw new Error('That doesn’t look like a server address.'); }
}
export async function probe(url: string): Promise<ServerInfo> {
  const r = await fetch(url + '/info', { signal: AbortSignal.timeout(8000) }).catch(() => null);
  const j = r?.ok ? ((await r.json().catch(() => null)) as ServerInfo | null) : null;
  if (!j?.version) throw new Error(r ? 'Something answered, but it isn’t a Voxora server.' : 'Couldn’t reach that server. Check the address and that it’s running.');
  return j;
}
/** Uses the saved session. Returns false when it has ended, and throws when the server can't be reached. */
export async function resume() { refreshToken = await window.voxora.secrets.get(base); return refreshToken ? renew() : false; }
function renew(): Promise<boolean> {
  return (refreshing ??= (async () => {
    try {
      const r = await fetch(base + '/api/auth/refresh', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ refreshToken }) });
      if (r.status === 401 || r.status === 400) { await setTokens(null); return false; }
      if (!r.ok) throw new HttpError(r.status, 'The server isn’t ready. Trying again shortly.');
      await setTokens((await r.json()) as Tokens); return true;
    } finally { refreshing = null; }
  })());
}
export async function freshToken() { if (refreshToken && Date.now() > expires - 60_000) await renew(); return access; }

async function call<T>(method: string, path: string, body?: unknown, retry = true): Promise<T> {
  if (refreshToken && Date.now() > expires - 20_000 && !(await renew())) { onSignedOut(); throw new HttpError(401, 'You’ve been signed out.'); }
  const form = body instanceof FormData;
  const r = await fetch(base + path, { method, headers: { ...(access && { authorization: `Bearer ${access}` }), ...(body !== undefined && !form && { 'content-type': 'application/json' }), 'x-voxora-device': device() }, body: form ? body : body === undefined ? undefined : JSON.stringify(body) })
    .catch(() => { throw new HttpError(0, 'Can’t reach the server. Check your connection.'); });
  if (r.status === 401 && access && retry) { if (await renew()) return call(method, path, body, false); onSignedOut(); }
  const j = (await r.json().catch(() => ({}))) as { error?: string; code?: string };
  if (!r.ok) throw new HttpError(r.status, j.error ?? 'Something went wrong. Try again.', j.code);
  return j as T;
}
export const api = {
  get: <T,>(p: string) => call<T>('GET', '/api' + p), post: <T = unknown,>(p: string, b: unknown = {}) => call<T>('POST', '/api' + p, b), put: <T = unknown,>(p: string, b: unknown = {}) => call<T>('PUT', '/api' + p, b),
  patch: <T = unknown,>(p: string, b: unknown) => call<T>('PATCH', '/api' + p, b), del: <T = unknown,>(p: string) => call<T>('DELETE', '/api' + p),
};
export async function uploadImage(kind: 'avatar' | 'banner' | 'icon' | 'emoji' | 'sound', f: File) { const d = new FormData(); d.append('file', f, f.name); return call<{ url: string; animated: boolean; shortened?: boolean }>('POST', `/uploads/${kind}`, d); }
/** Uses XMLHttpRequest because fetch can't report upload progress. */
export function uploadFile<T>(f: File, onProgress: (p: number) => void, signal: AbortSignal) {
  return freshToken().then((t) => new Promise<T>((ok, no) => {
    const x = new XMLHttpRequest(), d = new FormData(); d.append('file', f, f.name); x.open('POST', base + '/uploads/attachment'); x.setRequestHeader('authorization', `Bearer ${t}`); x.responseType = 'json';
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total); x.onload = () => (x.status < 300 ? ok(x.response as T) : no(new HttpError(x.status, x.response?.error ?? 'Upload failed.'))); x.onerror = () => no(new HttpError(0, 'Upload failed. Check your connection.')); x.onabort = () => no(new DOMException('Cancelled', 'AbortError'));
    signal.addEventListener('abort', () => x.abort()); x.send(d);
  }));
}
