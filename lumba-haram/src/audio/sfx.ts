// Sounds are synthesised with the Web Audio API, except what people say: those
// lines are recorded voices (made with Kokoro TTS by tools/voices/, served from
// public/voices/), one MP3 per voice with every line in it. A line that isn't
// recorded (or before the recordings have loaded) falls back to a babble.

/** public/voices/voices.json: per voice, its MP3 and where each line starts and how long it is (s). */
interface VoiceIndex {
  rate: number;
  voices: Record<string, { file: string; clips: Record<string, [number, number]> }>;
}

/** An engine's pitch, filter and loudness at a speed: the big bike through six gears, the car through six lower ones. */
function engineNote(speed: number, throttle: number, kind: 'four' | 'car') {
  const kmh = speed * 3.6;
  const gears = kind === 'four' ? [0, 45, 75, 105, 135, 165, 999] : [0, 55, 95, 135, 170, 205, 999];
  let g = 1;
  while (kmh > gears[g] && g < gears.length - 1) g++;
  const lo = gears[g - 1], hi = Math.min(gears[g], kind === 'four' ? 205 : 245);
  const inGear = Math.max(0, Math.min(1, (kmh - lo * 0.75) / (hi - lo * 0.75)));
  const rpm = kind === 'four' ? 3500 + inGear * 9000 : 2200 + inGear * 5200;
  const f = kind === 'four' ? (rpm / 60) * 0.5 : (rpm / 60) * 1.0;
  const cut = (kind === 'four' ? 900 : 600) + throttle * 1100 + kmh * 7;
  const vol = (kind === 'four' ? 0.045 : 0.06) + throttle * 0.04;
  return { f, cut, vol };
}

/** At most this many people audibly talking at once. */
const MAX_VOICES = 2;

export class Sfx {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private engOsc1!: OscillatorNode;
  private engOsc2!: OscillatorNode;
  private engFilter!: BiquadFilterNode;
  private engGain!: GainNode;
  private screechGain!: GainNode;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private rainGain!: GainNode;
  private noise!: AudioBuffer;
  muted = false;
  private voiceIndex: VoiceIndex | null = null;
  private voiceBufs = new Map<string, AudioBuffer>();
  private talking: number[] = [];
  private unrecorded = new Set<string>();
  /** The rivals' engines (made on first use). */
  private rivalEng: { o1: OscillatorNode; o2: OscillatorNode; lp: BiquadFilterNode; g: GainNode; pan: StereoPannerNode }[] = [];
  /** Your horn while you hold H. */
  private playerHorn: { g: GainNode; oscs: OscillatorNode[]; started: number } | null = null;

  /** Must be called from a user gesture (click / key press). */
  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      return;
    }
    const ctx = new AudioContext();
    this.ctx = ctx;
    void this.loadVoices(ctx);
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.7;
    this.master.connect(ctx.destination);

    const len = ctx.sampleRate * 1.0;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // Engine: two detuned oscillators through a low-pass filter.
    this.engOsc1 = ctx.createOscillator();
    this.engOsc1.type = 'sawtooth';
    this.engOsc2 = ctx.createOscillator();
    this.engOsc2.type = 'square';
    this.engFilter = ctx.createBiquadFilter();
    this.engFilter.type = 'lowpass';
    this.engFilter.frequency.value = 400;
    this.engGain = ctx.createGain();
    this.engGain.gain.value = 0;
    this.engOsc1.connect(this.engFilter);
    this.engOsc2.connect(this.engFilter);
    this.engFilter.connect(this.engGain).connect(this.master);
    this.engOsc1.start();
    this.engOsc2.start();

    // Tyre screech: looping band-passed noise.
    const sc = ctx.createBufferSource();
    sc.buffer = this.noise;
    sc.loop = true;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2300;
    bp.Q.value = 6;
    this.screechGain = ctx.createGain();
    this.screechGain.gain.value = 0;
    sc.connect(bp).connect(this.screechGain).connect(this.master);
    sc.start();

    // Wind roaring past your helmet, and rain: two more noise loops.
    const wind = ctx.createBufferSource();
    wind.buffer = this.noise;
    wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass';
    this.windFilter.frequency.value = 300;
    this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wind.start();
    const rain = ctx.createBufferSource();
    rain.buffer = this.noise;
    rain.loop = true;
    rain.playbackRate.value = 0.83;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 2600;
    this.rainGain = ctx.createGain();
    this.rainGain.gain.value = 0;
    rain.connect(hp).connect(this.rainGain).connect(this.master);
    rain.start();
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.7, this.ctx.currentTime, 0.05);
  }

  /**
   * Your engine. kind: 'four' = the big bike's four-cylinder howl through six
   * gears, 'car' = the sports car's deep growl. speed in m/s, throttle 0/1,
   * on = engine running, scrape 0..1 = tyres screeching (the handbrake) or metal on the road.
   */
  engine(speed: number, throttle: number, on: boolean, kind: 'four' | 'car' = 'four', scrape = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const { f, cut, vol } = engineNote(speed, throttle, kind);
    this.engOsc1.frequency.setTargetAtTime(f, t, 0.04);
    this.engOsc2.frequency.setTargetAtTime(kind === 'four' ? f * 1.5 + 2 : f * 0.5 + 1, t, 0.04);
    this.engFilter.frequency.setTargetAtTime(cut, t, 0.06);
    this.engGain.gain.setTargetAtTime(on ? vol : 0, t, 0.1);
    this.screechGain.gain.setTargetAtTime(Math.min(0.14, scrape * 0.14), t, 0.04);
    const w = on ? Math.min(0.16, (speed / 45) ** 2 * (kind === 'car' ? 0.05 : 0.09)) : 0;
    this.windGain.gain.setTargetAtTime(w, t, 0.2);
    this.windFilter.frequency.setTargetAtTime(200 + speed * 14, t, 0.2);
  }

  /** The rivals near you: up to three engines, each with its own loudness (0..1) and pan. */
  rivals(list: { speed: number; throttle: number; vol: number; pan: number }[], kind: 'four' | 'car') {
    const ctx = this.ctx;
    if (!ctx) return;
    while (this.rivalEng.length < 3) {
      const o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
      o1.type = 'sawtooth';
      o2.type = 'square';
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      const g = ctx.createGain();
      g.gain.value = 0;
      const pan = ctx.createStereoPanner();
      o1.connect(lp); o2.connect(lp);
      lp.connect(g).connect(pan).connect(this.master);
      o1.start(); o2.start();
      this.rivalEng.push({ o1, o2, lp, g, pan });
    }
    const t = ctx.currentTime;
    this.rivalEng.forEach((e, i) => {
      const r = list[i];
      if (!r || r.vol < 0.01) { e.g.gain.setTargetAtTime(0, t, 0.15); return; }
      const { f, cut, vol } = engineNote(r.speed, r.throttle, kind);
      const detune = 1 + i * 0.035;
      e.o1.frequency.setTargetAtTime(f * detune, t, 0.05);
      e.o2.frequency.setTargetAtTime((kind === 'four' ? f * 1.5 + 2 : f * 0.5 + 1) * detune, t, 0.05);
      e.lp.frequency.setTargetAtTime(cut * 0.8, t, 0.08);
      e.g.gain.setTargetAtTime(vol * r.vol * 0.9, t, 0.1);
      e.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, r.pan)), t, 0.1);
    });
  }

  /** Rain on your helmet, 0..1. */
  rain(amount: number) {
    if (!this.ctx) return;
    this.rainGain.gain.setTargetAtTime(amount * 0.07, this.ctx.currentTime, 0.5);
  }

  /** Everything continuous goes quiet (menu, pause). */
  hush() {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    for (const g of [this.engGain, this.screechGain, this.windGain, this.rainGain]) g.gain.setTargetAtTime(0, t, 0.1);
  }

  private env(g: GainNode, peak: number, attack: number, hold: number, release: number, at = 0) {
    const t = this.ctx!.currentTime + at;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + attack);
    g.gain.setValueAtTime(peak, t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
    return t + attack + hold + release;
  }

  private tone(type: OscillatorType, freq: number, peak: number, dur: number, at = 0, pan = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    o.connect(g).connect(p).connect(this.master);
    const end = this.env(g, peak, 0.01, dur, 0.08, at);
    o.start(ctx.currentTime + at);
    o.stop(end + 0.05);
  }

  /** Two-tone car horn. volume 0..1, pan -1..1, pitch ~0.8..1.4. */
  horn(duration: number, volume: number, pan: number, pitch = 1) {
    const ctx = this.ctx;
    if (!ctx || volume <= 0.01) return;
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    lp.connect(g).connect(p).connect(this.master);
    const end = this.env(g, 0.16 * volume, 0.015, duration, 0.06);
    for (const f of [415 * pitch, 520 * pitch]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(lp);
      o.start();
      o.stop(end + 0.05);
    }
  }

  /** Your horn: starts now and keeps sounding until hornStop() (same sound as horn()). */
  hornStart(pitch = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    this.hornStop(true);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const g = ctx.createGain();
    lp.connect(g).connect(this.master);
    const t = ctx.currentTime;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.015);
    const oscs = [415 * pitch, 520 * pitch].map((f) => {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.connect(lp);
      o.start(t);
      return o;
    });
    this.playerHorn = { g, oscs, started: t };
  }

  /** Let go of your horn. A quick tap still sounds for a moment (`now` = cut it right away). */
  hornStop(now = false) {
    const h = this.playerHorn;
    const ctx = this.ctx;
    if (!h || !ctx) return;
    this.playerHorn = null;
    const end = Math.max(ctx.currentTime, now ? 0 : h.started + 0.22);
    h.g.gain.cancelScheduledValues(end);
    h.g.gain.setValueAtTime(0.16, end);
    h.g.gain.exponentialRampToValueAtTime(0.0001, end + 0.06);
    for (const o of h.oscs) o.stop(end + 0.08);
  }

  /** Fetch the recorded voices in the background (they're used as soon as each one is in). */
  private async loadVoices(ctx: AudioContext) {
    const base = `${import.meta.env.BASE_URL}voices/`;
    try {
      const res = await fetch(`${base}voices.json`);
      if (!res.ok) return;
      const index = (await res.json()) as VoiceIndex;
      this.voiceIndex = index;
      for (const [id, v] of Object.entries(index.voices)) {
        const data = await (await fetch(base + v.file)).arrayBuffer();
        this.voiceBufs.set(id, await ctx.decodeAudioData(data));
      }
    } catch { /* no recordings: everyone babbles */ }
  }

  /**
   * Say `text` in recorded voice `voice` (f1/f2 women, m1/m2 men, p = you).
   * `rate` nudges the pitch so not everyone with the same voice sounds
   * identical; `muffled` = from inside a car. Returns false if there's no
   * recording of that line (yet), so the caller can babble instead.
   */
  speak(text: string, voice: string, volume: number, pan: number, rate = 1, muffled = false): boolean {
    const ctx = this.ctx;
    const clip = this.voiceIndex?.voices[voice]?.clips[text];
    const buf = this.voiceBufs.get(voice);
    if (!ctx || !clip || !buf) {
      if (this.voiceIndex && !clip && import.meta.env.DEV && !this.unrecorded.has(text)) {
        this.unrecorded.add(text);
        console.warn(`No recording of "${text}" (${voice}): run tools/voices (node make-voices.ts)`);
      }
      return false;
    }
    if (volume <= 0.01) return true; // too far away to hear
    const now = ctx.currentTime;
    this.talking = this.talking.filter((end) => end > now);
    if (this.talking.length >= MAX_VOICES) return true; // lost in the crowd
    const [at, dur] = clip;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = volume;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    let node: AudioNode = src;
    if (muffled) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 3200;
      src.connect(lp);
      node = lp;
    }
    node.connect(g).connect(p).connect(this.master);
    // (A little early and a little long: the clips have silence around them, and MP3 shifts them slightly.)
    src.start(now + 0.01, Math.max(0, at - 0.04), dur + 0.12);
    this.talking.push(now + (dur + 0.1) / rate);
    return true;
  }

  /**
   * A pedestrian's voice: synthesised babble (a buzzy source through two vowel
   * formant filters), a syllable at a time. Angry = loud, fast and choppy;
   * sorry = softer, with a falling, apologetic tune; yelp = one rising "aah!".
   */
  voice(kind: 'angry' | 'sorry' | 'yelp', volume: number, pan: number, pitch = 1) {
    const ctx = this.ctx;
    if (!ctx || volume <= 0.01) return;
    const out = ctx.createGain();
    out.gain.value = (kind === 'sorry' ? 0.9 : 1.5) * volume;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    out.connect(p).connect(this.master);
    const vowels = [[730, 1090], [530, 1840], [300, 870], [660, 1720], [400, 2000]];
    const n = kind === 'angry' ? 4 + Math.floor(Math.random() * 3) : kind === 'sorry' ? 2 + Math.floor(Math.random() * 3) : 1;
    const base = 150 * pitch;
    let t = ctx.currentTime + 0.02;
    for (let i = 0; i < n; i++) {
      const dur = kind === 'angry' ? 0.07 + Math.random() * 0.07 : kind === 'sorry' ? 0.1 + Math.random() * 0.07 : 0.32;
      const f0 = kind === 'angry' ? base * (1.15 + Math.random() * 0.45) : kind === 'sorry' ? base * (1.3 - i * 0.08) : base * 1.5;
      const f1 = kind === 'angry' ? f0 * (0.8 + Math.random() * 0.4) : kind === 'sorry' ? f0 * 0.88 : f0 * 1.7;
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.linearRampToValueAtTime(f1, t + dur);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.35, t + 0.015);
      g.gain.setValueAtTime(0.35, t + dur);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.05);
      const v = vowels[Math.floor(Math.random() * vowels.length)];
      for (const [f, q] of [[v[0], 6], [v[1], 9]]) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f * (pitch > 1.3 ? 1.15 : 1);
        bp.Q.value = q;
        o.connect(bp).connect(g);
      }
      g.connect(out);
      o.start(t);
      o.stop(t + dur + 0.08);
      t += dur + (kind === 'angry' ? 0.012 + Math.random() * 0.03 : 0.04 + Math.random() * 0.05);
    }
  }

  crash(intensity: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500 + intensity * 1500;
    const g = ctx.createGain();
    src.connect(lp).connect(g).connect(this.master);
    const end = this.env(g, 0.5 * Math.min(1, intensity), 0.005, 0.02, 0.25 + intensity * 0.3);
    src.start();
    src.stop(end);
    this.tone('triangle', 70 + intensity * 30, 0.25 * intensity, 0.05);
  }

  count() { this.tone('square', 660, 0.08, 0.1); }
  /** Indicator relay: "tick" when the lamp lights, softer "tock" when it goes off. */
  tick(on: boolean) { this.tone('square', on ? 1250 : 950, 0.045, 0.012); }
  go() { this.tone('square', 990, 0.1, 0.35); }
  /** A car alarm going off: whooping two-tone for about three seconds. */
  alarm(volume: number, pan: number) {
    if (volume < 0.02) return;
    for (let i = 0; i < 14; i++) this.tone('square', i % 2 ? 1500 : 1050, 0.05 * volume, 0.2, i * 0.22, pan);
  }

  /** Headlight flash: the stalk clicking twice. */
  flash() {
    this.tone('square', 1900, 0.035, 0.018);
    this.tone('square', 1500, 0.03, 0.018, 0.2);
  }

  ping() { this.tone('sine', 880, 0.08, 0.06); this.tone('sine', 1320, 0.06, 0.08, 0.08); }

  success() {
    [523, 659, 784, 1047].forEach((f, i) => this.tone('triangle', f, 0.14, 0.12, i * 0.11));
    this.tone('triangle', 1319, 0.12, 0.4, 0.45);
  }

  fail() {
    [392, 330, 262].forEach((f, i) => this.tone('sawtooth', f, 0.07, 0.22, i * 0.25));
  }

  stolen() {
    this.tone('square', 330, 0.07, 0.12);
    this.tone('square', 247, 0.07, 0.25, 0.14);
  }

  /** A burst of filtered noise (thuds, cracks, scrapes). */
  private burst(type: BiquadFilterType, freq: number, q: number, peak: number, dur: number, at = 0, pan = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.master);
    const end = this.env(g, peak, 0.004, 0.01, dur, at);
    src.start(ctx.currentTime + at, Math.random() * 0.5);
    src.stop(end + 0.02);
  }

  /** Your boot on a car door: a hollow metal "dung". */
  kick() {
    this.burst('lowpass', 900, 1, 0.45, 0.12);
    this.tone('triangle', 140, 0.22, 0.04);
    this.tone('sine', 95, 0.18, 0.08, 0.01);
  }

  /** A side mirror snapping off: a crack and the glass tinkling. */
  mirror() {
    this.burst('highpass', 2500, 0.8, 0.4, 0.06);
    this.tone('square', 1800, 0.05, 0.02);
    for (let i = 0; i < 6; i++) this.tone('sine', 3000 + Math.random() * 3500, 0.025, 0.02, 0.05 + i * 0.045 + Math.random() * 0.03);
  }

  /** Metal along metal (a guardrail, a car's flank). */
  scrape() {
    this.burst('bandpass', 1700, 3, 0.25, 0.3);
    this.burst('bandpass', 3400, 5, 0.12, 0.25, 0.05);
  }

  /** Hitting a pothole or debris. */
  thud() {
    this.burst('lowpass', 260, 1, 0.5, 0.15);
    this.tone('sine', 60, 0.3, 0.06);
  }

  /** A traffic cone bouncing off the bike: hollow plastic. */
  cone() {
    this.tone('triangle', 420, 0.12, 0.03);
    this.tone('triangle', 310, 0.08, 0.04, 0.09);
  }

  /** Kicking a lorry: it doesn't notice, you bounce off. */
  bounce() {
    this.burst('lowpass', 500, 1, 0.5, 0.2);
    this.tone('sine', 55, 0.35, 0.12);
    this.tone('triangle', 200, 0.08, 0.05, 0.06);
  }

  /** The combo going up a tier. */
  combo(tier: number) {
    const base = 520 * 2 ** (tier / 12);
    [0, 4, 7, 12].forEach((s, i) => this.tone('triangle', base * 2 ** (s / 12), 0.07, 0.05, i * 0.05));
  }

  /** A car going past close (pan = which side). */
  whoosh(volume: number, pan: number) {
    const ctx = this.ctx;
    if (!ctx || volume < 0.02) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = 'bandpass';
    f.Q.value = 1.2;
    const t = ctx.currentTime;
    f.frequency.setValueAtTime(500, t);
    f.frequency.exponentialRampToValueAtTime(1400, t + 0.15);
    f.frequency.exponentialRampToValueAtTime(380, t + 0.5);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.25 * volume, t + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    src.connect(f).connect(g).connect(p).connect(this.master);
    src.start(t, Math.random() * 0.4);
    src.stop(t + 0.6);
  }

  /** Thunder after the lightning: a crack, then a long low rumble. */
  thunder(distance: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const at = 0.3 + distance * 2.5;
    const near = 1 - distance;
    if (near > 0.5) this.burst('highpass', 1200, 0.7, 0.25 * near, 0.25, at);
    for (let i = 0; i < 4; i++) this.burst('lowpass', 90 + Math.random() * 80, 0.8, (0.35 + Math.random() * 0.2) * (0.4 + near * 0.6), 0.9 + Math.random() * 0.8, at + i * 0.35 + Math.random() * 0.2);
  }
}
