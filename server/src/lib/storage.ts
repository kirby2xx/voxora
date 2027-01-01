import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, rename, rm, stat, constants } from 'node:fs/promises';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, CreateBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { config } from '../config.js';

export interface StoredFile { stream: Readable; size: number; range?: { start: number; end: number; total: number } }
export interface Storage {
  init(): Promise<void>;
  put(key: string, file: string, type: string): Promise<void>;
  get(key: string, range?: string): Promise<StoredFile | null>;
  del(key: string): Promise<void>;
  check(): Promise<boolean>;
}
/** Keys are always made by the server: kind/random.ext. This is a second check, not the first. */
const KEY = /^[a-z]+\/[A-Za-z0-9_-]+(\.[a-z0-9]{1,8})?$/;
const safe = (key: string) => { if (!KEY.test(key)) throw new Error('bad storage key'); return key; };

export function parseRange(h: string | undefined, total: number) {
  const m = h?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return undefined;
  const start = m[1] ? Number(m[1]) : Math.max(0, total - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), total - 1) : total - 1;
  return start <= end && start < total ? { start, end, total } : undefined;
}

class LocalStorage implements Storage {
  private root = path.join(config.dataDir, 'files');
  private p(key: string) { return path.join(this.root, safe(key)); }
  async init() { await mkdir(this.root, { recursive: true }); }
  async put(key: string, file: string) {
    const to = this.p(key);
    await mkdir(path.dirname(to), { recursive: true });
    await rename(file, to).catch(async () => { await pipeline(createReadStream(file), createWriteStream(to)); });
  }
  async get(key: string, h?: string) {
    if (!KEY.test(key)) return null;
    const s = await stat(this.p(key)).catch(() => null);
    if (!s?.isFile()) return null;
    const range = parseRange(h, s.size);
    return { stream: createReadStream(this.p(key), range && { start: range.start, end: range.end }), size: range ? range.end - range.start + 1 : s.size, range };
  }
  async del(key: string) { await rm(this.p(key), { force: true }); }
  async check() { await access(this.root, constants.W_OK); return true; }
}

class S3Storage implements Storage {
  private s3 = new S3Client({
    endpoint: config.S3_ENDPOINT, region: config.S3_REGION, forcePathStyle: config.S3_FORCE_PATH_STYLE,
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: config.S3_ACCESS_KEY ? { accessKeyId: config.S3_ACCESS_KEY, secretAccessKey: config.S3_SECRET_KEY ?? '' } : undefined,
  });
  private Bucket = config.S3_BUCKET;
  async init() {
    await this.s3.send(new HeadBucketCommand({ Bucket: this.Bucket })).catch(() => this.s3.send(new CreateBucketCommand({ Bucket: this.Bucket })));
  }
  async put(key: string, file: string, ContentType: string) {
    await new Upload({ client: this.s3, params: { Bucket: this.Bucket, Key: safe(key), Body: createReadStream(file), ContentType } }).done();
  }
  async get(key: string, Range?: string) {
    if (!KEY.test(key)) return null;
    try {
      const r = await this.s3.send(new GetObjectCommand({ Bucket: this.Bucket, Key: key, Range: /^bytes=\d*-\d*$/.test(Range ?? '') ? Range : undefined }));
      const m = r.ContentRange?.match(/bytes (\d+)-(\d+)\/(\d+)/);
      return { stream: r.Body as Readable, size: Number(r.ContentLength ?? 0), range: m ? { start: +m[1]!, end: +m[2]!, total: +m[3]! } : undefined };
    } catch (e) {
      const s = (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
      if (s === 404 || s === 416) return null;
      throw e;
    }
  }
  async del(key: string) { await this.s3.send(new DeleteObjectCommand({ Bucket: this.Bucket, Key: safe(key) })); }
  async check() { await this.s3.send(new HeadBucketCommand({ Bucket: this.Bucket })); return true; }
}
export const storage: Storage = config.STORAGE_DRIVER === 's3' ? new S3Storage() : new LocalStorage();
/** Delete a stored file by its public path, ignoring anything that isn't ours. */
export const removeUrl = (url: string | null | undefined) => { if (url?.startsWith('/files/')) void storage.del(url.slice(7)).catch(() => {}); };
