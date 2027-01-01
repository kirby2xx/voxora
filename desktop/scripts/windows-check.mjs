// Runs on Windows against an installed copy: does it start, and do the Windows-only parts answer?
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright-core';
const app = spawn(process.argv[2], ['--remote-debugging-port=9333'], { stdio: 'ignore' }); let b;
for (let i = 0; i < 60 && !b; i++) { await new Promise((r) => setTimeout(r, 1000)); b = await chromium.connectOverCDP('http://127.0.0.1:9333').catch(() => null); }
try {
  assert.ok(b, 'the app started'); const p = b.contexts()[0].pages()[0]; await p.getByLabel('Username or email').waitFor({ timeout: 30000 }); console.log('interface loaded from', p.url());
  const r = await p.evaluate(async () => { const v = window.voxora, secret = await v.secrets.set('https://check.example', 'token-for-check'); const back = await v.secrets.get('https://check.example'); await v.secrets.set('https://check.example', null); return { info: await v.system.info(), keys: await v.hotkeys.available(), processes: (await v.games.processes()).length, sources: (await v.capture.sources()).map((s) => s.kind), secret, back, update: await v.updates.status() }; });
  console.log(JSON.stringify(r, null, 2)); assert.ok(r.info.packaged); assert.ok(r.keys, 'global keys are available'); assert.ok(r.processes > 10, 'running programs are listed'); assert.ok(r.secret && r.back === 'token-for-check', 'Windows encrypts the saved sign-in'); assert.notEqual(r.update.state, 'unsupported', 'updates are on'); assert.ok(r.sources.includes('screen'), 'screens are listed'); 
  // Press a real key through Windows while another program could have focus, and see it arrive as push to talk.
  await p.evaluate(async () => { window.__keys = []; window.voxora.hotkeys.onAction((a, down) => window.__keys.push(a + (down ? '+' : '-'))); await window.voxora.settings.set({ hotkeys: { ptt: { code: 'F8' } } }); });
  execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -Namespace K -Name B -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte k, byte s, uint f, UIntPtr e);'; [K.B]::keybd_event(0x77,0,0,[UIntPtr]::Zero); Start-Sleep -Milliseconds 400; [K.B]::keybd_event(0x77,0,2,[UIntPtr]::Zero); Start-Sleep -Milliseconds 300`]);
  const keys = await p.evaluate(() => window.__keys); console.log('push to talk events:', keys.join(' ')); assert.deepEqual(keys, ['ptt+', 'ptt-'], 'push to talk works'); await p.evaluate(() => window.voxora.settings.set({ hotkeys: {} })); console.log('Windows check passed');
} catch (e) { console.error(e); process.exitCode = 1; } finally { app.kill(); setTimeout(() => process.exit(), 1000); }
