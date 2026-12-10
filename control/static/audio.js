// Motor sound synthesised from the simulated motor speed: blade-pass tone (2 blades),
// electric whine (14-pole motors), and broadband prop wash. Louder when close.
export class MotorSound {
  constructor() { this.ctx = null; this.muted = false; }

  start() {
    if (this.ctx) { if (this.ctx.state === "suspended") this.ctx.resume(); return; }
    const C = window.AudioContext || window.webkitAudioContext;
    if (!C) return;
    const ctx = (this.ctx = new C());
    this.master = ctx.createGain(); this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(ctx.destination);

    this.tone = ctx.createBiquadFilter(); this.tone.type = "lowpass"; this.tone.frequency.value = 1800; this.tone.Q.value = 0.7;
    this.tone.connect(this.master);
    this.oscs = [0, 1, 2, 3].map((i) => {
      const o = ctx.createOscillator(); o.type = "sawtooth";
      const g = ctx.createGain(); g.gain.value = 0.09;
      o.connect(g); g.connect(this.tone); o.start();
      return { o, detune: 1 + (i - 1.5) * 0.012 };
    });
    this.whine = ctx.createOscillator(); this.whine.type = "triangle";
    this.whineGain = ctx.createGain(); this.whineGain.gain.value = 0;
    this.whine.connect(this.whineGain); this.whineGain.connect(this.master); this.whine.start();

    const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) { b = 0.97 * b + 0.03 * (Math.random() * 2 - 1); d[i] = b * 6; }
    const noise = ctx.createBufferSource(); noise.buffer = buf; noise.loop = true;
    this.wash = ctx.createBiquadFilter(); this.wash.type = "bandpass"; this.wash.frequency.value = 600; this.wash.Q.value = 0.6;
    this.washGain = ctx.createGain(); this.washGain.gain.value = 0;
    noise.connect(this.wash); this.wash.connect(this.washGain); this.washGain.connect(this.master); noise.start();
  }

  setMuted(m) { this.muted = m; }

  // rpm: average motor speed; load: thrust relative to hover (1 = hover); distance: camera to drone (m)
  update(rpm, load, distance) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, k = 0.06;
    const bpf = Math.max(20, rpm / 60 * 2);
    for (const { o, detune } of this.oscs) o.frequency.setTargetAtTime(bpf * detune * (1 + 0.004 * Math.sin(t * 3 + detune * 50)), t, k);
    this.whine.frequency.setTargetAtTime(rpm / 60 * 7, t, k);
    this.tone.frequency.setTargetAtTime(900 + rpm * 0.35, t, k);
    this.wash.frequency.setTargetAtTime(300 + rpm * 0.12, t, k);
    const on = rpm > 50 ? 1 : 0;
    const near = 1 / (1 + Math.pow(Math.max(distance, 0.3) / 4, 1.3));
    this.whineGain.gain.setTargetAtTime(on * 0.025 * Math.min(1, rpm / 3000), t, k);
    this.washGain.gain.setTargetAtTime(on * 0.12 * Math.min(1.5, load), t, k);
    this.master.gain.setTargetAtTime(this.muted ? 0 : on * near * 0.9 * (0.35 + 0.65 * Math.min(1.3, load)), t, 0.1);
  }
}
