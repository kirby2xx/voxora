// Collects what "Host on this PC" needs into desktop/host/<platform>: PostgreSQL, LiveKit and the bundled backend.
// Usage: node scripts/host-files.mjs [win32|linux]. Set LIVEKIT_BINARY to use a LiveKit you built yourself.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
const os = process.argv[2] ?? 'win32', win = os === 'win32', out = path.resolve('host', os), tmp = mkdtempSync(path.join(tmpdir(), 'vx-host-')), root = path.resolve('..'), PG = '17.12.0-beta.19', LK = '1.14.1';
const req = createRequire(path.join(root, 'server/package.json')), ver = (p) => JSON.parse(readFileSync(path.join(root, 'node_modules', p, 'package.json'), 'utf8')).version;
const sh = (cmd, args, o = {}) => execFileSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' && cmd === 'npm', ...o });
/** npm checks each package against the registry's SHA-512 as it downloads. */
function pkg(name, version, to) { const [i] = JSON.parse(sh('npm', ['pack', `${name}@${version}`, '--json', '--pack-destination', tmp.replace(/\\/g, '/')])); mkdirSync(to, { recursive: true }); sh('tar', ['-xzf', i.filename, '-C', path.relative(tmp, to) || '.', '--strip-components', '1'], { cwd: tmp }); console.log(`${name} ${version}`); }
rmSync(out, { recursive: true, force: true }); mkdirSync(path.join(out, 'bin'), { recursive: true }); mkdirSync(path.join(out, 'server/node_modules'), { recursive: true });

const pg = path.join(tmp, 'pg'); pkg(`@embedded-postgres/${win ? 'windows' : os}-x64`, PG, pg);
for (const d of ['bin', 'lib', 'share']) cpSync(path.join(pg, 'native', d), path.join(out, 'bin/pg', d), { recursive: true, filter: (f) => !/wx\w*3212u|testplug|libcurl|[\\/]doc[\\/]|\.(pdb|h)$/i.test(f) });
if (!win) { for (const l of JSON.parse(readFileSync(path.join(pg, 'native/pg-symlinks.json'), 'utf8'))) { const s = l.source.replace(/^native\//, ''), t = path.join(out, 'bin/pg', l.target.replace(/^native\//, '')); if (!existsSync(t)) symlinkSync(path.relative(path.dirname(t), path.join(out, 'bin/pg', s)), t); } for (const f of readdirSync(path.join(out, 'bin/pg/bin'))) chmodSync(path.join(out, 'bin/pg/bin', f), 0o755); }
writeFileSync(path.join(out, 'bin/pg/LICENSE'), 'PostgreSQL is released under the PostgreSQL License: https://www.postgresql.org/about/licence/\n');

const lk = path.join(out, 'bin', `livekit-server${win ? '.exe' : ''}`);
if (process.env.LIVEKIT_BINARY) copyFileSync(process.env.LIVEKIT_BINARY, lk);
else {
  const base = `https://github.com/livekit/livekit/releases/download/v${LK}`, file = win ? `livekit_${LK}_windows_amd64.zip` : `livekit_${LK}_linux_amd64.tar.gz`, get = async (u) => { const r = await fetch(u); if (!r.ok) throw new Error(`${u}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const sums = (await get(`${base}/checksums.txt`)).toString(), data = await get(`${base}/${file}`), sum = createHash('sha256').update(data).digest('hex'); if (!sums.split('\n').some((l) => l.startsWith(sum) && l.includes(file))) throw new Error('LiveKit download does not match its checksum');
  const f = path.join(tmp, file), d = path.join(tmp, 'lk'); mkdirSync(d); writeFileSync(f, data); if (win) sh(path.join(process.env.SystemRoot, 'System32/tar.exe'), ['-xf', f, '-C', d]); // Windows' own tar reads zip files
  else sh('tar', ['-xzf', f, '-C', d]); const found = readdirSync(d, { recursive: true }).map(String).find((x) => /(^|[\\/])livekit(-server)?(\.exe)?$/.test(x)); if (!found) throw new Error(`No LiveKit program in the download: ${readdirSync(d, { recursive: true }).join(', ')}`); copyFileSync(path.join(d, found), lk);
}
if (!win) chmodSync(lk, 0o755); writeFileSync(path.join(out, 'bin/LIVEKIT-LICENSE'), 'LiveKit is released under the Apache License 2.0: https://github.com/livekit/livekit/blob/master/LICENSE\n'); console.log(`LiveKit ${process.env.LIVEKIT_BINARY ? 'from ' + process.env.LIVEKIT_BINARY : LK}`);

await build({ absWorkingDir: path.join(root, 'server'), entryPoints: ['src/index.ts'], outfile: path.join(out, 'server/index.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', minify: true, external: ['sharp', '@node-rs/argon2', 'pg-native'], logLevel: 'warning',
  banner: { js: "import{createRequire as __cr}from'node:module';import{fileURLToPath as __fu}from'node:url';import{dirname as __dn}from'node:path';const require=__cr(import.meta.url),__filename=__fu(import.meta.url),__dirname=__dn(__filename);" } });
cpSync(path.join(root, 'server/prisma'), path.join(out, 'server/prisma'), { recursive: true });
const mods = path.join(out, 'server/node_modules'), copy = (n) => cpSync(path.dirname(req.resolve(`${n}/package.json`)), path.join(mods, n), { recursive: true });
for (const n of ['detect-libc', 'semver']) copy(n); for (const n of ['sharp', '@img/colour', '@node-rs/argon2']) cpSync(path.join(root, 'node_modules', n), path.join(mods, n), { recursive: true });
pkg(win ? '@img/sharp-win32-x64' : '@img/sharp-linux-x64', ver('sharp'), path.join(mods, win ? '@img/sharp-win32-x64' : '@img/sharp-linux-x64')); if (!win) cpSync(path.join(root, 'node_modules/@img/sharp-libvips-linux-x64'), path.join(mods, '@img/sharp-libvips-linux-x64'), { recursive: true });
const ar = win ? '@node-rs/argon2-win32-x64-msvc' : '@node-rs/argon2-linux-x64-gnu'; pkg(ar, ver('@node-rs/argon2'), path.join(mods, ar));
rmSync(tmp, { recursive: true, force: true }); console.log(`Hosting files are in ${out}`);
