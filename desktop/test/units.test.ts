import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import vm from 'node:vm';

// The desktop modules import 'electron' for paths and logging. None of what's tested here uses it.
registerHooks({ resolve: (id, ctx, next) => (id === 'electron' ? { url: 'data:text/javascript,export const app={getPath:()=>"/tmp"};export const safeStorage={}', format: 'module', shortCircuit: true } : next(id, ctx)) });
Object.assign(globalThis, { RTCPeerConnection: class { setRemoteDescription() {} } });
const { createKeyWatcher, toVk } = await import('../electron/hotkeys.js'), { findGame, parseTasklist } = await import('../electron/games.js'), { withStartBitrate } = await import('../src/lib/startBitrate.js');

test('global keys: push to talk, combinations and mouse buttons', () => {
  const down = new Set<number>(), log: string[] = [], w = createKeyWatcher((v) => down.has(v), () => ({ ptt: { code: 'KeyV' }, toggleMute: { code: 'KeyM', ctrl: true, shift: true }, disconnect: { mouse: 3 } }), (a, d) => log.push(a + (d ? '+' : '-')));
  const t = (...k: number[]) => { down.clear(); k.forEach((x) => down.add(x)); w.tick(false); };
  t(86); t(86); t(86, 16); t(); assert.deepEqual(log.splice(0), ['ptt+', 'ptt-'], 'held once, and running with Shift doesn’t cut you off'); t(16); t(16, 86); t(); assert.deepEqual(log.splice(0), ['ptt+', 'ptt-'], 'talking works while Shift is already held');
  t(77); t(); t(17, 77); t(); assert.deepEqual(log.splice(0), [], 'needs the exact combination'); t(17, 16); t(17, 16, 77); t(); assert.deepEqual(log.splice(0), ['toggleMute+', 'toggleMute-']); t(5); t(); assert.deepEqual(log.splice(0), ['disconnect+', 'disconnect-']);
  t(86); w.tick(true); assert.deepEqual(log, ['ptt+', 'ptt-'], 'recording a new key releases anything held'); assert.equal(toVk({ code: 'F13' }), 124); assert.equal(toVk({ code: 'Numpad0' }), 96); assert.equal(toVk({ code: 'Nope' }), undefined);
});
test('game detection', () => {
  const n = parseTasklist('"System Idle Process","0","Services","0","8 K"\r\n"cs2.exe","4242","Console","1","2,104,332 K"\r\n"MyGame.exe","1","Console","1","1 K"\r\n'); assert.deepEqual(n, ['system idle process', 'cs2.exe', 'mygame.exe']);
  assert.deepEqual(findGame(n, [], []), { name: 'Counter-Strike 2', exe: 'cs2.exe', appId: '730' }); assert.equal(findGame(n, [{ exe: 'mygame.exe', name: 'Mine' }], ['cs2.exe'])!.name, 'Mine'); assert.equal(findGame(['constructor', 'chrome.exe'], [], []), null);
});
test('starting bitrate is added to video we send, once', () => {
  const sdp = ['v=0', 'm=audio 9 UDP 111', 'a=recvonly', 'm=video 9 UDP 96 97', 'a=recvonly', 'a=rtpmap:96 VP8/90000', 'a=rtpmap:97 H264/90000', 'a=fmtp:97 packetization-mode=1', 'm=video 9 UDP 96', 'a=sendonly', 'a=rtpmap:96 VP8/90000', ''].join('\r\n'), o = withStartBitrate(withStartBitrate(sdp, 1000), 4800);
  assert.equal(o.match(/x-google-start-bitrate=4800/g)!.length, 2); assert.ok(!o.includes('=1000')); assert.ok(o.includes('a=rtpmap:96 VP8/90000\r\na=fmtp:96 x-google-start-bitrate=4800\r\n')); assert.ok(o.includes('a=fmtp:97 packetization-mode=1;x-google-start-bitrate=4800\r\n')); assert.ok(o.endsWith('a=sendonly\r\na=rtpmap:96 VP8/90000\r\n'));
});
test('microphone gate: opens for speech, ignores steady noise, obeys push to talk', () => {
  let C: new () => { process(i: Float32Array[][], o: Float32Array[][]): boolean; port: { onmessage(e: unknown): void } }; class Base { port = { postMessage() {}, onmessage() {} }; }
  vm.runInNewContext(readFileSync(new URL('../public/mic-gate.js', import.meta.url), 'utf8'), { AudioWorkletProcessor: Base, registerProcessor: (_: string, c: never) => { C = c; }, sampleRate: 48000, Math, Object });
  const g = new C!(); let seed = 1; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  const run = (ms: number, amp: number) => { let out = 0, inp = 0; for (let n = 0; n < (ms * 48) / 128; n++) { const a = Float32Array.from({ length: 128 }, () => rnd() * amp), o = new Float32Array(128); g.process([[a]], [[o]]); for (let i = 0; i < 128; i++) { out += o[i]! ** 2; inp += a[i]! ** 2; } } return out / inp; };
  run(4000, 0.002); assert.ok(run(1000, 0.002) < 0.02, 'quiet room is silent'); run(30, 0.2); assert.ok(run(400, 0.2) > 0.98, 'speech passes untouched'); run(600, 0.002); assert.ok(run(500, 0.002) < 0.02, 'closes again after speech');
  g.port.onmessage({ data: { mode: 'ptt', ptt: false } }); run(100, 0.2); assert.ok(run(300, 0.2) < 0.001, 'push to talk stays shut'); g.port.onmessage({ data: { ptt: true } }); run(20, 0.2); assert.ok(run(200, 0.2) > 0.99);
});
