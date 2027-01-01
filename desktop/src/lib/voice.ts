import { AudioPresets, ConnectionQuality, DisconnectReason, LocalAudioTrack, LocalVideoTrack, RemoteAudioTrack, RemoteTrackPublication, Room, RoomEvent, Track, VideoPreset, type LocalTrackPublication, type Participant, type RemoteParticipant, type VideoCodec } from 'livekit-client';
import { create } from 'zustand';
import type { VoiceState } from '@voxora/shared';
import type { CaptureAudio } from '../../electron/api';
import { prefs, usePrefs, type Quality } from '../state/prefs';
import { attempt, avatarOf, channelName, fail, get, nameOf, toast } from '../state/store';
import { api, file } from './api';
import { socket } from './socket';
import { startAt } from './startBitrate';
import { play } from './sounds';

export interface Stream { key: string; userId: string; kind: 'screen' | 'camera'; local: boolean; track: LocalVideoTrack | Track; hasAudio: boolean }
export interface Stats { width: number; height: number; fps: number; kbps: number; codec: string; engine: string; hardware: boolean | null; rtt: number | null; delay: number | null; lost: number; limited: string }
interface VoiceStore {
  status: 'idle' | 'connecting' | 'connected' | 'reconnecting'; channelId: string | null; serverId: string | null; mute: boolean; deaf: boolean; speaking: Record<string, boolean>; level: number; line: number; gateOpen: boolean; quality: Record<string, 'good' | 'ok' | 'poor'>; ping: number | null;
  streams: Stream[]; focus: string | null; camera: boolean; sharing: { name: string; quality: Quality } | null; canSpeak: boolean; canVideo: boolean; canStream: boolean; testing: boolean; micError: string;
}
export const useVoice = create<VoiceStore>()(() => ({ status: 'idle', channelId: null, serverId: null, mute: false, deaf: false, speaking: {}, level: -100, line: -50, gateOpen: false, quality: {}, ping: null, streams: [], focus: null, camera: false, sharing: null, canSpeak: true, canVideo: true, canStream: true, testing: false, micError: '' }));
const st = useVoice.getState, put = useVoice.setState;

export const QUALITY: Record<Quality, { w: number; h: number; fps: number; mbps: number; label: string }> = {
  '720p30': { w: 1280, h: 720, fps: 30, mbps: 3, label: '720p, 30 FPS' }, '720p60': { w: 1280, h: 720, fps: 60, mbps: 4.5, label: '720p, 60 FPS' }, '1080p30': { w: 1920, h: 1080, fps: 30, mbps: 5, label: '1080p, 30 FPS' }, '1080p60': { w: 1920, h: 1080, fps: 60, mbps: 8, label: '1080p, 60 FPS' },
  '1440p30': { w: 2560, h: 1440, fps: 30, mbps: 9, label: '1440p, 30 FPS' }, '1440p60': { w: 2560, h: 1440, fps: 60, mbps: 14, label: '1440p, 60 FPS' }, '2160p30': { w: 3840, h: 2160, fps: 30, mbps: 18, label: '4K, 30 FPS' }, '2160p60': { w: 3840, h: 2160, fps: 60, mbps: 28, label: '4K, 60 FPS' },
};

/* ---- microphone ---- */
interface Mic { stream: MediaStream; ctx: AudioContext; gate: AudioWorkletNode; gain: GainNode; out: MediaStreamAudioDestinationNode }
let mic: Mic | null = null, room: Room | null = null, outCtx: AudioContext | null = null, ptt = false, pttTimer: ReturnType<typeof setTimeout>, joinSeq = 0, monitor: HTMLAudioElement | null = null, pinger: ReturnType<typeof setInterval> | null = null, retries = 0;
async function openMic(): Promise<Mic> {
  const p = prefs(), stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: p.micId === 'default' ? undefined : { ideal: p.micId }, noiseSuppression: p.noise && !p.stereo, echoCancellation: p.echo && !p.stereo, autoGainControl: p.agc && !p.stereo, channelCount: p.stereo ? 2 : 1, sampleRate: 48000 } });
  const ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' }); await ctx.audioWorklet.addModule('./mic-gate.js');
  const src = ctx.createMediaStreamSource(stream), gain = ctx.createGain(), gate = new AudioWorkletNode(ctx, 'mic-gate', { outputChannelCount: [p.stereo ? 2 : 1] }), out = ctx.createMediaStreamDestination(); out.channelCount = p.stereo ? 2 : 1;
  src.connect(gain).connect(gate).connect(out); gain.gain.value = p.micVolume;
  let last = 0;
  gate.port.onmessage = (e: MessageEvent<{ db: number; open: boolean; line: number }>) => { const s = st(), now = performance.now(); if (e.data.open !== s.gateOpen || (now - last > 90 && (s.testing || get().modals.at(-1)?.t === 'settings'))) { last = now; put({ level: e.data.db, gateOpen: e.data.open, line: e.data.line }); speakLocal(); } };
  stream.getAudioTracks()[0]!.onended = () => { toast('Your microphone was disconnected. Switching to the default one.', 'bad'); usePrefs.getState().set({ micId: 'default' }); };
  const m = { stream, ctx, gate, gain, out }; return m;
}
function tuneGate() { const p = prefs(); mic?.gate.port.postMessage({ mode: p.inputMode, auto: p.autoGate, threshold: p.gate, ptt }); if (mic) mic.gain.gain.value = p.micVolume; }
function closeMic() { if (!mic) return; mic.stream.getTracks().forEach((t) => { t.onended = null; t.stop(); }); void mic.ctx.close(); mic = null; put({ level: -100, gateOpen: false }); }
const micFail = (e: unknown) => { const n = (e as Error).name; const m = n === 'NotAllowedError' ? 'Windows is blocking the microphone. Allow it in Settings > Privacy & security > Microphone.' : n === 'NotFoundError' ? 'No microphone was found. You can still listen.' : 'The microphone couldn’t start. Another app may be using it.'; put({ micError: m }); toast(m, 'bad'); };
async function publishMic(r: Room) {
  const old = r.localParticipant.getTrackPublication(Track.Source.Microphone); if (old?.track) await r.localParticipant.unpublishTrack(old.track as LocalAudioTrack, false);
  closeMic(); if (!st().canSpeak) return;
  try { mic = await openMic(); put({ micError: '' }); } catch (e) { micFail(e); return; }
  if (room !== r) { if (!st().testing) closeMic(); return; }
  tuneGate(); const p = prefs(), t = new LocalAudioTrack(mic.out.stream.getAudioTracks()[0]!, undefined, true);
  await r.localParticipant.publishTrack(t, { source: Track.Source.Microphone, dtx: !p.stereo, red: !p.stereo, forceStereo: p.stereo, audioPreset: { ...AudioPresets.speech, maxBitrate: p.bitrate * 1000, priority: 'high' } });
  if (muted()) await t.mute();
}
const mine = () => get().voice[get().me?.id ?? ''];
const muted = () => st().mute || st().deaf || !!mine()?.serverMute;
function speakLocal() { const id = get().me?.id; if (!id) return; const on = st().status === 'connected' && st().gateOpen && !muted() && !!mic; if (!!st().speaking[id] !== on) { put((s) => ({ speaking: { ...s.speaking, [id]: on } })); overlay(); } }

/* ---- playback ---- */
export function applyVolumes() {
  const p = prefs(); if (!room) return; const off = st().deaf || !!mine()?.serverDeaf;
  for (const r of room.remoteParticipants.values()) {
    const quiet = off || p.mutedUsers.includes(r.identity);
    r.setVolume(quiet ? 0 : p.outVolume * (p.userVolumes[r.identity] ?? 1), Track.Source.Microphone); r.setVolume(off ? 0 : p.outVolume * (p.streamVolumes[r.identity] ?? 1), Track.Source.ScreenShareAudio);
  }
}
export async function playClip(url: string) { const p = prefs(); if (st().deaf) return; const a = new Audio(file(url)); a.volume = Math.min(1, p.soundboardVolume * p.outVolume); if (p.speakerId !== 'default') await a.setSinkId(p.speakerId).catch(() => {}); await a.play().catch(() => {}); }

/* ---- joining ---- */
function collect() {
  if (!room) return put({ streams: [], focus: null }); const out: Stream[] = [];
  const add = (who: Participant, local: boolean) => { for (const pub of who.videoTrackPublications.values()) if (pub.track && !pub.isMuted) { const screen = pub.source === Track.Source.ScreenShare; out.push({ key: `${who.identity}:${screen ? 's' : 'c'}`, userId: who.identity, kind: screen ? 'screen' : 'camera', local, track: pub.track, hasAudio: screen && !!who.getTrackPublication(Track.Source.ScreenShareAudio) }); } };
  add(room.localParticipant, true); for (const r of room.remoteParticipants.values()) add(r, false);
  put((s) => ({ streams: out, focus: s.focus && out.some((x) => x.key === s.focus) ? s.focus : null }));
}
const level = (q: ConnectionQuality) => (q === ConnectionQuality.Excellent ? 'good' : q === ConnectionQuality.Good ? 'ok' : 'poor');
export const join = (channelId: string, o: { ring?: boolean; video?: boolean } = {}) => attempt(() => connect(channelId, o));
async function connect(channelId: string, o: { ring?: boolean; video?: boolean }) {
  if (st().channelId === channelId && st().status === 'connected') return;
  const seq = ++joinSeq, again = st().channelId === channelId; await teardown(false); put({ status: again ? 'reconnecting' : 'connecting', channelId, serverId: get().channels[channelId]?.serverId ?? null });
  try {
    const j = await api.post<{ url: string; token: string; state: VoiceState; canSpeak: boolean; canVideo: boolean; canStream: boolean }>(`/voice/${channelId}/join`, { selfMute: st().mute, selfDeaf: st().deaf, ring: o.ring ?? true, video: !!o.video });
    if (seq !== joinSeq) return;
    put({ canSpeak: j.canSpeak, canVideo: j.canVideo, canStream: j.canStream }); outCtx ??= new AudioContext({ latencyHint: 'interactive' }); await outCtx.resume();
    const r = new Room({ adaptiveStream: { pixelDensity: 'screen' }, dynacast: true, webAudioMix: { audioContext: outCtx }, disconnectOnPageLeave: true, stopLocalTrackOnUnpublish: true }); room = r; wire(r);
    await r.connect(j.url, j.token, { autoSubscribe: true }); if (seq !== joinSeq) { await r.disconnect(); return; }
    if (prefs().speakerId !== 'default') await r.switchActiveDevice('audiooutput', prefs().speakerId).catch(() => {});
    await publishMic(r); retries = 0; put({ status: 'connected' }); applyVolumes(); collect(); tell(); play('join'); startPing(); overlay(); if (o.video) await setCamera(true);
  } catch (e) {
    if (seq !== joinSeq) return; await leave(true); throw (e as Error).name === 'ConnectionError' ? new Error('Couldn’t connect to the voice server. The host may need to check LiveKit’s address and ports.') : e;
  }
}
function wire(r: Room) {
  const here = (f: () => void) => () => { if (room === r) f(); }, refresh = here(() => { collect(); applyVolumes(); });
  for (const e of [RoomEvent.TrackSubscribed, RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackUnpublished] as const) r.on(e, refresh);
  r.on(RoomEvent.ActiveSpeakersChanged, (list) => { if (room !== r) return; const me = r.localParticipant.identity, on: Record<string, boolean> = { [me]: !!st().speaking[me] }; for (const p of list) if (p.identity !== me) on[p.identity] = true; put({ speaking: on }); overlay(); });
  r.on(RoomEvent.ConnectionQualityChanged, (q, p) => { if (room === r) put((s) => ({ quality: { ...s.quality, [p.identity]: level(q) } })); });
  r.on(RoomEvent.Reconnecting, here(() => put({ status: 'reconnecting' }))); r.on(RoomEvent.SignalReconnecting, here(() => put({ status: 'reconnecting' }))); r.on(RoomEvent.Reconnected, here(() => { put({ status: 'connected' }); applyVolumes(); }));
  r.on(RoomEvent.Disconnected, (why) => {
    if (room !== r) return; const ch = st().channelId;
    if (!ch || why === DisconnectReason.PARTICIPANT_REMOVED || why === DisconnectReason.DUPLICATE_IDENTITY || why === DisconnectReason.ROOM_DELETED) { void leave(why !== DisconnectReason.PARTICIPANT_REMOVED); if (why === DisconnectReason.DUPLICATE_IDENTITY) toast('You joined voice from another device.'); return; }
    // LiveKit has already used up its own quick retries by now, so start a fresh session with growing gaps.
    if (++retries > 8) { void leave(); toast('Voice lost its connection and couldn’t get it back.', 'bad'); return; }
    put({ status: 'reconnecting' }); const seq = joinSeq; setTimeout(() => { if (seq === joinSeq && st().channelId === ch) void connect(ch, { ring: false }).catch(fail); }, Math.min(1000 * 2 ** retries, 15000));
  });
}
async function teardown(stopMic = true) { const r = room; room = null; if (pinger) clearInterval(pinger); pinger = null; lastBytes.clear(); put({ streams: [], focus: null, camera: false, sharing: null, speaking: {}, quality: {}, ping: null }); await r?.disconnect(true).catch(() => {}); if (stopMic && !st().testing) closeMic(); }
export async function leave(tellServer = true) { const was = st().channelId; joinSeq++; retries = 0; put({ status: 'idle', channelId: null, serverId: null }); await teardown(); if (tellServer && was) socket()?.emit('voice:leave'); if (was) play('leave'); void outCtx?.suspend(); overlay(); status(); }
function tell() { const s = st(); socket()?.emit('voice:update', { selfMute: s.mute, selfDeaf: s.deaf, video: s.camera, streaming: !!s.sharing }); status(); }
const status = () => window.voxora.voiceStatus({ connected: !!st().channelId, muted: st().mute, deafened: st().deaf });
async function syncMute() { const t = room?.localParticipant.getTrackPublication(Track.Source.Microphone)?.track; if (t) { if (muted()) await t.mute(); else await t.unmute(); } speakLocal(); applyVolumes(); overlay(); }
export function setMute(v: boolean) { put((s) => ({ mute: v, deaf: v ? s.deaf : false })); play(v ? 'mute' : 'unmute'); void syncMute(); tell(); }
export function setDeaf(v: boolean) { put({ deaf: v, ...(!v && { mute: false }) }); play(v ? 'mute' : 'unmute'); void syncMute(); tell(); }
export const onServerMute = () => { void syncMute(); if (!room) return; const m = mine(); if (m && !m.serverMute && !room.localParticipant.getTrackPublication(Track.Source.Microphone)) void publishMic(room).catch(() => {}); };
/** Push to talk, with a short release so the last syllable isn't cut off. */
export function setPtt(down: boolean) { clearTimeout(pttTimer); if (down) { ptt = true; tuneGate(); } else pttTimer = setTimeout(() => { ptt = false; tuneGate(); }, prefs().pttRelease); }

/* ---- camera and screen ---- */
const CAM = { '480p': [854, 480, 800], '720p': [1280, 720, 1800], '1080p': [1920, 1080, 3200] } as const;
export async function setCamera(on: boolean) {
  const r = room; if (!r) return;
  if (!on) { const p = r.localParticipant.getTrackPublication(Track.Source.Camera); if (p?.track) await r.localParticipant.unpublishTrack(p.track as LocalVideoTrack, true); put({ camera: false }); collect(); tell(); return; }
  try {
    const p = prefs(), [w, h, k] = CAM[p.camQuality], s = await navigator.mediaDevices.getUserMedia({ video: { deviceId: p.cameraId === 'default' ? undefined : { ideal: p.cameraId }, width: { ideal: w }, height: { ideal: h }, frameRate: { ideal: 30 } } }), v = s.getVideoTracks()[0]!;
    if (room !== r) { v.stop(); return; } v.onended = () => void setCamera(false);
    await r.localParticipant.publishTrack(new LocalVideoTrack(v, undefined, true), { source: Track.Source.Camera, simulcast: true, videoEncoding: { maxBitrate: k * 1000, maxFramerate: 30 } }); put({ camera: true }); collect(); tell();
  } catch (e) { const n = (e as Error).name; throw new Error(n === 'NotFoundError' ? 'No camera was found.' : n === 'NotAllowedError' ? 'Windows is blocking the camera. Allow it in Settings > Privacy & security > Camera.' : 'The camera couldn’t start. Another app may be using it.'); }
}
const MIME: Record<string, string> = { h264: 'video/h264;level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=640033', vp9: 'video/vp9', av1: 'video/av1', vp8: 'video/vp8' };
/** Asks the browser engine which encoders this GPU handles in hardware for the chosen size. */
export async function hardwareCodecs(q: Quality) {
  const { w, h, fps, mbps } = QUALITY[q]; const out: Record<string, boolean> = {};
  await Promise.all(['h264', 'vp9', 'av1'].map(async (c) => { const r = await navigator.mediaCapabilities.encodingInfo({ type: 'webrtc', video: { contentType: MIME[c]!, width: w, height: h, framerate: fps, bitrate: mbps * 1e6 } }).catch(() => null); out[c] = !!r?.supported && r.powerEfficient; })); return out;
}
async function pickCodec(q: Quality): Promise<VideoCodec> { const p = prefs(); if (p.codec !== 'auto') return p.codec; const hw = await hardwareCodecs(q); return hw.av1 && QUALITY[q].h > 1080 ? 'av1' : hw.h264 ? 'h264' : hw.av1 ? 'av1' : 'h264'; }
export async function share(source: { id: string; name: string }, audio: CaptureAudio) {
  const r = room; if (!r) return; const p = prefs(), q = QUALITY[p.quality]; if (st().sharing) await stopShare(false);
  const got = await window.voxora.capture.choose(source.id, audio);
  const s = await navigator.mediaDevices.getDisplayMedia({ video: { width: { max: q.w }, height: { max: q.h }, frameRate: { ideal: q.fps, max: q.fps } }, audio: got.audio === 'none' ? false : { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2 } })
    .catch((e) => { throw new Error((e as Error).name === 'NotReadableError' ? 'Windows couldn’t capture that. Try sharing the whole screen instead.' : 'That window closed before sharing started.'); });
  const v = s.getVideoTracks()[0], a = s.getAudioTracks()[0]; if (!v || room !== r) { s.getTracks().forEach((t) => t.stop()); return; }
  v.contentHint = p.streamPriority === 'motion' ? 'motion' : 'detail'; v.onended = () => void stopShare(); const mbps = p.streamBitrate || q.mbps, codec = await pickCodec(p.quality); startAt(mbps);
  await r.localParticipant.publishTrack(new LocalVideoTrack(v, undefined, true), {
    source: Track.Source.ScreenShare, videoCodec: codec, screenShareEncoding: { maxBitrate: mbps * 1e6, maxFramerate: q.fps, priority: 'high' },
    // H.264 and VP8 send a second, small copy that the server hands to viewers on slow connections. It is only encoded while someone needs it. AV1 and VP9 scale inside one stream.
    simulcast: codec === 'h264', screenShareSimulcastLayers: [new VideoPreset(640, 360, 800_000, 30)], degradationPreference: p.streamPriority === 'motion' ? 'maintain-framerate' : 'maintain-resolution',
  });
  if (a) await r.localParticipant.publishTrack(new LocalAudioTrack(a, undefined, true), { source: Track.Source.ScreenShareAudio, dtx: false, red: false, forceStereo: true, audioPreset: { maxBitrate: 192_000 } });
  else if (audio !== 'none' && window.voxora.platform === 'win32') toast('Sharing without sound: Windows didn’t offer audio for that source.');
  put({ sharing: { name: source.name, quality: p.quality } }); collect(); tell(); play('stream');
}
export async function stopShare(say = true) { const lp = room?.localParticipant; for (const s of [Track.Source.ScreenShare, Track.Source.ScreenShareAudio]) { const t = lp?.getTrackPublication(s)?.track; if (t) await lp!.unpublishTrack(t as LocalVideoTrack, true); } put({ sharing: null }); collect(); if (say) tell(); }
/** Hide a stream you don't want to watch, which also stops downloading it. */
export function setWatching(userId: string, on: boolean) { const r = room?.remoteParticipants.get(userId) as RemoteParticipant | undefined; for (const s of [Track.Source.ScreenShare, Track.Source.ScreenShareAudio]) (r?.getTrackPublication(s) as RemoteTrackPublication | undefined)?.setSubscribed(on); }

/* ---- numbers ---- */
const lastBytes = new Map<string, { b: number; t: number }>();
export async function streamStats(s: Stream): Promise<Stats | null> {
  const t = s.track as LocalVideoTrack & { getRTCStatsReport(): Promise<RTCStatsReport | undefined> }, rep = await t.getRTCStatsReport().catch(() => undefined); if (!rep) return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const all = [...rep.values()] as any[], rtp = all.filter((x) => x.type === (s.local ? 'outbound-rtp' : 'inbound-rtp') && x.kind === 'video'), m = rtp.sort((a, b) => (b.frameWidth ?? 0) - (a.frameWidth ?? 0))[0]; if (!m) return null;
  const bytes = rtp.reduce((n, x) => n + (x.bytesSent ?? x.bytesReceived ?? 0), 0), prev = lastBytes.get(s.key), now = performance.now(); lastBytes.set(s.key, { b: bytes, t: now });
  const pair = all.find((x) => x.type === 'candidate-pair' && x.nominated && x.currentRoundTripTime !== undefined) ?? all.find((x) => x.type === 'remote-inbound-rtp'), rtt = pair?.currentRoundTripTime ?? pair?.roundTripTime, jb = m.jitterBufferEmittedCount ? m.jitterBufferDelay / m.jitterBufferEmittedCount : null, dec = m.framesDecoded ? m.totalDecodeTime / m.framesDecoded : 0, engine = m.encoderImplementation ?? m.decoderImplementation ?? '';
  const eff = m.powerEfficientEncoder ?? m.powerEfficientDecoder;
  return { width: m.frameWidth ?? 0, height: m.frameHeight ?? 0, fps: Math.round(m.framesPerSecond ?? 0), kbps: prev ? Math.max(0, Math.round(((bytes - prev.b) * 8) / (now - prev.t))) : 0, codec: (all.find((x) => x.id === m.codecId)?.mimeType ?? '').replace('video/', ''), engine, hardware: eff ?? null, rtt: rtt !== undefined ? Math.round(rtt * 1000) : null, delay: s.local || jb === null ? null : Math.round((jb + dec + (rtt ?? 0) / 2) * 1000), lost: m.packetsLost ?? 0, limited: m.qualityLimitationReason && m.qualityLimitationReason !== 'none' ? m.qualityLimitationReason : '' };
}
function startPing() {
  if (pinger) clearInterval(pinger); const tick = async () => { const r = room; if (!r) return; const t = (r.localParticipant.getTrackPublication(Track.Source.Microphone) as LocalTrackPublication | undefined)?.track ?? [...r.remoteParticipants.values()].flatMap((p) => [...p.audioTrackPublications.values()]).find((p) => p.track)?.track as RemoteAudioTrack | undefined; const rep = await t?.getRTCStatsReport().catch(() => undefined); let ms: number | null = null; rep?.forEach((x) => { if (x.type === 'candidate-pair' && x.nominated && x.currentRoundTripTime !== undefined) ms = Math.round(x.currentRoundTripTime * 1000); }); if (room === r) put({ ping: ms }); }; void tick(); pinger = setInterval(tick, 5000);
}

/* ---- microphone test and overlay ---- */
export async function testMic(on: boolean) {
  monitor?.pause(); monitor = null; put({ testing: on });
  if (!on) { if (!room) closeMic(); else tuneGate(); return; }
  try { mic ??= await openMic(); put({ micError: '' }); tuneGate(); monitor = new Audio(); monitor.srcObject = mic.out.stream; if (prefs().speakerId !== 'default') await monitor.setSinkId(prefs().speakerId).catch(() => {}); await monitor.play(); } catch (e) { put({ testing: false }); micFail(e); }
}
function overlay() {
  const s = st(), g = get(); if (!s.channelId || s.status === 'idle') return window.voxora.overlay.update(null);
  window.voxora.overlay.update({ channel: channelName(g, s.channelId), people: Object.values(g.voice).filter((v) => v.channelId === s.channelId).map((v) => ({ id: v.userId, name: nameOf(g, v.userId, v.serverId), avatar: file(avatarOf(g, v.userId, v.serverId)) ?? null, speaking: !!s.speaking[v.userId], muted: v.selfMute || v.serverMute, deafened: v.selfDeaf || v.serverDeaf })) });
}
export const refreshOverlay = overlay;

const REOPEN = ['micId', 'noise', 'echo', 'agc', 'stereo', 'bitrate'] as const;
usePrefs.subscribe((a, b) => {
  if (REOPEN.some((k) => a[k] !== b[k])) { if (room) void publishMic(room).then(() => { if (st().testing) void testMic(true); }).catch(fail); else if (mic) { closeMic(); if (st().testing) void testMic(true); } }
  if (a.inputMode !== b.inputMode || a.autoGate !== b.autoGate || a.gate !== b.gate || a.micVolume !== b.micVolume) tuneGate();
  if (a.outVolume !== b.outVolume || a.userVolumes !== b.userVolumes || a.streamVolumes !== b.streamVolumes || a.mutedUsers !== b.mutedUsers) applyVolumes();
  if (a.speakerId !== b.speakerId) { void room?.switchActiveDevice('audiooutput', a.speakerId).catch(() => {}); if (monitor) void monitor.setSinkId(a.speakerId === 'default' ? '' : a.speakerId).catch(() => {}); }
  if ((a.cameraId !== b.cameraId || a.camQuality !== b.camQuality) && st().camera) void setCamera(false).then(() => setCamera(true)).catch(fail);
});
