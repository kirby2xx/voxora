// Runs on Windows against an installed copy: does it start, and do the Windows-only parts answer?
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';
const app = spawn(process.argv[2], ['--remote-debugging-port=9333'], { stdio: 'ignore' }); let b;
for (let i = 0; i < 60 && !b; i++) { await new Promise((r) => setTimeout(r, 1000)); b = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null); }
try {
  assert.ok(b, 'the app started'); const p = b.contexts()[0].pages()[0]; await p.getByLabel('Server address').waitFor({ timeout: 30000 }); console.log('interface loaded from', p.url());
  const r = await p.evaluate(async () => { const v = window.voxora, secret = await v.secrets.set('https://check.example', 'token-for-check'); const back = await v.secrets.get('https://check.example'); await v.secrets.set('https://check.example', null); return { info: await v.system.info(), keys: await v.hotkeys.available(), processes: (await v.games.processes()).length, sources: (await v.capture.sources()).map((s) => s.kind), secret, back, update: await v.updates.status() }; });
  console.log(JSON.stringify(r, null, 2)); assert.ok(r.info.packaged); assert.ok(r.keys, 'global keys are available'); assert.ok(r.processes > 10, 'running programs are listed'); assert.ok(r.secret && r.back === 'token-for-check', 'Windows encrypts the saved sign-in'); assert.notEqual(r.update.state, 'unsupported', 'updates are on'); assert.ok(r.sources.includes('screen'), 'screens are listed'); console.log('Windows check passed');
} catch (e) { console.error(e); process.exitCode = 1; } finally { app.kill(); setTimeout(() => process.exit(), 1000); }
