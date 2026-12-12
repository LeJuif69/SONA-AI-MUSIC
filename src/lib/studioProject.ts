import type { MidiNoteEvent, StudioChannel, StudioProject, TrackRecord } from '../types/music';

export function createDefaultStudioProject(ownerId: string): StudioProject {
  return {
    id: `proj_${Date.now()}`,
    ownerId,
    name: 'Session Atelier 01',
    bpm: 118,
    timeSignature: '4/4',
    masterGain: 0.9,
    updatedAtMs: Date.now(),
    tracks: [
      {
        id: 'ch_drums',
        name: 'Boîte à Rythmes',
        type: 'drums',
        color: '#f97316',
        waveform: 'sine',
        dsp: { volume: 0.95, pan: 0, mute: false, solo: false, eqLow: 2, eqMid: 0, eqHigh: 1, reverbSend: 0.12 },
        notes: [],
        drumPattern: {
          kick: [0, 4, 8, 12],
          snare: [4, 12],
          hihat: [0, 2, 4, 6, 8, 10, 12, 14],
          clap: [12],
        },
      },
      {
        id: 'ch_bass',
        name: 'Basse Analogique',
        type: 'bass',
        color: '#3b82f6',
        waveform: 'triangle',
        dsp: { volume: 0.85, pan: 0, mute: false, solo: false, eqLow: 3, eqMid: -1, eqHigh: -2, reverbSend: 0.05 },
        notes: [
          { step: 0, midi: 45, durationSteps: 3, velocity: 0.9 },
          { step: 6, midi: 43, durationSteps: 2, velocity: 0.8 },
          { step: 8, midi: 41, durationSteps: 4, velocity: 0.9 },
          { step: 14, midi: 43, durationSteps: 2, velocity: 0.82 },
        ],
        drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
      },
      {
        id: 'ch_lead',
        name: 'Synthé Lead',
        type: 'lead',
        color: '#10b981',
        waveform: 'sawtooth',
        dsp: { volume: 0.72, pan: 0.15, mute: false, solo: false, eqLow: -2, eqMid: 2, eqHigh: 3, reverbSend: 0.35 },
        notes: [
          { step: 0, midi: 69, durationSteps: 2, velocity: 0.82 },
          { step: 4, midi: 72, durationSteps: 2, velocity: 0.85 },
          { step: 8, midi: 76, durationSteps: 3, velocity: 0.9 },
          { step: 12, midi: 74, durationSteps: 2, velocity: 0.78 },
        ],
        drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
      },
    ],
  };
}

export function trackToStudioProject(track: TrackRecord, ownerId: string): StudioProject {
  const sections = track.arrangement.sections || [];
  const sec =
    sections.find((s) => /refrain|chorus|drop/i.test(s.name)) ||
    sections.reduce((best, cur) =>
      cur.melody.length + cur.bass.length > best.melody.length + best.bass.length ? cur : best
    , sections[0]);
  const chordNotes: MidiNoteEvent[] = [];
  if (sec?.chords?.[0]) {
    sec.chords[0].intervals.forEach((interval) => {
      chordNotes.push({
        step: 0,
        midi: sec.chords[0].rootMidi + interval,
        durationSteps: 8,
        velocity: 0.78,
      });
    });
  }
  const audioStemTracks: StudioChannel[] = track.audioStems?.length
    ? track.audioStems.map((stem, index) => ({
        id: `ch_real_${index}_${stem.name.replace(/[^a-z0-9_-]/gi, '_')}`,
        name: `Audio réel · ${stem.name}`,
        type: 'audio',
        color: /vocal|voice/i.test(stem.name) ? '#ec4899' : /drum|percussion/i.test(stem.name) ? '#f97316' : /bass/i.test(stem.name) ? '#3b82f6' : '#a3e635',
        waveform: 'sine',
        dsp: { volume: 1, pan: 0, mute: false, solo: false, eqLow: 0, eqMid: 0, eqHigh: 0, reverbSend: 0 },
        notes: [],
        drumPattern: { kick: [], snare: [], hihat: [], clap: [], shaker: [], conga: [], bell: [] },
        audioDataUrl: stem.audioUrl,
      }))
    : track.fullSongAudioUrl
      ? [{
          id: 'ch_real_mix', name: 'Rendu audio réel', type: 'audio', color: '#a3e635', waveform: 'sine',
          dsp: { volume: 1, pan: 0, mute: false, solo: false, eqLow: 0, eqMid: 0, eqHigh: 0, reverbSend: 0 },
          notes: [], drumPattern: { kick: [], snare: [], hihat: [], clap: [], shaker: [], conga: [], bell: [] },
          audioDataUrl: track.fullSongAudioUrl,
        }]
      : [];
  const tracks: StudioChannel[] = audioStemTracks.length
    ? audioStemTracks
    : [
    {
      id: 'ch_drums',
      name: 'Batterie & Percussions',
      type: 'drums',
      instrumentRole: 'drums',
      color: '#f97316',
      waveform: 'sine',
      dsp: { volume: 0.95, pan: 0, mute: false, solo: false, eqLow: 2, eqMid: 0, eqHigh: 1, reverbSend: 0.1 },
      notes: [],
      drumPattern: sec?.drums || { kick: [0, 4, 8, 12], snare: [4, 12], hihat: [2, 6, 10, 14], clap: [], shaker: [], conga: [], bell: [] },
    },
    {
      id: 'ch_bass',
      name: 'Basse Électrique',
      type: 'bass',
      instrumentRole: 'bass',
      color: '#3b82f6',
      waveform: track.arrangement.synthPreset.bassWave,
      dsp: { volume: 0.9, pan: 0, mute: false, solo: false, eqLow: 3, eqMid: 0, eqHigh: -2, reverbSend: 0.05 },
      notes: sec?.bass || [],
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    },
    {
      id: 'ch_chords',
      name: 'Piano Acoustique',
      type: 'chords',
      instrumentRole: 'piano',
      color: '#8b5cf6',
      waveform: track.arrangement.synthPreset.padWave,
      dsp: { volume: 0.78, pan: -0.18, mute: false, solo: false, eqLow: -1, eqMid: 1, eqHigh: 2, reverbSend: 0.32 },
      notes: chordNotes,
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    },
    {
      id: 'ch_lead',
      name: 'Mélodie Lead',
      type: 'lead',
      instrumentRole: track.arrangement.synthPreset.leadInstrument || 'synth',
      color: '#10b981',
      waveform: track.arrangement.synthPreset.leadWave,
      dsp: { volume: 0.78, pan: 0.15, mute: false, solo: false, eqLow: -2, eqMid: 2, eqHigh: 3, reverbSend: 0.3 },
      notes: sec?.melody || [],
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    },
  ];

  if (!track.fullSongAudioUrl && sec?.guitar && sec.guitar.length > 0) {
    tracks.push({
      id: 'ch_guitar',
      name: 'Guitare Électrique',
      type: 'guitar',
      instrumentRole: 'guitar',
      color: '#06b6d4',
      waveform: 'triangle',
      dsp: { volume: 0.76, pan: 0.25, mute: false, solo: false, eqLow: -2, eqMid: 2, eqHigh: 3, reverbSend: 0.28 },
      notes: sec.guitar,
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    });
  }

  if (!track.fullSongAudioUrl && sec?.organ && sec.organ.length > 0) {
    tracks.push({
      id: 'ch_organ',
      name: 'Orgue Hammond',
      type: 'organ',
      instrumentRole: 'organ',
      color: '#f59e0b',
      waveform: 'sine',
      dsp: { volume: 0.65, pan: -0.25, mute: false, solo: false, eqLow: 0, eqMid: 2, eqHigh: 1, reverbSend: 0.32 },
      notes: sec.organ,
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    });
  }

  if (!track.fullSongAudioUrl && sec?.choir && sec.choir.length > 0) {
    tracks.push({
      id: 'ch_choir',
      name: 'Chœurs Gospel',
      type: 'choir',
      instrumentRole: 'choir',
      color: '#a855f7',
      waveform: 'sawtooth',
      dsp: { volume: 0.72, pan: 0, mute: false, solo: false, eqLow: -2, eqMid: 3, eqHigh: 2, reverbSend: 0.45 },
      notes: sec.choir,
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
    });
  }

  const clipUrl = track.sectionVocalClips?.[0]?.audioDataUrl || track.vocalAudioDataUrl;
  if (!track.fullSongAudioUrl && clipUrl) {
    tracks.push({
      id: 'ch_vocal',
      name: 'Voix Studio IA',
      type: 'vocal',
      color: '#ec4899',
      waveform: 'sine',
      dsp: {
        volume: 0.95,
        pan: 0,
        mute: false,
        solo: false,
        eqLow: -2,
        eqMid: 3,
        eqHigh: 2,
        reverbSend: 0.28,
        pitchSemitones: 0,
        choirSpread: 0.25,
      },
      notes: [],
      drumPattern: { kick: [], snare: [], hihat: [], clap: [] },
      audioDataUrl: clipUrl,
    });
  }

  return {
    id: `proj_${track.id}`,
    ownerId,
    name: `${track.title} (Studio)`,
    bpm: track.bpm,
    timeSignature: '4/4',
    masterGain: 0.9,
    mastering: track.mastering,
    tracks,
    updatedAtMs: Date.now(),
  };
}

