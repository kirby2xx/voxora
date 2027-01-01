import { prefs, type SoundEvent } from '../state/prefs';
let ctx: AudioContext | null = null, ringing: ReturnType<typeof setInterval> | null = null;
const PACKS = { soft: { type: 'sine' as OscillatorType, d: 0.16, g: 0.5 }, glass: { type: 'triangle' as OscillatorType, d: 0.34, g: 0.42 }, arcade: { type: 'square' as OscillatorType, d: 0.07, g: 0.13 } };
const TUNES: Record<SoundEvent | 'unmute', number[]> = { message: [740], mention: [740, 988], join: [523, 784], leave: [659, 440], mute: [392], unmute: [587], ring: [587, 740, 880, 740], stream: [523, 659, 988] };
/** Sounds are generated, so they're original, weigh nothing and can change character with the chosen pack. */
export function play(e: SoundEvent | 'unmute', force = false) {
  const p = prefs(), key = e === 'unmute' ? 'mute' : e; if (p.sounds === 'off' || (!force && !p.soundEvents[key])) return;
  ctx ??= new AudioContext({ latencyHint: 'interactive' }); void ctx.resume(); const pk = PACKS[p.sounds]; let t = ctx.currentTime + 0.01;
  if (p.speakerId !== 'default') void (ctx as AudioContext & { setSinkId?: (i: string) => Promise<void> }).setSinkId?.(p.speakerId).catch(() => {});
  for (const f of TUNES[e]) {
    const o = ctx.createOscillator(), g = ctx.createGain(); o.type = pk.type; o.frequency.value = f; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(pk.g * p.soundVolume ** 1.6, t + 0.008); g.gain.exponentialRampToValueAtTime(0.0001, t + pk.d);
    o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + pk.d + 0.02); t += pk.d * 0.55;
  }
  clearTimeout(idle); idle = setTimeout(() => void ctx?.suspend(), 4000); // let the audio device sleep between sounds
}
let idle: ReturnType<typeof setTimeout>;
export function ring(on: boolean) { if (on === !!ringing) return; if (ringing) { clearInterval(ringing); ringing = null; } if (on) { play('ring'); ringing = setInterval(() => play('ring'), 2200); } }
