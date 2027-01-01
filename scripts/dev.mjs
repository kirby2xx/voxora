// Runs the backend and the desktop app together. Needs PostgreSQL; see docs/DEVELOPMENT.md. Add --second for a second window with its own account.
import { spawn } from 'node:child_process';
const run = (args) => spawn('npm', ['run', ...args], { stdio: 'inherit', shell: process.platform === 'win32' });
const server = run(['dev', '-w', 'server']); let up = false;
for (let i = 0; i < 60 && !up; i++) { await new Promise((r) => setTimeout(r, 1000)); up = await fetch('http://127.0.0.1:4000/health').then((r) => r.ok, () => false); }
if (!up) { console.error('The backend did not start. Is PostgreSQL running?'); server.kill(); process.exit(1); }
const app = run(['dev', '-w', 'desktop', ...(process.argv.includes('--second') ? ['--', '--second'] : [])]); app.on('exit', () => { server.kill(); process.exit(); });
