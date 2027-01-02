import { Router } from 'express';
import busboy from 'busboy';
import { createWriteStream } from 'node:fs';
import { mkdir, open, rm } from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable, Transform } from 'node:stream';
import { fileTypeFromTokenizer } from 'file-type';
import { fromFile } from 'strtok3';
import sharp from 'sharp';
import { z } from 'zod';
import { config } from '../config.js';
import { db } from '../db.js';
import { same, signUrl } from '../lib/crypto.js';
import { ApiError, bad, missing } from '../lib/errors.js';
import { newId, token } from '../lib/ids.js';
import { limit } from '../lib/limit.js';
import { readLimited, safeFetch } from '../lib/safeFetch.js';
import { storage } from '../lib/storage.js';
import { attachmentOut } from '../services/serialize.js';
import { auth } from '../services/sessions.js';

sharp.cache(false); sharp.concurrency(2);
const PIXELS = 50_000_000, STILL_PIXELS = 120_000_000, MOVING_PIXELS = 250_000_000;
/** Pictures are decoded and written out again, which strips metadata (including location) and anything hidden in the file. */
const PRESETS = {
  avatar: { w: 256, h: 256, fit: 'cover', max: 25 }, banner: { w: 1200, h: 480, fit: 'cover', max: 25 }, icon: { w: 256, h: 256, fit: 'cover', max: 25 },
  emoji: { w: 128, h: 128, fit: 'inside', max: 2 }, sound: { w: 0, h: 0, fit: 'cover', max: 2 },
} as const;
type Kind = keyof typeof PRESETS;
export const fileUrl = (k: Kind) => z.string().regex(new RegExp(`^/files/${k}/[A-Za-z0-9_-]{16,64}\\.[a-z0-9]{2,5}$`), 'Upload the file first.');
const IMAGE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/apng']);
/** Only these are ever shown in place. Everything else downloads, so an uploaded page can't run as one. */
const INLINE = new Set([...IMAGE, 'video/mp4', 'video/webm', 'video/quicktime', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/vnd.wave', 'audio/mp4', 'audio/x-m4a', 'audio/flac', 'audio/webm', 'audio/aac', 'audio/opus']);

async function receive(req: import('express').Request, maxBytes: number) {
  const tmpDir = path.join(config.dataDir, 'tmp'); await mkdir(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, token(12));
  let name = '', size = 0;
  const drop = () => discard(tmp);
  try {
    await new Promise<void>((ok, fail) => {
      let bb: busboy.Busboy, work: Promise<void> | null = null;
      try { bb = busboy({ headers: req.headers, defParamCharset: 'utf8', limits: { files: 1, fields: 4, fileSize: maxBytes, fieldSize: 200 } }); } catch { return fail(bad('Send the file as multipart form data.')); }
      bb.on('file', (_f, stream, info) => {
        name = info.filename || 'file';
        const count = new Transform({ transform(c, _e, cb) { size += c.length; cb(null, c); } });
        stream.on('limit', () => { fail(new ApiError(413, `That file is over the ${Math.round(maxBytes / 1048576)} MB limit.`, 'too_large')); });
        work = pipeline(stream, count, createWriteStream(tmp));
        work.catch(fail);
      });
      bb.on('close', () => (work ? work.then(ok, fail) : fail(bad('No file was sent.'))));
      bb.on('error', fail); req.on('aborted', () => fail(bad('Upload cancelled.')));
      req.pipe(bb);
    });
    if (!size) throw bad('That file is empty.');
  } catch (e) { req.unpipe(); req.resume(); await drop(); throw e; }
  const clean = path.basename(name.replace(/\\/g, '/')).replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').slice(-150) || 'file';
  return { tmp, size, name: clean, drop };
}
/** file-type's own file reader loads a package by name at run time, which a bundled server doesn't have. Importing the reader here packs it in. */
async function typeOf(file: string) { const t = await fromFile(file); try { return await fileTypeFromTokenizer(t); } finally { await t.close(); } }
/** Windows won't delete a file something still has open. A leftover is cleared at the next start, and must never fail an upload that worked. */
const discard = (file: string) => rm(file, { force: true, maxRetries: 4, retryDelay: 50 }).catch(() => {});
export const clearTemp = () => rm(path.join(config.dataDir, 'tmp'), { recursive: true, force: true }).catch(() => {});
async function looksLikeText(file: string) {
  const fh = await open(file); const b = Buffer.alloc(4096); const { bytesRead } = await fh.read(b, 0, 4096); await fh.close();
  const s = b.subarray(0, bytesRead); if (s.includes(0)) return false;
  try { new TextDecoder('utf-8', { fatal: true }).decode(s.subarray(0, Math.max(0, bytesRead - 4))); return true; } catch { return false; }
}

export const fileRoutes = Router();
const r = fileRoutes;
r.post('/uploads/attachment', auth, limit('upload', 60, 300), async (req, res) => {
  const f = await receive(req, config.maxUploadBytes);
  try {
    // The type comes from the file's own bytes, never from what the uploader claims.
    const t = await typeOf(f.tmp);
    let type = t?.mime as string ?? ((await looksLikeText(f.tmp)) ? 'text/plain' : 'application/octet-stream');
    let width: number | null = null, height: number | null = null;
    if (IMAGE.has(type)) {
      const m = await sharp(f.tmp, { limitInputPixels: PIXELS }).metadata().catch(() => null);
      if (m?.width && m.height) { const flip = (m.orientation ?? 1) >= 5; width = flip ? m.height : m.width; height = flip ? m.width : m.pageHeight ?? m.height; }
      else type = 'application/octet-stream';
      // Strip location and camera data from photos. Lossless formats are left alone.
      if (type === 'image/jpeg' && m?.exif) { const out = f.tmp + 'x'; await sharp(f.tmp, { limitInputPixels: PIXELS }).rotate().jpeg({ quality: 92 }).toFile(out); await discard(f.tmp); f.tmp = out; f.size = (await open(out).then(async (h) => { const s = (await h.stat()).size; await h.close(); return s; })); }
    }
    const key = `attachment/${token(24)}${t ? '.' + t.ext.replace(/[^a-z0-9]/g, '').slice(0, 8) : ''}`;
    await storage.put(key, f.tmp, type);
    const spoiler = /^SPOILER_/.test(f.name);
    const a = await db.attachment.create({ data: { id: newId(), uploaderId: req.userId, key, filename: f.name.replace(/^SPOILER_/, ''), contentType: type, size: f.size, width, height, spoiler } });
    res.status(201).json(attachmentOut(a));
  } finally { await f.drop(); await discard(f.tmp); }
});
r.post('/uploads/:kind', auth, limit('upload', 60, 300), async (req, res) => {
  const kind = String(req.params.kind) as Kind;
  if (!Object.hasOwn(PRESETS, kind)) throw missing('That upload type');
  const p = PRESETS[kind], f = await receive(req, p.max * 1048576);
  const out = f.tmp + '.out';
  try {
    const t = await typeOf(f.tmp);
    if (kind === 'sound') {
      if (!t || !/^audio\/|^video\/(ogg|webm|mp4)$/.test(t.mime)) throw bad('Use an MP3, OGG, WAV or M4A file.');
      const key = `sound/${token(24)}.${t.ext.replace(/[^a-z0-9]/g, '').slice(0, 5)}`;
      await storage.put(key, f.tmp, t.mime); res.status(201).json({ url: `/files/${key}`, animated: false }); return;
    }
    if (t && /^image\/hei[cf]/.test(t.mime)) throw bad('That’s an iPhone HEIC photo. Save it as a JPEG or PNG first.');
    if (!t || !IMAGE.has(t.mime)) throw bad('Use a PNG, JPEG, GIF, WebP or AVIF image.');
    // Reading the size doesn't decode the picture, so the limit is applied after it.
    const meta = await sharp(f.tmp, { limitInputPixels: false }).metadata().catch(() => { throw bad('That image couldn’t be read.'); });
    const area = (meta.width ?? 0) * (meta.pageHeight ?? meta.height ?? 0), pages = meta.pages ?? 1;
    if (!area) throw bad('That image couldn’t be read.');
    if (area > STILL_PIXELS) throw bad(`That picture is ${Math.round(area / 1e6)} megapixels. Use one under ${STILL_PIXELS / 1e6}.`);
    // A long animation keeps its first part instead of being turned away, and animated banners are stored smaller so they load quickly.
    const frames = Math.max(1, Math.min(pages, 300, Math.floor(MOVING_PIXELS / area))), animated = frames > 1, k = animated && kind === 'banner' ? 0.6 : 1;
    await sharp(f.tmp, { ...(animated && { pages: frames }), limitInputPixels: Math.max(STILL_PIXELS, MOVING_PIXELS) }).rotate().resize(p.w * k, p.h * k, { fit: p.fit, withoutEnlargement: p.fit === 'inside' }).webp({ quality: 86, effort: 3 }).toFile(out)
      .catch(() => { throw bad('That image is too large or damaged.'); });
    const key = `${kind}/${token(24)}.webp`;
    await storage.put(key, out, 'image/webp'); res.status(201).json({ url: `/files/${key}`, animated, shortened: animated && frames < pages });
  } finally { await f.drop(); await discard(out); }
});

const protect = (res: import('express').Response) => {
  res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('content-security-policy', "default-src 'none'; sandbox"); res.setHeader('cross-origin-resource-policy', 'cross-origin');
};
/** Links are long random names and only appear in messages people can already read. */
r.get('/files/:kind/:name', async (req, res) => {
  const key = `${req.params.kind}/${req.params.name}`;
  let type = 'application/octet-stream', filename: string | undefined;
  if (req.params.kind === 'attachment') {
    const a = await db.attachment.findUnique({ where: { key } });
    if (!a) throw missing('That file');
    type = a.contentType; filename = a.filename;
  } else type = key.endsWith('.webp') ? 'image/webp' : ({ mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', aac: 'audio/aac', opus: 'audio/ogg' } as Record<string, string>)[key.split('.').pop()!] ?? 'audio/mpeg';
  const f = await storage.get(key, req.headers.range);
  if (!f) throw missing('That file');
  protect(res);
  const inline = INLINE.has(type) && req.query.download === undefined;
  res.setHeader('content-type', INLINE.has(type) ? type : type === 'text/plain' ? 'text/plain; charset=utf-8' : 'application/octet-stream');
  res.setHeader('content-disposition', `${inline ? 'inline' : 'attachment'}${filename ? `; filename*=UTF-8''${encodeURIComponent(filename)}` : ''}`);
  res.setHeader('cache-control', 'private, max-age=31536000, immutable'); res.setHeader('accept-ranges', 'bytes'); res.setHeader('content-length', f.size);
  if (f.range) { res.status(206); res.setHeader('content-range', `bytes ${f.range.start}-${f.range.end}/${f.range.total}`); }
  await pipeline(f.stream, res).catch(() => {});
});

export const proxied = (url: string) => `/media?u=${encodeURIComponent(url)}&s=${signUrl(url)}`;
/** Pictures in link previews and GIFs load through here, so the site never sees a reader's address. Only links this server signed are fetched. */
r.get('/media', async (req, res) => {
  const u = String(req.query.u ?? ''), s = String(req.query.s ?? '');
  if (!same(signUrl(u), s)) throw new ApiError(403, 'Bad signature.');
  const got = await safeFetch(u, 'image/*,video/mp4,video/webm').catch(() => { throw missing('That picture'); });
  const type = (got.res.headers.get('content-type') ?? '').split(';')[0]!.trim();
  if (!got.res.ok || !(IMAGE.has(type) || type === 'video/mp4' || type === 'video/webm')) { await got.res.body?.cancel(); throw missing('That picture'); }
  const { data, truncated } = await readLimited(got.res, 20 * 1048576);
  if (truncated) throw new ApiError(413, 'That picture is too large to preview.');
  protect(res); res.setHeader('content-type', type); res.setHeader('cache-control', 'private, max-age=604800'); res.setHeader('content-length', data.length);
  await pipeline(Readable.from([data]), res).catch(() => {});
});
/** Uploads that were never sent are removed after a day. */
export async function sweepUploads() {
  const kept = (await db.scheduledMessage.findMany({ where: { attachmentIds: { isEmpty: false } }, select: { attachmentIds: true } })).flatMap((s) => s.attachmentIds);
  const old = await db.attachment.findMany({ where: { id: { notIn: kept }, messageId: null, createdAt: { lt: new Date(Date.now() - 86400_000) } }, take: 500 });
  for (const a of old) await storage.del(a.key).catch(() => {});
  if (old.length) await db.attachment.deleteMany({ where: { id: { in: old.map((a) => a.id) } } });
}
