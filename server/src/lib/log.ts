type Level = 'info' | 'warn' | 'error';
const write = (level: Level, msg: string, data?: Record<string, unknown>) => {
  if (process.env.LOG_SILENT && level !== 'error') return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
  (level === 'error' ? process.stderr : process.stdout).write(line + '\n');
};
/** Structured logs. Never pass tokens, passwords or message content in `data`. */
export const log = {
  info: (m: string, d?: Record<string, unknown>) => write('info', m, d),
  warn: (m: string, d?: Record<string, unknown>) => write('warn', m, d),
  error: (m: string, d?: Record<string, unknown>) => write('error', m, d),
};
