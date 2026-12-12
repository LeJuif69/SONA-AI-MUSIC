import {
  getWarmthCurve,
  triggerAcousticPiano,
  triggerDrumAndPercHit,
  triggerElectricGuitar,
  triggerGospelChoirVoice,
  triggerHammondOrgan,
  triggerOrchestralStrings,
  triggerSynthVoice,
  triggerWarmElectricBass,
} from './instruments';
import type {
  CompositionSection,
  MasteringSettings,
  MidiNoteEvent,
  StudioChannel,
  StudioProject,
  SynthPreset,
  TrackRecord,
  WaveformType,
} from '../types/music';

export interface StemMuteState {
  drums: boolean;
  bass: boolean;
  chords: boolean;
  melody: boolean;
  vocals: boolean;
}

export const DEFAULT_MASTERING_SETTINGS: MasteringSettings = {
  eqLowDb: 1.5,
  eqPresenceDb: 1.2,
  eqAirDb: 1.5,
  stereoWidth: 1.15,
  warmth: 0.22,
  compThresholdDb: -13,
  limiterCeilingDb: -1.0,
  targetGain: 0.96,
};

interface ChannelNodeChain {
  input: BiquadFilterNode;
  low: BiquadFilterNode;
  mid: BiquadFilterNode;
  high: BiquadFilterNode;
  pan: StereoPannerNode;
  gain: GainNode;
  reverbSend: GainNode;
}

interface MasteringBusNodes {
  input: GainNode;
  eqLow: BiquadFilterNode;
  eqPresence: BiquadFilterNode;
  eqAir: BiquadFilterNode;
  shaper: WaveShaperNode;
  midGain: GainNode;
  sideGain: GainNode;
  compressor: DynamicsCompressorNode;
  masterGain: GainNode;
  limiter: DynamicsCompressorNode;
}

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function createImpulseResponse(ctx: BaseAudioContext, durationSec = 2.0, decay = 2.4): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch++) {
    const channelData = impulse.getChannelData(ch);
    for (let i = 0; i < length; i++) {
      const env = Math.pow(1 - i / length, decay);
      channelData[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

function createNoiseBuffer(ctx: BaseAudioContext, durationSec = 0.5): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * durationSec);
  const buffer = ctx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) {
    data[i] = Math.random() * 2 - 1;
  }
  return buffer;
}

export function encodeAudioBufferToWav(buffer: AudioBuffer): Blob {
  const numChannels = buffer.numberOfChannels;
  const sampleRate = buffer.sampleRate;
  const length = buffer.length * numChannels * 2;
  const arrayBuffer = new ArrayBuffer(44 + length);
  const view = new DataView(arrayBuffer);

  const writeString = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeString(0, 'RIFF');
  view.setUint32(4, 36 + length, true);
  writeString(8, 'WAVE');
  writeString(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true);
  view.setUint16(32, numChannels * 2, true);
  view.setUint16(34, 16, true);
  writeString(36, 'data');
  view.setUint32(40, length, true);

  let offset = 44;
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch++) {
    channels.push(buffer.getChannelData(ch));
  }

  for (let i = 0; i < buffer.length; i++) {
    for (let ch = 0; ch < numChannels; ch++) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

interface PlaybackStateListener {
  (state: { isPlaying: boolean; currentTime: number; duration: number; currentStep: number }): void;
}

class SonaAudioEngine {
  private ctx: AudioContext | null = null;
  private masterBus: MasteringBusNodes | null = null;
  private analyser: AnalyserNode | null = null;
  private reverbNode: ConvolverNode | null = null;
  private reverbWetGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private schedulerTimer: number | null = null;
  private isPlaying = false;
  private mode: 'track' | 'studio' = 'track';

  private currentTrack: TrackRecord | null = null;
  private currentProject: StudioProject | null = null;
  private studioChains = new Map<string, ChannelNodeChain>();
  private stemMutes: StemMuteState = {
    drums: false,
    bass: false,
    chords: false,
    melody: false,
    vocals: false,
  };
  private mastering: MasteringSettings = { ...DEFAULT_MASTERING_SETTINGS };

  private currentStepIndex = 0;
  private totalSteps = 64;
  private nextStepTime = 0;
  private stepDurationSec = 0.125;
  private activeVocalSources: AudioBufferSourceNode[] = [];
  private decodedBufferCache = new Map<string, AudioBuffer>();
  private volume = 0.88;

  private listeners = new Set<PlaybackStateListener>();

  private buildMasteringBus(ctx: BaseAudioContext, settings: MasteringSettings, outputTarget: AudioNode): MasteringBusNodes {
    const input = ctx.createGain();
    input.gain.setValueAtTime(1.0, ctx.currentTime);

    const eqLow = ctx.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.setValueAtTime(110, ctx.currentTime);
    eqLow.gain.setValueAtTime(settings.eqLowDb, ctx.currentTime);

    const eqPresence = ctx.createBiquadFilter();
    eqPresence.type = 'peaking';
    eqPresence.frequency.setValueAtTime(2800, ctx.currentTime);
    eqPresence.Q.setValueAtTime(0.9, ctx.currentTime);
    eqPresence.gain.setValueAtTime(settings.eqPresenceDb, ctx.currentTime);

    const eqAir = ctx.createBiquadFilter();
    eqAir.type = 'highshelf';
    eqAir.frequency.setValueAtTime(8500, ctx.currentTime);
    eqAir.gain.setValueAtTime(settings.eqAirDb, ctx.currentTime);

    const shaper = ctx.createWaveShaper();
    shaper.curve = getWarmthCurve(settings.warmth);
    shaper.oversample = '2x';

    // Mid / Side Stereo Width matrix: M = (L+R)*0.5, S = (L-R)*0.5 * width
    const splitter = ctx.createChannelSplitter(2);
    const merger = ctx.createChannelMerger(2);
    const midSum = ctx.createGain();
    midSum.gain.setValueAtTime(0.5, ctx.currentTime);
    const midInv = ctx.createGain();
    midInv.gain.setValueAtTime(0.5, ctx.currentTime);

    const sideL = ctx.createGain();
    sideL.gain.setValueAtTime(0.5, ctx.currentTime);
    const sideR = ctx.createGain();
    sideR.gain.setValueAtTime(-0.5, ctx.currentTime);

    const midGain = ctx.createGain();
    midGain.gain.setValueAtTime(1.0, ctx.currentTime);
    const sideGain = ctx.createGain();
    sideGain.gain.setValueAtTime(settings.stereoWidth, ctx.currentTime);
    const sideInvertOut = ctx.createGain();
    sideInvertOut.gain.setValueAtTime(-1.0, ctx.currentTime);

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(settings.compThresholdDb, ctx.currentTime);
    compressor.knee.setValueAtTime(14, ctx.currentTime);
    compressor.ratio.setValueAtTime(3.2, ctx.currentTime);
    compressor.attack.setValueAtTime(0.008, ctx.currentTime);
    compressor.release.setValueAtTime(0.18, ctx.currentTime);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(settings.targetGain * this.volume, ctx.currentTime);

    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.setValueAtTime(settings.limiterCeilingDb, ctx.currentTime);
    limiter.knee.setValueAtTime(0, ctx.currentTime);
    limiter.ratio.setValueAtTime(20, ctx.currentTime);
    limiter.attack.setValueAtTime(0.001, ctx.currentTime);
    limiter.release.setValueAtTime(0.06, ctx.currentTime);

    input.connect(eqLow);
    eqLow.connect(eqPresence);
    eqPresence.connect(eqAir);
    eqAir.connect(shaper);
    shaper.connect(splitter);

    splitter.connect(midSum, 0);
    splitter.connect(midInv, 1);
    midSum.connect(midGain);
    midInv.connect(midGain);

    splitter.connect(sideL, 0);
    splitter.connect(sideR, 1);
    sideL.connect(sideGain);
    sideR.connect(sideGain);

    // Recombine L = M + S, R = M - S
    midGain.connect(merger, 0, 0);
    sideGain.connect(merger, 0, 0);
    midGain.connect(merger, 0, 1);
    sideGain.connect(sideInvertOut);
    sideInvertOut.connect(merger, 0, 1);

    merger.connect(compressor);
    compressor.connect(masterGain);
    masterGain.connect(limiter);
    limiter.connect(outputTarget);

    return {
      input,
      eqLow,
      eqPresence,
      eqAir,
      shaper,
      midGain,
      sideGain,
      compressor,
      masterGain,
      limiter,
    };
  }

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 256;
      this.analyser.smoothingTimeConstant = 0.82;
      this.analyser.connect(this.ctx.destination);

      this.masterBus = this.buildMasteringBus(this.ctx, this.mastering, this.analyser);

      this.reverbNode = this.ctx.createConvolver();
      this.reverbNode.buffer = createImpulseResponse(this.ctx, 2.0, 2.4);
      this.reverbWetGain = this.ctx.createGain();
      this.reverbWetGain.gain.setValueAtTime(0.28, this.ctx.currentTime);

      this.reverbNode.connect(this.reverbWetGain);
      this.reverbWetGain.connect(this.masterBus.input);

      this.noiseBuffer = createNoiseBuffer(this.ctx, 0.45);
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  public subscribe(fn: PlaybackStateListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emitState() {
    const duration = this.totalSteps * this.stepDurationSec;
    const currentTime = Math.min(duration, this.currentStepIndex * this.stepDurationSec);
    this.listeners.forEach((fn) =>
      fn({
        isPlaying: this.isPlaying,
        currentTime,
        duration,
        currentStep: this.currentStepIndex,
      })
    );
  }

  public setVolume(val: number) {
    this.volume = Math.max(0, Math.min(1.2, val));
    if (this.masterBus && this.ctx) {
      this.masterBus.masterGain.gain.setTargetAtTime(this.mastering.targetGain * this.volume, this.ctx.currentTime, 0.02);
    }
  }

  public getMastering(): MasteringSettings {
    return { ...this.mastering };
  }

  public setMastering(next: MasteringSettings) {
    this.mastering = { ...next };
    if (this.masterBus && this.ctx) {
      const t = this.ctx.currentTime;
      this.masterBus.eqLow.gain.setTargetAtTime(next.eqLowDb, t, 0.03);
      this.masterBus.eqPresence.gain.setTargetAtTime(next.eqPresenceDb, t, 0.03);
      this.masterBus.eqAir.gain.setTargetAtTime(next.eqAirDb, t, 0.03);
      this.masterBus.sideGain.gain.setTargetAtTime(next.stereoWidth, t, 0.03);
      this.masterBus.shaper.curve = getWarmthCurve(next.warmth);
      this.masterBus.compressor.threshold.setTargetAtTime(next.compThresholdDb, t, 0.03);
      this.masterBus.limiter.threshold.setTargetAtTime(next.limiterCeilingDb, t, 0.03);
      this.masterBus.masterGain.gain.setTargetAtTime(next.targetGain * this.volume, t, 0.03);
    }
  }

  public setStemMutes(next: StemMuteState) {
    this.stemMutes = { ...next };
  }

  public getFrequencyData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteFrequencyData(target);
    return true;
  }

  public getTimeDomainData(target: Uint8Array<ArrayBuffer>): boolean {
    if (!this.analyser) return false;
    this.analyser.getByteTimeDomainData(target);
    return true;
  }

  private async getAudioBufferFromUrl(dataUrl: string): Promise<AudioBuffer | null> {
    if (this.decodedBufferCache.has(dataUrl)) {
      return this.decodedBufferCache.get(dataUrl)!;
    }
    try {
      const ctx = this.ensureContext();
      const resp = await fetch(dataUrl);
      const arr = await resp.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      this.decodedBufferCache.set(dataUrl, decoded);
      return decoded;
    } catch (e) {
      console.error('Failed to decode audio clip:', e);
      return null;
    }
  }

  private clearStudioChains() {
    this.studioChains.forEach((chain) => {
      try {
        chain.input.disconnect();
        chain.gain.disconnect();
        chain.reverbSend.disconnect();
      } catch {
        // ignore
      }
    });
    this.studioChains.clear();
  }

  public stop() {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.activeVocalSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    });
    this.activeVocalSources = [];
    this.clearStudioChains();
    this.isPlaying = false;
    this.currentStepIndex = 0;
    this.emitState();
  }

  public pause() {
    if (this.schedulerTimer !== null) {
      window.clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
    this.activeVocalSources.forEach((src) => {
      try {
        src.stop();
      } catch {
        // ignore
      }
    });
    this.activeVocalSources = [];
    this.clearStudioChains();
    this.isPlaying = false;
    this.emitState();
  }

  public seekToProgress(ratio: number) {
    if (this.mode !== 'track' || !this.currentTrack) return;
    const clamped = Math.max(0, Math.min(0.99, ratio));
    const targetStep = Math.floor(clamped * this.totalSteps);
    if (this.isPlaying) {
      void this.playTrack(this.currentTrack, targetStep);
    } else {
      this.currentStepIndex = targetStep;
      this.emitState();
    }
  }

  private scheduleVocalClips(
    ctx: BaseAudioContext,
    dest: AudioNode,
    rev: AudioNode | null,
    track: TrackRecord,
    playbackOffsetSec: number,
    decodedBuffers: { startSec: number; buffer: AudioBuffer }[]
  ) {
    const startOrigin = ctx.currentTime + 0.05;
    for (const item of decodedBuffers) {
      const clipEnd = item.startSec + item.buffer.duration;
      if (clipEnd <= playbackOffsetSec) continue;

      const src = ctx.createBufferSource();
      src.buffer = item.buffer;
      const vGain = ctx.createGain();
      vGain.gain.setValueAtTime(0.92, ctx.currentTime);
      src.connect(vGain);
      vGain.connect(dest);
      if (rev) vGain.connect(rev);

      if (playbackOffsetSec > item.startSec) {
        const internalOffset = playbackOffsetSec - item.startSec;
        src.start(startOrigin, internalOffset);
      } else {
        const delay = item.startSec - playbackOffsetSec;
        src.start(startOrigin + delay, 0);
      }
      this.activeVocalSources.push(src);
    }
  }

  public async playTrack(track: TrackRecord, startStep = 0) {
    const ctx = this.ensureContext();
    this.stop();

    this.mode = 'track';
    this.currentTrack = track;
    if (track.mastering) {
      this.setMastering(track.mastering);
    }

    const bpm = track.bpm || 120;
    this.stepDurationSec = 60 / bpm / 4;

    const totalBars = track.arrangement.sections.reduce((acc, s) => acc + Math.max(1, s.bars), 0);
    this.totalSteps = Math.max(16, totalBars * 16);
    this.currentStepIndex = Math.max(0, Math.min(this.totalSteps - 1, startStep));

    if (this.reverbWetGain) {
      this.reverbWetGain.gain.setValueAtTime(track.arrangement.synthPreset.reverbMix ?? 0.28, ctx.currentTime);
    }

    const playbackOffsetSec = this.currentStepIndex * this.stepDurationSec;

    // If an external full-song audio URL is attached (ACE-Step / YuE worker), play it directly
    if (track.fullSongAudioUrl && this.masterBus) {
      const buf = await this.getAudioBufferFromUrl(track.fullSongAudioUrl);
      if (buf) {
        this.totalSteps = Math.max(this.totalSteps, Math.round(buf.duration / this.stepDurationSec));
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.connect(this.masterBus.input);
        if (playbackOffsetSec < buf.duration) {
          src.start(ctx.currentTime + 0.05, playbackOffsetSec);
          this.activeVocalSources.push(src);
        }
        this.isPlaying = true;
        this.nextStepTime = ctx.currentTime + 0.05;
        this.schedulerTimer = window.setInterval(() => this.tickScheduler(true), 25);
        this.emitState();
        return;
      }
    }

    // Load section-aligned vocal clips or single vocal stem
    if (!this.stemMutes.vocals && this.masterBus) {
      const clipsToSchedule: { startSec: number; buffer: AudioBuffer }[] = [];
      if (track.sectionVocalClips && track.sectionVocalClips.length > 0) {
        for (const clip of track.sectionVocalClips) {
          const buf = await this.getAudioBufferFromUrl(clip.audioDataUrl);
          if (buf) clipsToSchedule.push({ startSec: clip.startSec, buffer: buf });
        }
      } else if (track.vocalAudioDataUrl) {
        const buf = await this.getAudioBufferFromUrl(track.vocalAudioDataUrl);
        if (buf) clipsToSchedule.push({ startSec: 0, buffer: buf });
      }
      if (clipsToSchedule.length > 0) {
        this.scheduleVocalClips(ctx, this.masterBus.input, this.reverbNode, track, playbackOffsetSec, clipsToSchedule);
      }
    }

    this.isPlaying = true;
    this.nextStepTime = ctx.currentTime + 0.05;
    this.schedulerTimer = window.setInterval(() => this.tickScheduler(false), 25);
    this.emitState();
  }

  private getOrCreateStudioChain(
    ctx: BaseAudioContext,
    ch: StudioChannel,
    anySolo: boolean,
    offlineDest?: AudioNode,
    offlineRev?: AudioNode
  ): AudioNode {
    const isAudible = !ch.dsp.mute && (!anySolo || ch.dsp.solo);
    const targetGain = isAudible ? ch.dsp.volume : 0;

    if (!offlineDest && this.studioChains.has(ch.id)) {
      const existing = this.studioChains.get(ch.id)!;
      const now = ctx.currentTime;
      existing.low.gain.setTargetAtTime(ch.dsp.eqLow, now, 0.02);
      existing.mid.gain.setTargetAtTime(ch.dsp.eqMid, now, 0.02);
      existing.high.gain.setTargetAtTime(ch.dsp.eqHigh, now, 0.02);
      existing.pan.pan.setTargetAtTime(Math.max(-1, Math.min(1, ch.dsp.pan)), now, 0.02);
      existing.gain.gain.setTargetAtTime(targetGain, now, 0.02);
      existing.reverbSend.gain.setTargetAtTime(ch.dsp.reverbSend * 0.65, now, 0.02);
      return existing.input;
    }

    const masterIn = offlineDest || this.masterBus!.input;
    const rev = offlineRev || this.reverbNode;

    const low = ctx.createBiquadFilter();
    low.type = 'lowshelf';
    low.frequency.setValueAtTime(180, ctx.currentTime);
    low.gain.setValueAtTime(ch.dsp.eqLow, ctx.currentTime);

    const mid = ctx.createBiquadFilter();
    mid.type = 'peaking';
    mid.frequency.setValueAtTime(1100, ctx.currentTime);
    mid.gain.setValueAtTime(ch.dsp.eqMid, ctx.currentTime);

    const high = ctx.createBiquadFilter();
    high.type = 'highshelf';
    high.frequency.setValueAtTime(4500, ctx.currentTime);
    high.gain.setValueAtTime(ch.dsp.eqHigh, ctx.currentTime);

    const pan = ctx.createStereoPanner();
    pan.pan.setValueAtTime(Math.max(-1, Math.min(1, ch.dsp.pan)), ctx.currentTime);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(targetGain, ctx.currentTime);

    const reverbSend = ctx.createGain();
    reverbSend.gain.setValueAtTime(ch.dsp.reverbSend * 0.65, ctx.currentTime);

    low.connect(mid);
    mid.connect(high);
    high.connect(pan);
    pan.connect(gain);
    gain.connect(masterIn);
    if (rev) {
      gain.connect(reverbSend);
      reverbSend.connect(rev);
    }

    if (!offlineDest) {
      this.studioChains.set(ch.id, { input: low, low, mid, high, pan, gain, reverbSend });
    }
    return low;
  }

  private playVocalAudioWithIdentityDsp(
    ctx: BaseAudioContext,
    dest: AudioNode,
    buf: AudioBuffer,
    ch: StudioChannel,
    startTime: number,
    loop = true
  ) {
    const pitchSemis = ch.dsp.pitchSemitones ?? 0;
    const choirSpread = ch.dsp.choirSpread ?? 0;
    const rate = Math.pow(2, pitchSemis / 12);

    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = loop;
    src.playbackRate.setValueAtTime(rate, startTime);
    src.connect(dest);
    src.start(startTime);
    if (!loop) {
      // no extra op
    }
    this.activeVocalSources.push(src);

    // Optional DSP choir doubler (subtle detuned stereo harmonies)
    if (choirSpread > 0.05) {
      [-14, 14].forEach((cents) => {
        const harm = ctx.createBufferSource();
        harm.buffer = buf;
        harm.loop = loop;
        harm.playbackRate.setValueAtTime(rate * Math.pow(2, cents / 1200), startTime);
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.28 * choirSpread, startTime);
        harm.connect(hg);
        hg.connect(dest);
        harm.start(startTime);
        this.activeVocalSources.push(harm);
      });
    }
  }

  public async playStudioProject(project: StudioProject, startStep = 0) {
    const ctx = this.ensureContext();
    this.stop();

    this.mode = 'studio';
    this.currentProject = project;
    if (project.mastering) {
      this.setMastering(project.mastering);
    }
    this.stepDurationSec = 60 / (project.bpm || 120) / 4;
    this.totalSteps = 16;
    this.currentStepIndex = startStep % 16;

    const anySolo = project.tracks.some((tr) => tr.dsp.solo);

    for (const ch of project.tracks) {
      const dest = this.getOrCreateStudioChain(ctx, ch, anySolo);
      if ((ch.type === 'vocal' || ch.type === 'mic' || ch.type === 'audio') && ch.audioDataUrl) {
        const buf = await this.getAudioBufferFromUrl(ch.audioDataUrl);
        if (buf) {
          this.playVocalAudioWithIdentityDsp(ctx, dest, buf, ch, ctx.currentTime + 0.05, ch.type !== 'audio');
        }
      }
    }

    this.isPlaying = true;
    this.nextStepTime = ctx.currentTime + 0.05;
    this.schedulerTimer = window.setInterval(() => this.tickScheduler(false), 25);
    this.emitState();
  }

  public updateLiveProject(project: StudioProject) {
    this.currentProject = project;
    this.stepDurationSec = 60 / (project.bpm || 120) / 4;
    if (project.mastering) {
      this.setMastering(project.mastering);
    }
    if (this.masterBus && this.ctx) {
      this.masterBus.masterGain.gain.setTargetAtTime(
        (project.masterGain ?? 0.9) * this.volume,
        this.ctx.currentTime,
        0.02
      );
      if (this.mode === 'studio' && this.isPlaying) {
        const anySolo = project.tracks.some((tr) => tr.dsp.solo);
        for (const ch of project.tracks) {
          this.getOrCreateStudioChain(this.ctx, ch, anySolo);
        }
      }
    }
  }

  public previewMidiNote(midi: number, wave: WaveformType = 'triangle', durationSec = 0.28) {
    const ctx = this.ensureContext();
    if (!this.masterBus || !this.noiseBuffer) return;
    triggerAcousticPiano(ctx, this.masterBus.input, this.noiseBuffer, midiToFreq(midi), ctx.currentTime + 0.01, durationSec, 0.85, 0.22);
    if (wave === 'sawtooth') {
      triggerSynthVoice(ctx, this.masterBus.input, midiToFreq(midi), ctx.currentTime + 0.01, durationSec * 0.7, wave, 0.08, 2800);
    }
  }

  private tickScheduler(audioFileOnly: boolean) {
    if (!this.ctx || !this.isPlaying) return;
    const lookaheadSec = 0.11;

    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      if (this.mode === 'track' && this.currentTrack) {
        if (!audioFileOnly) {
          this.scheduleTrackStep(this.currentTrack, this.currentStepIndex, this.nextStepTime);
        }
        this.currentStepIndex++;
        if (this.currentStepIndex >= this.totalSteps) {
          this.currentStepIndex = 0;
        }
      } else if (this.mode === 'studio' && this.currentProject) {
        this.scheduleStudioStep(this.currentProject, this.currentStepIndex % 16, this.nextStepTime);
        this.currentStepIndex = (this.currentStepIndex + 1) % 16;
      }
      this.nextStepTime += this.stepDurationSec;
      this.emitState();
    }
  }

  private resolveSectionAtStep(
    sections: CompositionSection[],
    globalStep: number
  ): { section: CompositionSection; sectionBarIndex: number; barStep: number } {
    let cursor = 0;
    for (const sec of sections) {
      const secSteps = Math.max(1, sec.bars) * 16;
      if (globalStep < cursor + secSteps) {
        const localStep = globalStep - cursor;
        return {
          section: sec,
          sectionBarIndex: Math.floor(localStep / 16),
          barStep: localStep % 16,
        };
      }
      cursor += secSteps;
    }
    return { section: sections[0], sectionBarIndex: 0, barStep: globalStep % 16 };
  }

  private scheduleSectionInstruments(
    ctx: BaseAudioContext,
    dest: AudioNode,
    rev: AudioNode | null,
    noise: AudioBuffer,
    section: CompositionSection,
    sectionBarIndex: number,
    barStep: number,
    t: number,
    stepSec: number,
    preset: SynthPreset,
    mutes: StemMuteState
  ) {
    const energy = section.energy ?? 0.8;
    const isAcoustic = preset.instrumentProfile !== 'electronic';

    // 1. Live Drums & African Percussion
    if (!mutes.drums) {
      if (section.drums.kick.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'kick', t, 0.85 * (0.7 + 0.3 * energy));
      if (section.drums.snare.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'snare', t, 0.82 * (0.7 + 0.3 * energy));
      if (section.drums.hihat.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'hihat', t, 0.7);
      if (section.drums.clap.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'clap', t, 0.72 * energy);
      if (section.drums.shaker?.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'shaker', t, 0.65);
      if (section.drums.conga?.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'conga', t, 0.72 * energy);
      if (section.drums.bell?.includes(barStep)) triggerDrumAndPercHit(ctx, dest, noise, 'bell', t, 0.65 * energy);
    }

    // 2. Piano / Chords + Organ + Strings
    if (!mutes.chords && section.chords.length > 0) {
      const firstChord = section.chords[0];
      const subBarSplit = (firstChord.durationBeats || 4) <= 2 && section.chords.length > 1;
      if (barStep === 0 || (subBarSplit && barStep === 8)) {
        const idxBase = subBarSplit ? sectionBarIndex * 2 + (barStep === 8 ? 1 : 0) : sectionBarIndex;
        const ch = section.chords[idxBase % section.chords.length];
        const dur = Math.min(16, (ch.durationBeats || 4) * 4) * stepSec;

        ch.intervals.forEach((interval, nIdx) => {
          const freq = midiToFreq(ch.rootMidi + interval);
          if (isAcoustic) {
            // Acoustic Grand Piano chord comping (slight human arpeggio roll 12ms per voice)
            triggerAcousticPiano(ctx, dest, noise, freq, t + nIdx * 0.012, dur * 0.9, 0.65 + 0.25 * energy, 0.14);
            if (rev) {
              triggerAcousticPiano(ctx, rev, noise, freq, t + nIdx * 0.012, dur * 0.9, 0.55, 0.05);
            }
          } else {
            triggerSynthVoice(ctx, dest, freq, t, dur * 0.94, preset.padWave, 0.1, preset.filterCutoff * 0.75, 0.06, 4);
            if (rev) {
              triggerSynthVoice(ctx, rev, freq, t, dur * 0.94, preset.padWave, 0.05, preset.filterCutoff * 0.7, 0.06, -4);
            }
          }
        });
      }

      // Hammond Organ
      if (section.organ && section.organ.length > 0) {
        section.organ
          .filter((n) => n.step === barStep)
          .forEach((n) => {
            triggerHammondOrgan(ctx, dest, midiToFreq(n.midi), t, n.durationSteps * stepSec * 0.95, n.velocity * energy, 0.09);
          });
      }

      // Subtle Strings & Pads
      if (section.strings && section.strings.length > 0) {
        section.strings
          .filter((n) => n.step === barStep)
          .forEach((n) => {
            triggerOrchestralStrings(ctx, rev || dest, midiToFreq(n.midi), t, n.durationSteps * stepSec, n.velocity * energy, 0.08);
          });
      }
    }

    // 3. Warm Electric Bass
    if (!mutes.bass) {
      section.bass
        .filter((n) => n.step === barStep)
        .forEach((n) => {
          if (isAcoustic) {
            triggerWarmElectricBass(ctx, dest, midiToFreq(n.midi), t, n.durationSteps * stepSec * 0.92, n.velocity || 0.88, 0.34);
          } else {
            triggerSynthVoice(ctx, dest, midiToFreq(n.midi), t, n.durationSteps * stepSec * 0.92, preset.bassWave, 0.32 * (n.velocity || 0.85), Math.min(1400, preset.filterCutoff * 0.65), 0.01);
          }
        });
    }

    // 4. Expressive Guitar + Lead Melody
    if (!mutes.melody) {
      if (section.guitar && section.guitar.length > 0) {
        section.guitar
          .filter((n) => n.step === barStep)
          .forEach((n) => {
            const dur = n.durationSteps * stepSec * 0.9;
            triggerElectricGuitar(ctx, dest, noise, midiToFreq(n.midi), t, dur, n.velocity * (0.7 + 0.3 * energy), 0.15);
            if (rev) triggerElectricGuitar(ctx, rev, noise, midiToFreq(n.midi), t, dur, n.velocity * 0.6, 0.06);
          });
      }

      section.melody
        .filter((n) => n.step === barStep)
        .forEach((n) => {
          const freq = midiToFreq(n.midi);
          const dur = n.durationSteps * stepSec * 0.92;
          if (preset.leadInstrument === 'guitar') {
            triggerElectricGuitar(ctx, dest, noise, freq, t, dur, n.velocity, 0.16);
          } else if (preset.leadInstrument === 'piano') {
            triggerAcousticPiano(ctx, dest, noise, freq, t, dur, n.velocity, 0.18);
          } else {
            triggerSynthVoice(ctx, dest, freq, t, dur, preset.leadWave, 0.18 * (n.velocity || 0.8), preset.filterCutoff, 0.015, 5);
          }
          if (rev) {
            triggerSynthVoice(ctx, rev, freq, t, dur, preset.leadWave, 0.07 * (n.velocity || 0.8), preset.filterCutoff, 0.02, -5);
          }
        });
    }

    // 5. Gospel Backing Choir Formants (tied to vocals stem mute)
    if (!mutes.vocals && section.choir && section.choir.length > 0) {
      section.choir
        .filter((n) => n.step === barStep)
        .forEach((n) => {
          const dur = n.durationSteps * stepSec * 0.95;
          triggerGospelChoirVoice(ctx, dest, midiToFreq(n.midi), t, dur, n.velocity * energy, 0.11);
          if (rev) {
            triggerGospelChoirVoice(ctx, rev, midiToFreq(n.midi), t, dur, n.velocity * 0.7, 0.06);
          }
        });
    }
  }

  private scheduleTrackStep(track: TrackRecord, globalStep: number, time: number) {
    if (!this.ctx || !this.masterBus || !this.noiseBuffer) return;
    const { section, sectionBarIndex, barStep } = this.resolveSectionAtStep(track.arrangement.sections, globalStep);
    const preset: SynthPreset = track.arrangement.synthPreset;
    const swingOffset = barStep % 2 === 1 ? (preset.swing || 0) * this.stepDurationSec : 0;
    const t = time + swingOffset;

    this.scheduleSectionInstruments(
      this.ctx,
      this.masterBus.input,
      this.reverbNode,
      this.noiseBuffer,
      section,
      sectionBarIndex,
      barStep,
      t,
      this.stepDurationSec,
      preset,
      this.stemMutes
    );
  }

  private scheduleStudioStep(project: StudioProject, step: number, time: number) {
    if (!this.ctx || !this.masterBus || !this.noiseBuffer) return;
    const anySolo = project.tracks.some((tr) => tr.dsp.solo);

    for (const ch of project.tracks) {
      if (ch.dsp.mute) continue;
      if (anySolo && !ch.dsp.solo) continue;

      if (ch.type === 'drums' || ch.type === 'percussion') {
        const dest = this.getOrCreateStudioChain(this.ctx, ch, anySolo);
        if (ch.drumPattern.kick.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'kick', time, 0.9);
        if (ch.drumPattern.snare.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'snare', time, 0.85);
        if (ch.drumPattern.hihat.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'hihat', time, 0.78);
        if (ch.drumPattern.clap.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'clap', time, 0.8);
        if (ch.drumPattern.shaker?.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'shaker', time, 0.75);
        if (ch.drumPattern.conga?.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'conga', time, 0.8);
        if (ch.drumPattern.bell?.includes(step)) triggerDrumAndPercHit(this.ctx, dest, this.noiseBuffer, 'bell', time, 0.75);
      } else if (ch.type !== 'vocal' && ch.type !== 'mic' && ch.type !== 'audio') {
        const events: MidiNoteEvent[] = ch.notes.filter((n) => n.step === step);
        if (events.length > 0) {
          const dest = this.getOrCreateStudioChain(this.ctx, ch, anySolo);
          this.triggerStudioChannelEvents(this.ctx, dest, this.noiseBuffer, ch, events, time, this.stepDurationSec);
        }
      }
    }
  }

  private triggerStudioChannelEvents(
    ctx: BaseAudioContext,
    dest: AudioNode,
    noise: AudioBuffer,
    ch: StudioChannel,
    events: MidiNoteEvent[],
    time: number,
    stepSec: number
  ) {
    events.forEach((n) => {
      const dur = Math.max(1, n.durationSteps) * stepSec * 0.92;
      const freq = midiToFreq(n.midi);
      const role = ch.instrumentRole || ch.type;

      if (role === 'guitar') {
        triggerElectricGuitar(ctx, dest, noise, freq, time, dur, n.velocity, 0.18);
      } else if (role === 'organ') {
        triggerHammondOrgan(ctx, dest, freq, time, dur, n.velocity, 0.14);
      } else if (role === 'strings') {
        triggerOrchestralStrings(ctx, dest, freq, time, dur, n.velocity, 0.12);
      } else if (role === 'choir') {
        triggerGospelChoirVoice(ctx, dest, freq, time, dur, n.velocity, 0.15);
      } else if (role === 'piano' || ch.type === 'chords') {
        triggerAcousticPiano(ctx, dest, noise, freq, time, dur, n.velocity, 0.17);
      } else if (ch.type === 'bass' || role === 'bass') {
        triggerWarmElectricBass(ctx, dest, freq, time, dur, n.velocity, 0.34);
      } else {
        triggerSynthVoice(ctx, dest, freq, time, dur, ch.waveform, 0.2 * (n.velocity || 0.8), 3600, 0.012);
      }
    });
  }

  public async exportTrackToWav(track: TrackRecord): Promise<Blob> {
    const sampleRate = 44100;
    const bpm = track.bpm || 120;
    const stepSec = 60 / bpm / 4;
    const totalBars = track.arrangement.sections.reduce((acc, s) => acc + Math.max(1, s.bars), 0);
    const totalSteps = Math.max(16, totalBars * 16);
    const fullSongBuffer = track.fullSongAudioUrl ? await this.getAudioBufferFromUrl(track.fullSongAudioUrl) : null;
    if (track.fullSongAudioUrl && !fullSongBuffer) throw new Error('Le rendu audio réel est indisponible ou son lien a expiré.');
    const durationSec = Math.max(totalSteps * stepSec + 1.8, (fullSongBuffer?.duration || 0) + 0.25);

    const offline = new OfflineAudioContext(2, Math.ceil(sampleRate * durationSec), sampleRate);
    const masterSettings = track.mastering || this.mastering;
    const bus = this.buildMasteringBus(offline, masterSettings, offline.destination);

    const rev = offline.createConvolver();
    rev.buffer = createImpulseResponse(offline, 1.9, 2.4);
    const revGain = offline.createGain();
    revGain.gain.setValueAtTime(track.arrangement.synthPreset.reverbMix ?? 0.28, 0);
    rev.connect(revGain);
    revGain.connect(bus.input);

    // A real generated mix is exported only from its decoded buffer through the full OfflineAudioContext mastering chain.
    if (fullSongBuffer) {
      const src = offline.createBufferSource();
      src.buffer = fullSongBuffer;
      src.connect(bus.input);
      src.start(0);
      const rendered = await offline.startRendering();
      return encodeAudioBufferToWav(rendered);
    }

    const noise = createNoiseBuffer(offline, 0.45);
    const preset = track.arrangement.synthPreset;
    const noMutes: StemMuteState = { drums: false, bass: false, chords: false, melody: false, vocals: false };

    for (let step = 0; step < totalSteps; step++) {
      const { section, sectionBarIndex, barStep } = this.resolveSectionAtStep(track.arrangement.sections, step);
      const swingOffset = barStep % 2 === 1 ? (preset.swing || 0) * stepSec : 0;
      const t = step * stepSec + swingOffset;
      this.scheduleSectionInstruments(offline, bus.input, rev, noise, section, sectionBarIndex, barStep, t, stepSec, preset, noMutes);
    }

    // Mix section-aligned vocal clips or single vocal stem
    if (track.sectionVocalClips && track.sectionVocalClips.length > 0) {
      for (const clip of track.sectionVocalClips) {
        try {
          const resp = await fetch(clip.audioDataUrl);
          const arr = await resp.arrayBuffer();
          const decoded = await offline.decodeAudioData(arr);
          const src = offline.createBufferSource();
          src.buffer = decoded;
          src.connect(bus.input);
          src.connect(rev);
          src.start(clip.startSec);
        } catch {
          // skip
        }
      }
    } else if (track.vocalAudioDataUrl) {
      try {
        const resp = await fetch(track.vocalAudioDataUrl);
        const arr = await resp.arrayBuffer();
        const decoded = await offline.decodeAudioData(arr);
        const src = offline.createBufferSource();
        src.buffer = decoded;
        src.connect(bus.input);
        src.connect(rev);
        src.start(0);
      } catch {
        // skip
      }
    }

    const rendered = await offline.startRendering();
    return encodeAudioBufferToWav(rendered);
  }

  public async exportStudioProjectToWav(project: StudioProject, loopCount = 4): Promise<Blob> {
    const sampleRate = 44100;
    const stepSec = 60 / (project.bpm || 120) / 4;
    const totalSteps = 16 * loopCount;
    const decodedAudio = new Map<string, AudioBuffer>();
    let longestAudioSec = 0;
    for (const channel of project.tracks) {
      if (!channel.audioDataUrl) continue;
      const buffer = await this.getAudioBufferFromUrl(channel.audioDataUrl);
      if (buffer) {
        decodedAudio.set(channel.id, buffer);
        longestAudioSec = Math.max(longestAudioSec, buffer.duration);
      }
    }
    const durationSec = Math.max(totalSteps * stepSec + 1.5, longestAudioSec + 0.25);

    const offline = new OfflineAudioContext(2, Math.ceil(sampleRate * durationSec), sampleRate);
    const masterSettings = { ...(project.mastering || this.mastering), targetGain: project.masterGain ?? 0.9 };
    const bus = this.buildMasteringBus(offline, masterSettings, offline.destination);

    const rev = offline.createConvolver();
    rev.buffer = createImpulseResponse(offline, 1.9, 2.4);
    const revWet = offline.createGain();
    revWet.gain.setValueAtTime(0.32, 0);
    rev.connect(revWet);
    revWet.connect(bus.input);

    const noise = createNoiseBuffer(offline, 0.45);
    const anySolo = project.tracks.some((tr) => tr.dsp.solo);

    for (const ch of project.tracks) {
      if (ch.dsp.mute) continue;
      if (anySolo && !ch.dsp.solo) continue;

      const dest = this.getOrCreateStudioChain(offline, ch, anySolo, bus.input, rev);

      if (ch.audioDataUrl) {
        const decoded = decodedAudio.get(ch.id);
        if (decoded) {
          const pitchSemis = ch.dsp.pitchSemitones ?? 0;
          const src = offline.createBufferSource();
          src.buffer = decoded;
          src.playbackRate.setValueAtTime(Math.pow(2, pitchSemis / 12), 0);
          src.connect(dest);
          src.start(0);
        }
        continue;
      }

      for (let gStep = 0; gStep < totalSteps; gStep++) {
        const step = gStep % 16;
        const t = gStep * stepSec;
        if (ch.type === 'drums' || ch.type === 'percussion') {
          if (ch.drumPattern.kick.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'kick', t, 0.9);
          if (ch.drumPattern.snare.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'snare', t, 0.85);
          if (ch.drumPattern.hihat.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'hihat', t, 0.78);
          if (ch.drumPattern.clap.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'clap', t, 0.8);
          if (ch.drumPattern.shaker?.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'shaker', t, 0.75);
          if (ch.drumPattern.conga?.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'conga', t, 0.8);
          if (ch.drumPattern.bell?.includes(step)) triggerDrumAndPercHit(offline, dest, noise, 'bell', t, 0.75);
        } else {
          const events = ch.notes.filter((n) => n.step === step);
          if (events.length > 0) {
            this.triggerStudioChannelEvents(offline, dest, noise, ch, events, t, stepSec);
          }
        }
      }
    }

    const rendered = await offline.startRendering();
    return encodeAudioBufferToWav(rendered);
  }
}

export const audioEngine = new SonaAudioEngine();
