import type { z } from 'zod';
export class ApiError extends Error {
  constructor(public status: number, message: string, public code = 'error', public extra?: Record<string, unknown>) { super(message); }
}
export const bad = (m: string, code?: string) => new ApiError(400, m, code ?? 'invalid');
export const denied = (m = 'You don’t have permission to do that.') => new ApiError(403, m, 'forbidden');
export const missing = (what = 'That') => new ApiError(404, `${what} doesn’t exist or isn’t visible to you.`, 'not_found');
export function parse<T extends z.ZodType>(schema: T, data: unknown): z.output<T> {
  const r = schema.safeParse(data ?? {});
  if (r.success) return r.data;
  const i = r.error.issues[0];
  throw new ApiError(400, i ? `${i.path.length ? i.path.join('.') + ': ' : ''}${i.message}` : 'Invalid request.', 'invalid');
}
