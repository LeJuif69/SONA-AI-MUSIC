import type { WaveformType } from '../types/music';

// Cache warm analog saturation curves per drive factor
const curveCache = new Map<number, Float32Array<ArrayBuffer>>();

export function getWarmthCurve(drive = 0.25): Float32Array<ArrayBuffer> {
  const key = Math.round(drive * 100);
  if (curveCache.has(key)) return curveCache.get(key)!;
  const samples = 1024;
  const buffer = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buffer);
  const k = Math.max(0.1, drive * 18);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((1 + k) * x) / (1 + k * Math.abs(x));
  }
  curveCache.set(key, curve);
  return curve;
}

export function triggerSynthVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  durationSec: number,
  wave: WaveformType,
  gainAmount: number,
  cutoffHz: number,
  attack = 0.015,
  detuneCents = 0
) {
  const osc = ctx.createOscillator();
  const filter = ctx.createBiquadFilter();
  const amp = ctx.createGain();

  osc.type = wave;
  osc.frequency.setValueAtTime(freq, startTime);
  if (detuneCents !== 0) {
    osc.detune.setValueAtTime(detuneCents, startTime);
  }

  filter.type = 'lowpass';
  filter.frequency.setValueAtTime(Math.max(120, cutoffHz), startTime);
  filter.Q.setValueAtTime(1.1, startTime);

  const safeGain = Math.max(0.001, gainAmount);
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(safeGain, startTime + Math.min(attack, durationSec * 0.4));
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(0.05, durationSec));

  osc.connect(filter);
  filter.connect(amp);
  amp.connect(dest);

  osc.start(startTime);
  osc.stop(startTime + durationSec + 0.04);
}

/**
 * Acoustic Grand Piano: inharmonic multi-partial additive synthesis + hammer click + dynamic brightness envelope
 */
export function triggerAcousticPiano(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.8,
  gainScale = 0.18
) {
  const v = Math.max(0.15, Math.min(1.0, velocity));
  const dur = Math.max(0.16, durationSec);
  const filter = ctx.createBiquadFilter();
  filter.type = 'lowpass';
  const brightHz = Math.min(8200, 1200 + v * 4600);
  filter.frequency.setValueAtTime(brightHz, startTime);
  filter.frequency.exponentialRampToValueAtTime(Math.max(480, brightHz * 0.34), startTime + Math.min(0.65, dur));
  filter.Q.setValueAtTime(0.75, startTime);

  const masterAmp = ctx.createGain();
  masterAmp.gain.setValueAtTime(0.0001, startTime);
  masterAmp.gain.linearRampToValueAtTime(gainScale * v, startTime + 0.006);
  masterAmp.gain.exponentialRampToValueAtTime(Math.max(0.001, gainScale * v * 0.42), startTime + Math.min(0.35, dur * 0.45));
  masterAmp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.18);

  filter.connect(masterAmp);
  masterAmp.connect(dest);

  const partials: { mult: number; wave: OscillatorType; amp: number; detune: number }[] = [
    { mult: 1, wave: 'triangle', amp: 0.62, detune: -1.5 },
    { mult: 1, wave: 'sine', amp: 0.38, detune: 1.5 },
    { mult: 2, wave: 'sine', amp: 0.24 * v, detune: 2.2 },
    { mult: 3, wave: 'sine', amp: 0.11 * v, detune: -2.0 },
  ];

  partials.forEach((p) => {
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = p.wave;
    osc.frequency.setValueAtTime(freq * p.mult, startTime);
    osc.detune.setValueAtTime(p.detune, startTime);
    g.gain.setValueAtTime(p.amp, startTime);
    osc.connect(g);
    g.connect(filter);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.22);
  });

  // Felt hammer attack transient
  const click = ctx.createBufferSource();
  click.buffer = noiseBuffer;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.setValueAtTime(2200, startTime);
  bp.Q.setValueAtTime(1.4, startTime);
  const cg = ctx.createGain();
  cg.gain.setValueAtTime(0.045 * v * gainScale * 4, startTime);
  cg.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.018);
  click.connect(bp);
  bp.connect(cg);
  cg.connect(dest);
  click.start(startTime);
  click.stop(startTime + 0.025);
}

/**
 * Expressive Clean Electric Guitar (Makossa / Afro-Gospel / Neo-Soul)
 * Dual detuned plucked strings + pickup resonant body + stereo chorus shimmer
 */
export function triggerElectricGuitar(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.8,
  gainScale = 0.16
) {
  const v = Math.max(0.15, Math.min(1.0, velocity));
  const dur = Math.max(0.12, durationSec);

  const pickup = ctx.createBiquadFilter();
  pickup.type = 'lowpass';
  pickup.frequency.setValueAtTime(4800 * (0.6 + 0.4 * v), startTime);
  pickup.frequency.exponentialRampToValueAtTime(1150, startTime + Math.min(0.4, dur));
  pickup.Q.setValueAtTime(2.4, startTime); // Strat-style pickup presence peak

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(gainScale * v, startTime + 0.004);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.001, gainScale * v * 0.35), startTime + dur * 0.55);
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.08);

  pickup.connect(amp);
  amp.connect(dest);

  [-6, 6].forEach((detune, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx === 0 ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.detune.setValueAtTime(detune, startTime);
    const og = ctx.createGain();
    og.gain.setValueAtTime(idx === 0 ? 0.52 : 0.48, startTime);
    osc.connect(og);
    og.connect(pickup);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.1);
  });

  // Subtle pick transient
  const pick = ctx.createBufferSource();
  pick.buffer = noiseBuffer;
  const hp = ctx.createBiquadFilter();
  hp.type = 'bandpass';
  hp.frequency.setValueAtTime(3200, startTime);
  const pg = ctx.createGain();
  pg.gain.setValueAtTime(0.06 * v * gainScale * 4, startTime);
  pg.gain.exponentialRampToValueAtTime(0.0001, startTime + 0.014);
  pick.connect(hp);
  hp.connect(pg);
  pg.connect(dest);
  pick.start(startTime);
  pick.stop(startTime + 0.02);
}

/**
 * Warm Fingered Electric Bass with fret attack and harmonic richness
 */
export function triggerWarmElectricBass(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.88,
  gainScale = 0.34
) {
  const v = Math.max(0.2, Math.min(1.0, velocity));
  const dur = Math.max(0.1, durationSec);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(1150 * (0.7 + 0.4 * v), startTime);
  lpf.frequency.exponentialRampToValueAtTime(290, startTime + Math.min(0.22, dur));
  lpf.Q.setValueAtTime(1.3, startTime);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(gainScale * v, startTime + 0.008);
  amp.gain.exponentialRampToValueAtTime(Math.max(0.001, gainScale * v * 0.68), startTime + Math.min(0.18, dur * 0.5));
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.04);

  lpf.connect(amp);
  amp.connect(dest);

  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(freq, startTime);
  const subG = ctx.createGain();
  subG.gain.setValueAtTime(0.75, startTime);

  const body = ctx.createOscillator();
  body.type = 'triangle';
  body.frequency.setValueAtTime(freq * 2, startTime);
  const bodyG = ctx.createGain();
  bodyG.gain.setValueAtTime(0.32, startTime);

  sub.connect(subG);
  body.connect(bodyG);
  subG.connect(lpf);
  bodyG.connect(lpf);

  sub.start(startTime);
  body.start(startTime);
  sub.stop(startTime + dur + 0.06);
  body.stop(startTime + dur + 0.06);
}

/**
 * Hammond B3 Gospel Organ: drawbar additive synthesis + Leslie rotary vibrato
 */
export function triggerHammondOrgan(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.72,
  gainScale = 0.13
) {
  const v = Math.max(0.2, Math.min(1.0, velocity));
  const dur = Math.max(0.15, durationSec);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(3400, startTime);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(gainScale * v, startTime + 0.018);
  amp.gain.setValueAtTime(gainScale * v * 0.85, Math.max(startTime + 0.02, startTime + dur - 0.05));
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.08);

  // Leslie rotary LFO modulation
  const leslieLfo = ctx.createOscillator();
  leslieLfo.type = 'sine';
  leslieLfo.frequency.setValueAtTime(5.6, startTime);
  const leslieDepth = ctx.createGain();
  leslieDepth.gain.setValueAtTime(0.018 * gainScale, startTime);
  leslieLfo.connect(leslieDepth);
  leslieDepth.connect(amp.gain);

  lpf.connect(amp);
  amp.connect(dest);

  const drawbars = [
    { mult: 0.5, level: 0.36 },
    { mult: 1, level: 0.55 },
    { mult: 2, level: 0.35 },
    { mult: 3, level: 0.2 },
    { mult: 4, level: 0.14 },
  ];

  drawbars.forEach((d) => {
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * d.mult, startTime);
    const dg = ctx.createGain();
    dg.gain.setValueAtTime(d.level, startTime);
    osc.connect(dg);
    dg.connect(lpf);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.1);
  });

  leslieLfo.start(startTime);
  leslieLfo.stop(startTime + dur + 0.1);
}

/**
 * Lush Strings & Atmospheric Pad Ensemble
 */
export function triggerOrchestralStrings(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.65,
  gainScale = 0.09
) {
  const v = Math.max(0.2, Math.min(1.0, velocity));
  const dur = Math.max(0.3, durationSec);

  const lpf = ctx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.setValueAtTime(2400, startTime);
  lpf.Q.setValueAtTime(0.7, startTime);

  const amp = ctx.createGain();
  const atk = Math.min(0.24, dur * 0.38);
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(gainScale * v, startTime + atk);
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.25);

  lpf.connect(amp);
  amp.connect(dest);

  [-9, 0, 9].forEach((det) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.detune.setValueAtTime(det, startTime);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.33, startTime);
    osc.connect(g);
    g.connect(lpf);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.3);
  });
}

/**
 * Gospel Backing Choir Formant Pad (vowel-shaped Ah/Oh vocal ensemble with natural vibrato)
 */
export function triggerGospelChoirVoice(
  ctx: BaseAudioContext,
  dest: AudioNode,
  freq: number,
  startTime: number,
  durationSec: number,
  velocity = 0.78,
  gainScale = 0.14
) {
  const v = Math.max(0.2, Math.min(1.0, velocity));
  const dur = Math.max(0.25, durationSec);

  const amp = ctx.createGain();
  const atk = Math.min(0.14, dur * 0.3);
  amp.gain.setValueAtTime(0.0001, startTime);
  amp.gain.linearRampToValueAtTime(gainScale * v, startTime + atk);
  amp.gain.exponentialRampToValueAtTime(0.0001, startTime + dur + 0.18);
  amp.connect(dest);

  // Parallel vocal vowel formants ("Ah/Oh" choir blend)
  const formants = [
    { freq: 680, q: 5.5, gain: 0.65 },
    { freq: 1180, q: 7.5, gain: 0.45 },
    { freq: 2550, q: 9.0, gain: 0.22 },
  ];

  const formantSum = ctx.createGain();
  formantSum.gain.setValueAtTime(1.0, startTime);

  formants.forEach((f) => {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(f.freq, startTime);
    bp.Q.setValueAtTime(f.q, startTime);
    const fg = ctx.createGain();
    fg.gain.setValueAtTime(f.gain, startTime);
    formantSum.connect(bp);
    bp.connect(fg);
    fg.connect(amp);
  });

  // Vibrato LFO for organic choral phrasing
  const vib = ctx.createOscillator();
  vib.type = 'sine';
  vib.frequency.setValueAtTime(5.2, startTime);
  const vibGain = ctx.createGain();
  vibGain.gain.setValueAtTime(11, startTime); // +-11 cents
  vib.connect(vibGain);

  [-7, 7].forEach((det) => {
    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, startTime);
    osc.detune.setValueAtTime(det, startTime);
    vibGain.connect(osc.detune);
    const og = ctx.createGain();
    og.gain.setValueAtTime(0.5, startTime);
    osc.connect(og);
    og.connect(formantSum);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.22);
  });

  vib.start(startTime);
  vib.stop(startTime + dur + 0.22);
}

/**
 * Organic Live Drum Kit + African Makossa Percussion (Shaker, Conga, Agogo Bell)
 */
export function triggerDrumAndPercHit(
  ctx: BaseAudioContext,
  dest: AudioNode,
  noiseBuffer: AudioBuffer,
  kind: 'kick' | 'snare' | 'hihat' | 'clap' | 'shaker' | 'conga' | 'bell',
  time: number,
  gainScale = 1
) {
  if (kind === 'kick') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(142, time);
    osc.frequency.exponentialRampToValueAtTime(44, time + 0.13);
    gain.gain.setValueAtTime(0.88 * gainScale, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.26);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + 0.28);

    // Beater punch transient
    const click = ctx.createBufferSource();
    click.buffer = noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'bandpass';
    lp.frequency.setValueAtTime(2600, time);
    const cg = ctx.createGain();
    cg.gain.setValueAtTime(0.18 * gainScale, time);
    cg.gain.exponentialRampToValueAtTime(0.001, time + 0.015);
    click.connect(lp);
    lp.connect(cg);
    cg.connect(dest);
    click.start(time);
    click.stop(time + 0.02);
    return;
  }

  if (kind === 'snare') {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2100, time);
    filter.Q.setValueAtTime(0.9, time);
    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.42 * gainScale, time);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, time + 0.17);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(dest);
    noise.start(time);
    noise.stop(time + 0.18);

    const body = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(195, time);
    body.frequency.exponentialRampToValueAtTime(110, time + 0.08);
    bodyGain.gain.setValueAtTime(0.36 * gainScale, time);
    bodyGain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
    body.connect(bodyGain);
    bodyGain.connect(dest);
    body.start(time);
    body.stop(time + 0.12);
    return;
  }

  if (kind === 'hihat') {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7600, time);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.18 * gainScale, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.048);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    noise.start(time);
    noise.stop(time + 0.055);
    return;
  }

  if (kind === 'shaker') {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(5400, time);
    bp.Q.setValueAtTime(1.8, time);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, time);
    gain.gain.linearRampToValueAtTime(0.14 * gainScale, time + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.068);
    noise.connect(bp);
    bp.connect(gain);
    gain.connect(dest);
    noise.start(time);
    noise.stop(time + 0.075);
    return;
  }

  if (kind === 'conga') {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(310, time);
    osc.frequency.exponentialRampToValueAtTime(195, time + 0.075);
    gain.gain.setValueAtTime(0.38 * gainScale, time);
    gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(time);
    osc.stop(time + 0.17);
    return;
  }

  if (kind === 'bell') {
    // African Agogo / Cowbell dual metallic partials
    [560, 845].forEach((f, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(f, time);
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(f * 1.1, time);
      bp.Q.setValueAtTime(3.2, time);
      const g = ctx.createGain();
      g.gain.setValueAtTime((idx === 0 ? 0.14 : 0.09) * gainScale, time);
      g.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
      osc.connect(bp);
      bp.connect(g);
      g.connect(dest);
      osc.start(time);
      osc.stop(time + 0.15);
    });
    return;
  }

  // Clap
  [0, 0.014, 0.028].forEach((offset, idx) => {
    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1320, time + offset);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime((idx === 2 ? 0.34 : 0.2) * gainScale, time + offset);
    gain.gain.exponentialRampToValueAtTime(0.001, time + offset + (idx === 2 ? 0.15 : 0.025));
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    noise.start(time + offset);
    noise.stop(time + offset + 0.16);
  });
}
