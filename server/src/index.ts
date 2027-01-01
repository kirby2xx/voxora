import { start } from './app.js';
import { log } from './lib/log.js';
process.on('unhandledRejection', (e) => log.error('unhandled rejection', { error: (e as Error)?.message }));
const s = await start().catch((e) => { log.error('could not start', { error: e.message }); process.exit(1); });
let stopping = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) process.on(sig, () => { if (stopping) return; stopping = true; setTimeout(() => process.exit(0), 5000).unref(); void s.stop().finally(() => process.exit(0)); });
