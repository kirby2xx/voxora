import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';

const envFile = path.resolve(process.env.VOXORA_ENV_FILE ?? '.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

const bool = z.string().transform((v) => ['1', 'true', 'yes', 'on'].includes(v.toLowerCase()));
const opt = z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined));

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().default(4000),
  INSTANCE_NAME: z.string().default('Voxora'),
  DATABASE_URL: z.string().default('postgresql://voxora:voxora@localhost:5432/voxora'),
  REDIS_URL: opt,
  DATA_DIR: z.string().default('./data'),
  APP_SECRET: opt,
  TRUST_PROXY: z.coerce.number().default(0),
  ALLOWED_ORIGINS: z.string().default(''),
  REGISTRATION: z.enum(['open', 'code', 'closed']).default('open'),
  REGISTRATION_CODE: opt,
  SMTP_URL: opt,
  MAIL_FROM: z.string().default('Voxora <no-reply@localhost>'),
  REQUIRE_EMAIL_VERIFICATION: bool.default(false),
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  S3_ENDPOINT: opt,
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().default('voxora'),
  S3_ACCESS_KEY: opt,
  S3_SECRET_KEY: opt,
  S3_FORCE_PATH_STYLE: bool.default(true),
  MAX_UPLOAD_MB: z.coerce.number().min(1).max(4096).default(100),
  LIVEKIT_PUBLIC_URL: opt,
  LIVEKIT_INTERNAL_URL: opt,
  LIVEKIT_API_KEY: opt,
  LIVEKIT_API_SECRET: opt,
  GIPHY_API_KEY: opt,
  LINK_PREVIEWS: bool.default(true),
});

const env = schema.parse(process.env);
const dataDir = path.resolve(env.DATA_DIR);
mkdirSync(dataDir, { recursive: true });

/** In development a secret is created once and kept on disk. Production has to set one on purpose. */
function appSecret() {
  if (env.APP_SECRET) {
    if (env.APP_SECRET.length < 32) throw new Error('APP_SECRET must be at least 32 characters. Generate one with: openssl rand -hex 32');
    return env.APP_SECRET;
  }
  if (env.NODE_ENV === 'production') throw new Error('APP_SECRET is required in production. Generate one with: openssl rand -hex 32');
  const file = path.join(dataDir, 'dev-secret');
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 });
  return readFileSync(file, 'utf8').trim();
}
if (env.REGISTRATION === 'code' && !env.REGISTRATION_CODE) throw new Error('REGISTRATION=code needs REGISTRATION_CODE to be set.');
if (env.REQUIRE_EMAIL_VERIFICATION && !env.SMTP_URL) throw new Error('REQUIRE_EMAIL_VERIFICATION needs SMTP_URL to be set.');

export const config = {
  ...env,
  dataDir,
  secret: appSecret(),
  isProd: env.NODE_ENV === 'production',
  maxUploadBytes: env.MAX_UPLOAD_MB * 1024 * 1024,
  origins: ['app://voxora', ...env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)],
  voice: env.LIVEKIT_PUBLIC_URL && env.LIVEKIT_API_KEY && env.LIVEKIT_API_SECRET
    ? { url: env.LIVEKIT_PUBLIC_URL, internal: env.LIVEKIT_INTERNAL_URL ?? env.LIVEKIT_PUBLIC_URL.replace(/^ws/, 'http'), key: env.LIVEKIT_API_KEY, secret: env.LIVEKIT_API_SECRET }
    : null,
};
export const VERSION = '1.0.0';
