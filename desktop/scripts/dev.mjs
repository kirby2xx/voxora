import { spawn } from 'node:child_process';
import { cpSync } from 'node:fs';
import { createServer } from 'vite';
import electronPath from 'electron';
import { electron } from './electron-build.mjs';
const vite = await createServer({ server: { port: 5173, strictPort: true, host: '127.0.0.1' } }); await vite.listen();
await electron(true); cpSync('build/assets', 'dist/assets', { recursive: true });
// Pass --second to open another window with its own account data, for testing with two people on one PC.
const open = (n) => spawn(electronPath, ['.'], { stdio: 'inherit', env: { ...process.env, VOXORA_DEV_URL: 'http://127.0.0.1:5173', ...(n && { VOXORA_USER_DATA: `${process.cwd()}/.dev-user-${n}` }) } });
const a = open(process.argv.includes('--second') ? 1 : 0); if (process.argv.includes('--second')) open(2);
a.on('exit', () => { void vite.close(); process.exit(); });
