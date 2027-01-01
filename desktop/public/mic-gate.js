/* Runs on the audio thread: measures loudness and opens or closes the microphone smoothly, so nothing clicks and a busy interface can't cause gaps. */
class MicGate extends AudioWorkletProcessor {
  constructor() {
    super();
    this.mode = 'voice'; this.auto = true; this.threshold = -50; this.ptt = false; this.gain = 0; this.hold = 0; this.floor = -65; this.n = 0; this.peak = -100; this.open = false;
    this.port.onmessage = (e) => Object.assign(this, e.data);
  }
  process(inputs, outputs) {
    const inp = inputs[0], out = outputs[0]; if (!inp.length) return true;
    let sum = 0; const a = inp[0]; for (let i = 0; i < a.length; i++) sum += a[i] * a[i];
    const db = Math.max(-100, 10 * Math.log10(sum / a.length + 1e-10)), frame = a.length / sampleRate;
    // Follow the room's background noise: quickly down, slowly up, so steady fans and hum stay below the line.
    this.floor += (db - this.floor) * (db < this.floor ? 0.05 : db < this.floor + 8 ? 0.002 : 0.00015);
    const line = this.auto ? Math.min(-32, Math.max(-62, this.floor + 11)) : this.threshold;
    let open;
    if (this.mode === 'ptt') open = this.ptt;
    else if (this.mode === 'open') open = true;
    else { if (db > line) this.hold = 0.28; else this.hold -= frame; open = this.hold > 0; }
    const step = frame / (open ? 0.006 : 0.06) / a.length; // 6 ms to open, 60 ms to close
    for (let i = 0; i < a.length; i++) {
      this.gain = open ? Math.min(1, this.gain + step) : Math.max(0, this.gain - step);
      for (let c = 0; c < out.length; c++) out[c][i] = (inp[c] || a)[i] * this.gain;
    }
    this.peak = Math.max(this.peak, db); this.n += frame;
    if (open !== this.open || this.n > 0.06) { this.port.postMessage({ db: this.peak, open, line }); this.open = open; this.n = 0; this.peak = -100; }
    return true;
  }
}
registerProcessor('mic-gate', MicGate);
