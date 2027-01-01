import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { app, safeStorage, utilityProcess, type UtilityProcess } from 'electron';
import type { HostAddress, HostStatus } from './api';
import { log, readJson, writeJson } from './store';

/**
 * Runs a complete Voxora server on this PC: PostgreSQL for data, LiveKit for voice, and the same backend that Docker hosting uses.
 * The database only listens on this PC and has its own random password. Friends reach the backend and voice ports.
 */
export const PORT = 4000, VOICE = 7880; const WIN = process.platform === 'win32', EXE = WIN ? '.exe' : '';
const source = () => (app.isPackaged ? path.join(process.resourcesPath, 'host') : path.join(__dirname, '../../host', process.platform));
const root = () => path.join(app.getPath('userData'), 'host'), at = (...p: string[]) => path.join(root(), ...p);
const run = (file: string, args: string[], ms = 90_000) => new Promise<void>((ok, no) => { const c = spawn(file, args, { windowsHide: true, stdio: 'ignore' }), t = setTimeout(() => { c.kill(); no(new Error(`${path.basename(file)} took too long`)); }, ms); c.on('error', (e) => { clearTimeout(t); no(e); }); c.on('exit', (code) => { clearTimeout(t); if (code) no(new Error(`${path.basename(file)} stopped with code ${code}`)); else ok(); }); });
const busy = (port: number) => new Promise<boolean>((ok) => { const s = connect({ port, host: '127.0.0.1' }); s.setTimeout(800, () => { s.destroy(); ok(false); }); s.on('connect', () => { s.destroy(); ok(true); }); s.on('error', () => ok(false)); });
const freePort = () => new Promise<number>((ok, no) => { const s = createServer(); s.on('error', no); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
const until = async (f: () => Promise<boolean>, ms: number) => { for (const t = Date.now(); Date.now() - t < ms; await new Promise((r) => setTimeout(r, 300))) if (await f()) return true; return false; };

interface Secrets { db: string; app: string; voice: string }
/** Made once per PC and encrypted by Windows. */
function secrets(): Secrets {
  const f = at('secrets'), can = safeStorage.isEncryptionAvailable();
  if (existsSync(f)) { const b = readFileSync(f); return JSON.parse(b[0] === 123 ? b.toString('utf8') : safeStorage.decryptString(b)) as Secrets; }
  const r = () => randomBytes(32).toString('hex'), s = { db: r(), app: r(), voice: r() }, j = JSON.stringify(s); writeFileSync(f, can ? safeStorage.encryptString(j) : j, { mode: 0o600 }); return s;
}
export function addresses(nets = networkInterfaces()): HostAddress[] {
  const out: HostAddress[] = [];
  for (const [name, list] of Object.entries(nets)) for (const i of list ?? []) {
    if (i.family !== 'IPv4' || i.internal || i.address.startsWith('169.254.')) continue; const [a, b] = i.address.split('.').map(Number) as [number, number];
    if (a === 100 && b >= 64 && b < 128) out.unshift({ url: `http://${i.address}:${PORT}`, kind: 'tailscale' }); else if (!/vEthernet|WSL|VirtualBox|VMware|docker/i.test(name)) out.push({ url: `http://${i.address}:${PORT}`, kind: 'home' });
  }
  return out;
}

export function createHost(emit: (s: HostStatus) => void) {
  const prefs = () => readJson('host.json', { auto: false, signups: true });
  let state: HostStatus['state'] = 'off', message = '', backend: UtilityProcess | null = null, voice: ChildProcess | null = null, dbUp = false, work: Promise<unknown> = Promise.resolve();
  const status = (): HostStatus => ({ available: existsSync(path.join(source(), 'server', 'index.mjs')), state, message, addresses: addresses(), ...prefs() });
  const set = (s: HostStatus['state'], m = '') => { state = s; message = m; emit(status()); };
  const pgBin = (n: string) => at('bin', 'pg', 'bin', n + EXE), livekit = () => at('bin', 'livekit-server' + EXE);
  /** Programs run from a copy in the data folder, so an app update can replace its own files while nothing is locked. */
  function unpack() {
    const v = `${app.getVersion()}`, mark = at('bin', 'version'); if (existsSync(mark) && readFileSync(mark, 'utf8') === v) return;
    rmSync(at('bin'), { recursive: true, force: true }); rmSync(at('bin.new'), { recursive: true, force: true }); cpSync(path.join(source(), 'bin'), at('bin.new'), { recursive: true }); writeFileSync(path.join(at('bin.new'), 'version'), v); renameSync(at('bin.new'), at('bin'));
  }
  async function stopDb() { if (existsSync(at('pg', 'postmaster.pid')) && existsSync(pgBin('pg_ctl'))) await run(pgBin('pg_ctl'), ['stop', '-D', at('pg'), '-m', 'fast', '-w', '-t', '20'], 25_000).catch((e) => log(`host: ${e.message}`)); dbUp = false; }
  /** After a crash or power cut, the last voice process may still hold its port. */
  async function clearVoice() {
    const f = at('voice.pid'); if (!existsSync(f)) return; const pid = Number(readFileSync(f, 'utf8')); rmSync(f, { force: true }); if (!(pid > 0)) return;
    const mine = await new Promise<boolean>((ok) => (WIN ? execFile(`${process.env.SystemRoot}\\System32\\tasklist.exe`, ['/fi', `PID eq ${pid}`, '/fo', 'csv', '/nh'], { windowsHide: true }, (e, o) => ok(!e && /livekit-server/i.test(o))) : ok(existsSync(`/proc/${pid}/cmdline`) && readFileSync(`/proc/${pid}/cmdline`, 'utf8').includes('livekit-server'))));
    if (mine) { try { process.kill(pid); } catch { /* already gone */ } await new Promise((r) => setTimeout(r, 500)); }
  }
  async function begin() {
    if (state === 'running') return;
    if (!status().available) throw new Error('This copy of Voxora doesn’t include the hosting files. Install it from the release page.');
    mkdirSync(root(), { recursive: true }); set('starting', 'Getting ready'); await stopDb(); await clearVoice();
    for (const p of [PORT, VOICE]) if (await busy(p)) throw new Error(`Another program is using port ${p}. Close it, or another copy of Voxora, and try again.`);
    unpack(); const s = secrets();
    if (!existsSync(at('pg', 'PG_VERSION'))) {
      set('starting', 'Creating your database'); rmSync(at('pg'), { recursive: true, force: true }); const pw = at('pw.tmp'); writeFileSync(pw, s.db, { mode: 0o600 });
      try { await run(pgBin('initdb'), ['-D', at('pg'), '-U', 'voxora', `--pwfile=${pw}`, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C']); } finally { rmSync(pw, { force: true }); }
    }
    set('starting', 'Starting the database'); const dbPort = await freePort();
    await run(pgBin('pg_ctl'), ['start', '-D', at('pg'), '-w', '-t', '60', '-l', at('database.log'), '-o', `-p ${dbPort} -c listen_addresses=127.0.0.1 -c shared_buffers=32MB -c max_connections=40${WIN ? '' : " -c unix_socket_directories=''"}`], 70_000); dbUp = true;
    set('starting', 'Starting voice'); const out = openSync(at('voice.log'), 'w');
    voice = spawn(livekit(), [], { windowsHide: true, stdio: ['ignore', out, out], env: { ...process.env, LIVEKIT_KEYS: `voxora: ${s.voice}`, LIVEKIT_CONFIG: `port: ${VOICE}\nrtc:\n  tcp_port: 7881\n  udp_port: 7882\n  use_external_ip: false\nroom:\n  empty_timeout: 60\n  departure_timeout: 20\nlogging: { level: warn }` } });
    voice.on('error', (e) => log(`host voice: ${e.message}`)); voice.on('exit', (c) => { voice = null; if (state === 'running') void fail(`Voice stopped unexpectedly (${c}).`); }); if (voice.pid) writeFileSync(at('voice.pid'), String(voice.pid));
    set('starting', 'Starting Voxora');
    backend = utilityProcess.fork(path.join(source(), 'server', 'index.mjs'), [], { serviceName: 'Voxora server', cwd: root(), stdio: 'pipe', env: { ...process.env, VOXORA_ENV_FILE: at('none'), NODE_ENV: 'production', HOST: '0.0.0.0', PORT: String(PORT), DATABASE_URL: `postgresql://voxora:${s.db}@127.0.0.1:${dbPort}/postgres`, DATA_DIR: at('data'), APP_SECRET: s.app, REGISTRATION: prefs().signups ? 'open' : 'closed', LIVEKIT_PUBLIC_URL: `auto:${VOICE}`, LIVEKIT_INTERNAL_URL: `http://127.0.0.1:${VOICE}`, LIVEKIT_API_KEY: 'voxora', LIVEKIT_API_SECRET: s.voice } });
    const b = backend, note = (d: Buffer) => { for (const l of String(d).split('\n')) if (/"level":"(error|warn)"|Error/.test(l)) log(`host server: ${l.slice(0, 400)}`); }; b.stdout?.on('data', note); b.stderr?.on('data', note);
    b.on('exit', (c) => { if (backend === b) backend = null; if (state === 'running') void fail(`The server stopped unexpectedly (${c}).`); });
    if (!(await until(async () => { if (!backend) throw new Error('The server couldn’t start. Settings > Diagnostics > Open logs folder has the details.'); return fetch(`http://127.0.0.1:${PORT}/health/ready`).then(async (r) => r.ok && ((await r.json()) as { checks: { voice: { ok: boolean } } }).checks.voice.ok, () => false); }, 45_000))) throw new Error('The server took too long to start.');
    writeJson('host.json', { ...prefs(), auto: true }); set('running');
  }
  async function end() { const b = backend; backend = null; if (b) await new Promise<void>((ok) => { const t = setTimeout(ok, 4000); b.once('exit', () => { clearTimeout(t); ok(); }); if (!b.kill()) ok(); }); const v = voice; voice = null; v?.removeAllListeners('exit'); v?.kill(); rmSync(at('voice.pid'), { force: true }); if (dbUp) await stopDb(); }
  async function fail(m: string) { log(`host: ${m}`); set('error', m); await end(); }
  const queue = <T,>(f: () => Promise<T>) => { const p = work.then(f, f); work = p.catch(() => {}); return p; };
  const start = () => queue(async () => { try { await begin(); } catch (e) { await fail((e as Error).message); } return status(); });
  const stop = (remember: boolean) => queue(async () => { if (remember) writeJson('host.json', { ...prefs(), auto: false }); if (backend || voice || dbUp) { set('stopping'); await end(); } set('off'); return status(); });
  return { status, start, stop, folder: root, active: () => !!backend || !!voice || dbUp || state === 'starting', signups: async (v: boolean) => { writeJson('host.json', { ...prefs(), signups: v }); if (state === 'running') { await stop(false); return start(); } return status(); } };
}
