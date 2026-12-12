export type AppView = 'home' | 'create' | 'studio' | 'explore' | 'library' | 'engines';
export type AppLanguage = 'fr' | 'en';

export type WaveformType = 'sine' | 'triangle' | 'sawtooth' | 'square';

export type InstrumentRole =
  | 'piano'
  | 'guitar'
  | 'bass'
  | 'organ'
  | 'strings'
  | 'drums'
  | 'percussion'
  | 'choir'
  | 'synth';

export type InstrumentProfile = 'acoustic_band' | 'afro_gospel' | 'electronic' | 'neosoul';

export interface MidiNoteEvent {
  step: number; // 0..15 within a 1-bar 16-step grid
  midi: number; // 24..96 MIDI note number
  durationSteps: number; // 1..16
  velocity: number; // 0.1..1.0
}

export interface ChordEvent {
  rootMidi: number; // 36..72
  intervals: number[]; // e.g. [0, 4, 7] or [0, 3, 7, 10]
  durationBeats: number; // e.g. 2 or 4
}

export interface DrumPattern {
  kick: number[]; // step indices 0..15
  snare: number[];
  hihat: number[];
  clap: number[];
  shaker?: number[];
  conga?: number[];
  bell?: number[];
}

export interface VocalDirection {
  leadLine?: string;
  choirLine?: string;
  intensity?: 'soft' | 'medium' | 'powerful';
}

export interface CompositionSection {
  name: string;
  bars: number; // 2..16
  energy?: number; // 0.25..1.0
  chords: ChordEvent[];
  melody: MidiNoteEvent[];
  bass: MidiNoteEvent[];
  guitar?: MidiNoteEvent[];
  organ?: MidiNoteEvent[];
  strings?: MidiNoteEvent[];
  choir?: MidiNoteEvent[];
  drums: DrumPattern;
  vocalDirection?: VocalDirection;
}

export interface SynthPreset {
  leadWave: WaveformType;
  bassWave: WaveformType;
  padWave: WaveformType;
  filterCutoff: number; // Hz 300..8000
  reverbMix: number; // 0..0.65
  swing: number; // 0..0.35
  instrumentProfile?: InstrumentProfile;
  leadInstrument?: InstrumentRole;
  chordInstrument?: InstrumentRole;
  bassInstrument?: InstrumentRole;
}

export interface MasteringSettings {
  eqLowDb: number; // -6..+6
  eqPresenceDb: number; // -6..+6
  eqAirDb: number; // -6..+6
  stereoWidth: number; // 0.5..1.6
  warmth: number; // 0..1
  compThresholdDb: number; // -24..-6
  limiterCeilingDb: number; // -3..-0.3
  targetGain: number; // 0.6..1.35
}

export interface SectionVocalClip {
  sectionIndex: number;
  sectionName: string;
  startSec: number;
  audioDataUrl: string;
  speakerMode: 'lead' | 'choir' | 'duet';
  model: string;
}

export interface TrackArrangement {
  sections: CompositionSection[];
  synthPreset: SynthPreset;
  arrangementNotes?: string;
}

export interface AudioStemAsset {
  name: string;
  audioUrl: string;
  mimeType?: string;
}

export interface TrackRecord {
  id: string;
  ownerId: string;
  authorName: string;
  title: string;
  prompt: string;
  genre: string;
  mood: string;
  bpm: number;
  musicalKey: string;
  durationSec: number;
  lyrics: string;
  coverUrl: string;
  isPublic: boolean;
  likesCount: number;
  playsCount: number;
  arrangement: TrackArrangement;
  vocalAudioDataUrl?: string; // Optional local/session TTS or full vocal stem
  sectionVocalClips?: SectionVocalClip[]; // Section-aligned vocal cues across full song timeline
  fullSongAudioUrl?: string; // Audio URL used by the player/Studio
  audioUrl?: string; // Durable Firebase Storage download URL saved in Firestore
  renderId?: string; // Originating async render job, when present
  audioStems?: AudioStemAsset[]; // Persisted signed assets returned by the worker or its separator
  mastering?: MasteringSettings;
  productionEngine?: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export type StudioChannelType =
  | 'drums'
  | 'bass'
  | 'lead'
  | 'chords'
  | 'guitar'
  | 'organ'
  | 'strings'
  | 'percussion'
  | 'choir'
  | 'vocal'
  | 'mic'
  | 'audio';

export interface ChannelDSP {
  volume: number; // 0..1.5
  pan: number; // -1..1
  mute: boolean;
  solo: boolean;
  eqLow: number; // -12..+12 dB
  eqMid: number; // -12..+12 dB
  eqHigh: number; // -12..+12 dB
  reverbSend: number; // 0..1
  pitchSemitones?: number; // -12..+12 for vocal identity shaping
  choirSpread?: number; // 0..1 harmonic choir doubling
}

export interface StudioChannel {
  id: string;
  name: string;
  type: StudioChannelType;
  color: string;
  waveform: WaveformType;
  instrumentRole?: InstrumentRole;
  dsp: ChannelDSP;
  notes: MidiNoteEvent[]; // For melodic/bass/chord/guitar/organ/strings/choir tracks
  drumPattern: DrumPattern; // For drum/percussion tracks
  audioDataUrl?: string; // For vocal / recorded mic audio tracks
}

export interface StudioProject {
  id: string;
  ownerId: string;
  name: string;
  bpm: number;
  timeSignature: string;
  masterGain: number;
  mastering?: MasteringSettings;
  tracks: StudioChannel[];
  updatedAtMs: number;
}

export interface VoiceIdentityProfile {
  id: string;
  name: string;
  createdAtMs: number;
  durationSec: number;
  estimatedPitchHz: number;
  vocalRange: string;
  brightnessHz: number;
  mimeType: string;
  audioDataUrl: string;
}

export type EngineCapabilityId =
  | 'music_generation'
  | 'vocal_generation'
  | 'voice_conversion'
  | 'audio_production';

export interface EngineModuleStatus {
  id: EngineCapabilityId;
  label: string;
  mode: 'external_worker' | 'builtin';
  activeProvider: string;
  supportedExternalModels: string[];
  envVar: string;
  externalConfigured: boolean;
  capabilities: string[];
  limitationNote?: string;
}
