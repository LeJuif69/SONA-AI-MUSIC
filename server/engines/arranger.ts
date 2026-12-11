export interface SanitizedNote {
  step: number;
  midi: number;
  durationSteps: number;
  velocity: number;
}

export interface SanitizedChord {
  rootMidi: number;
  intervals: number[];
  durationBeats: number;
}

export interface SanitizedSection {
  name: string;
  bars: number;
  energy: number;
  chords: SanitizedChord[];
  melody: SanitizedNote[];
  bass: SanitizedNote[];
  guitar: SanitizedNote[];
  organ: SanitizedNote[];
  strings: SanitizedNote[];
  choir: SanitizedNote[];
  drums: {
    kick: number[];
    snare: number[];
    hihat: number[];
    clap: number[];
    shaker: number[];
    conga: number[];
    bell: number[];
  };
  vocalDirection?: {
    leadLine?: string;
    choirLine?: string;
    intensity?: 'soft' | 'medium' | 'powerful';
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function formatLyricsSections(rawLyrics: string): string {
  return rawLyrics
    .replace(
      /\s*(\[(?:Intro|Couplet[^\]]*|Pré-?Refrain[^\]]*|Refrain[^\]]*|Pont[^\]]*|Outro|Verse[^\]]*|Chorus[^\]]*|Pre-?Chorus[^\]]*|Bridge[^\]]*)\])\s*/gi,
      '\n\n$1\n'
    )
    .replace(/^\n+/, '')
    .trim()
    .slice(0, 8000);
}

function detectInstrumentProfile(genre: string, prompt: string): 'acoustic_band' | 'afro_gospel' | 'electronic' | 'neosoul' {
  const txt = `${genre} ${prompt}`.toLowerCase();
  if (/makossa|gospel|afro|cameroon|cameroun|soukous|choir|chœur|choeur|louange/.test(txt)) {
    return 'afro_gospel';
  }
  if (/soul|rhodes|jazz|r&b|rnb|lofi|lo-fi|acoustic|piano|ballad/.test(txt)) {
    return 'neosoul';
  }
  if (/rock|indie|folk|guitar|band|live|reggae/.test(txt)) {
    return 'acoustic_band';
  }
  return 'electronic';
}

function deriveGuitarPattern(chords: SanitizedChord[], profile: string, energy: number): SanitizedNote[] {
  const root = chords[0]?.rootMidi ?? 55; // G3 default
  const intervals = chords[0]?.intervals ?? [0, 4, 7];
  const third = intervals[1] ?? 4;
  const fifth = intervals[2] ?? 7;
  if (profile === 'afro_gospel' || profile === 'acoustic_band') {
    // Syncopated Makossa/Afro guitar picking & melodic response
    return [
      { step: 0, midi: clamp(root + 12, 52, 84), durationSteps: 2, velocity: clamp(0.65 * energy + 0.2, 0.3, 0.95) },
      { step: 3, midi: clamp(root + third + 12, 52, 84), durationSteps: 2, velocity: clamp(0.7 * energy + 0.15, 0.3, 0.95) },
      { step: 6, midi: clamp(root + fifth + 12, 52, 84), durationSteps: 2, velocity: clamp(0.72 * energy + 0.15, 0.3, 0.95) },
      { step: 10, midi: clamp(root + third + 12, 52, 84), durationSteps: 2, velocity: clamp(0.68 * energy + 0.15, 0.3, 0.95) },
      { step: 12, midi: clamp(root + fifth + 12, 52, 84), durationSteps: 2, velocity: clamp(0.75 * energy + 0.15, 0.3, 0.95) },
      { step: 14, midi: clamp(root + 24, 52, 84), durationSteps: 2, velocity: clamp(0.65 * energy + 0.15, 0.3, 0.95) },
    ];
  }
  return [
    { step: 2, midi: clamp(root + third + 12, 52, 84), durationSteps: 2, velocity: 0.65 },
    { step: 10, midi: clamp(root + fifth + 12, 52, 84), durationSteps: 3, velocity: 0.7 },
  ];
}

function deriveOrganPattern(chords: SanitizedChord[], energy: number): SanitizedNote[] {
  const ch = chords[0] ?? { rootMidi: 55, intervals: [0, 4, 7], durationBeats: 4 };
  return ch.intervals.slice(0, 3).map((iv, idx) => ({
    step: idx === 0 ? 0 : 8,
    midi: clamp(ch.rootMidi + iv, 48, 79),
    durationSteps: 8,
    velocity: clamp(0.45 + energy * 0.3, 0.35, 0.85),
  }));
}

function deriveStringsPattern(chords: SanitizedChord[], energy: number): SanitizedNote[] {
  const ch = chords[0] ?? { rootMidi: 55, intervals: [0, 4, 7], durationBeats: 4 };
  return [
    { step: 0, midi: clamp(ch.rootMidi + 12, 55, 84), durationSteps: 14, velocity: clamp(0.4 + energy * 0.35, 0.3, 0.85) },
    { step: 0, midi: clamp(ch.rootMidi + (ch.intervals[2] ?? 7) + 12, 55, 88), durationSteps: 14, velocity: clamp(0.38 + energy * 0.32, 0.3, 0.82) },
  ];
}

function deriveChoirPattern(chords: SanitizedChord[], energy: number, sectionName: string): SanitizedNote[] {
  const isChorusOrBridge = /refrain|chorus|pont|bridge|final|pré-refrain|pre-chorus/i.test(sectionName);
  if (!isChorusOrBridge && energy < 0.7) return [];
  const ch = chords[0] ?? { rootMidi: 55, intervals: [0, 4, 7], durationBeats: 4 };
  const third = ch.intervals[1] ?? 4;
  const fifth = ch.intervals[2] ?? 7;
  return [
    { step: 0, midi: clamp(ch.rootMidi + 12, 55, 79), durationSteps: 6, velocity: clamp(0.55 + energy * 0.35, 0.4, 0.95) },
    { step: 0, midi: clamp(ch.rootMidi + third + 12, 55, 83), durationSteps: 6, velocity: clamp(0.55 + energy * 0.35, 0.4, 0.95) },
    { step: 8, midi: clamp(ch.rootMidi + fifth + 12, 55, 84), durationSteps: 6, velocity: clamp(0.6 + energy * 0.35, 0.4, 0.98) },
    { step: 8, midi: clamp(ch.rootMidi + third + 12, 55, 83), durationSteps: 6, velocity: clamp(0.52 + energy * 0.32, 0.4, 0.92) },
  ];
}

const FULL_SONG_SECTION_BLUEPRINT = [
  { name: 'Intro', weight: 8, energy: 0.42 },
  { name: 'Couplet 1', weight: 12, energy: 0.62 },
  { name: 'Pré-Refrain', weight: 8, energy: 0.76 },
  { name: 'Refrain', weight: 12, energy: 0.92 },
  { name: 'Couplet 2', weight: 12, energy: 0.68 },
  { name: 'Pont', weight: 8, energy: 0.84 },
  { name: 'Refrain Final', weight: 16, energy: 1.0 },
  { name: 'Outro', weight: 8, energy: 0.46 },
];

export function sanitizeComposition(
  raw: Record<string, unknown>,
  fallbackPrompt: string,
  fallbackGenre: string,
  fallbackMood: string,
  requestedBpm?: number,
  options?: { productionMode?: 'standard' | 'full_song'; targetDurationSec?: number }
) {
  const bpm = clamp(Number(raw.bpm) || requestedBpm || 118, 60, 180);
  const genreStr = String(raw.genre || fallbackGenre || 'Electronic').slice(0, 60);
  const profile = detectInstrumentProfile(genreStr, fallbackPrompt);

  const rawPreset = (raw.synthPreset && typeof raw.synthPreset === 'object' ? raw.synthPreset : {}) as Record<string, unknown>;
  const allowedWaves = ['sine', 'triangle', 'sawtooth', 'square'];

  const synthPreset = {
    leadWave: allowedWaves.includes(String(rawPreset.leadWave)) ? String(rawPreset.leadWave) : profile === 'electronic' ? 'sawtooth' : 'triangle',
    bassWave: allowedWaves.includes(String(rawPreset.bassWave)) ? String(rawPreset.bassWave) : 'triangle',
    padWave: allowedWaves.includes(String(rawPreset.padWave)) ? String(rawPreset.padWave) : 'sine',
    filterCutoff: clamp(Number(rawPreset.filterCutoff) || (profile === 'afro_gospel' ? 4200 : 2600), 400, 7500),
    reverbMix: clamp(Number(rawPreset.reverbMix) || 0.3, 0, 0.6),
    swing: clamp(Number(rawPreset.swing) || (profile === 'afro_gospel' ? 0.06 : 0.04), 0, 0.25),
    instrumentProfile: profile,
    leadInstrument: profile === 'afro_gospel' || profile === 'acoustic_band' ? 'guitar' : profile === 'neosoul' ? 'piano' : 'synth',
    chordInstrument: profile === 'electronic' ? 'synth' : 'piano',
    bassInstrument: 'bass',
  };

  const isFullSong = options?.productionMode === 'full_song';
  const maxSections = isFullSong ? 12 : 6;
  const maxBarsPerSection = isFullSong ? 20 : 8;

  const rawSections = Array.isArray(raw.sections) ? raw.sections.slice(0, maxSections) : [];

  const mapNotes = (arr: unknown, minMidi: number, maxMidi: number): SanitizedNote[] =>
    Array.isArray(arr)
      ? arr.slice(0, 32).map((n: unknown) => {
          const nt = (n && typeof n === 'object' ? n : {}) as Record<string, unknown>;
          return {
            step: clamp(Math.round(Number(nt.step) || 0), 0, 15),
            midi: clamp(Math.round(Number(nt.midi) || 60), minMidi, maxMidi),
            durationSteps: clamp(Math.round(Number(nt.durationSteps) || 2), 1, 16),
            velocity: clamp(Number(nt.velocity) || 0.78, 0.2, 1.0),
          };
        })
      : [];

  const cleanSteps = (arr: unknown): number[] =>
    Array.isArray(arr)
      ? Array.from(new Set(arr.map((v) => clamp(Math.round(Number(v)), 0, 15)))).slice(0, 16)
      : [];

  const sections: SanitizedSection[] = rawSections.map((sec: unknown, idx: number) => {
    const s = (sec && typeof sec === 'object' ? sec : {}) as Record<string, unknown>;
    const name = String(s.name || `Section ${idx + 1}`).slice(0, 40);
    const defaultEnergy = FULL_SONG_SECTION_BLUEPRINT[idx]?.energy ?? (/refrain|chorus|drop|final/i.test(name) ? 0.92 : /intro|outro/i.test(name) ? 0.45 : 0.72);
    const energy = clamp(Number(s.energy) || defaultEnergy, 0.25, 1.0);

    const chords: SanitizedChord[] = Array.isArray(s.chords) && s.chords.length > 0
      ? s.chords.slice(0, 8).map((c: unknown) => {
          const ch = (c && typeof c === 'object' ? c : {}) as Record<string, unknown>;
          const intervals = Array.isArray(ch.intervals) && ch.intervals.length > 0
            ? ch.intervals.slice(0, 5).map((n) => clamp(Math.round(Number(n) || 0), 0, 24))
            : [0, 4, 7];
          return {
            rootMidi: clamp(Math.round(Number(ch.rootMidi) || 55), 36, 72),
            intervals,
            durationBeats: clamp(Number(ch.durationBeats) || 4, 1, 8),
          };
        })
      : [
          { rootMidi: 55, intervals: [0, 4, 7], durationBeats: 4 }, // G
          { rootMidi: 52, intervals: [0, 3, 7], durationBeats: 4 }, // Em
          { rootMidi: 48, intervals: [0, 4, 7], durationBeats: 4 }, // C
          { rootMidi: 50, intervals: [0, 4, 7], durationBeats: 4 }, // D
        ];

    const rawDrums = (s.drums && typeof s.drums === 'object' ? s.drums : {}) as Record<string, unknown>;
    const shaker = cleanSteps(rawDrums.shaker);
    const conga = cleanSteps(rawDrums.conga);
    const bell = cleanSteps(rawDrums.bell);

    const guitar = mapNotes(s.guitar, 48, 88);
    const organ = mapNotes(s.organ, 44, 84);
    const strings = mapNotes(s.strings, 48, 90);
    const choir = mapNotes(s.choir, 52, 86);

    const vd = (s.vocalDirection && typeof s.vocalDirection === 'object' ? s.vocalDirection : undefined) as Record<string, unknown> | undefined;

    return {
      name,
      bars: clamp(Math.round(Number(s.bars) || (isFullSong ? 8 : 2)), 1, maxBarsPerSection),
      energy,
      chords,
      melody: mapNotes(s.melody, 48, 88),
      bass: mapNotes(s.bass, 28, 54),
      guitar: guitar.length > 0 ? guitar : deriveGuitarPattern(chords, profile, energy),
      organ: organ.length > 0 ? organ : deriveOrganPattern(chords, energy),
      strings: strings.length > 0 ? strings : deriveStringsPattern(chords, energy),
      choir: choir.length > 0 ? choir : deriveChoirPattern(chords, energy, name),
      drums: {
        kick: cleanSteps(rawDrums.kick),
        snare: cleanSteps(rawDrums.snare),
        hihat: cleanSteps(rawDrums.hihat),
        clap: cleanSteps(rawDrums.clap),
        shaker: shaker.length > 0 ? shaker : profile === 'afro_gospel' ? [0, 2, 4, 6, 8, 10, 12, 14] : [],
        conga: conga.length > 0 ? conga : profile === 'afro_gospel' ? [3, 6, 11, 14] : [],
        bell: bell.length > 0 ? bell : profile === 'afro_gospel' ? [0, 3, 6, 10, 12] : [],
      },
      vocalDirection: vd
        ? {
            leadLine: vd.leadLine ? String(vd.leadLine).slice(0, 300) : undefined,
            choirLine: vd.choirLine ? String(vd.choirLine).slice(0, 300) : undefined,
            intensity: vd.intensity === 'soft' || vd.intensity === 'powerful' ? vd.intensity : 'medium',
          }
        : undefined,
    };
  });

  if (sections.length === 0) {
    sections.push({
      name: 'Couplet 1',
      bars: 4,
      energy: 0.72,
      chords: [
        { rootMidi: 55, intervals: [0, 4, 7], durationBeats: 4 },
        { rootMidi: 52, intervals: [0, 3, 7], durationBeats: 4 },
        { rootMidi: 48, intervals: [0, 4, 7], durationBeats: 4 },
        { rootMidi: 50, intervals: [0, 4, 7], durationBeats: 4 },
      ],
      melody: [
        { step: 0, midi: 67, durationSteps: 3, velocity: 0.85 },
        { step: 4, midi: 71, durationSteps: 2, velocity: 0.82 },
        { step: 8, midi: 74, durationSteps: 4, velocity: 0.9 },
        { step: 12, midi: 72, durationSteps: 2, velocity: 0.78 },
      ],
      bass: [
        { step: 0, midi: 43, durationSteps: 3, velocity: 0.9 },
        { step: 6, midi: 40, durationSteps: 2, velocity: 0.85 },
        { step: 8, midi: 36, durationSteps: 4, velocity: 0.9 },
        { step: 14, midi: 38, durationSteps: 2, velocity: 0.85 },
      ],
      guitar: [],
      organ: [],
      strings: [],
      choir: [],
      drums: {
        kick: [0, 4, 8, 12],
        snare: [4, 12],
        hihat: [0, 2, 4, 6, 8, 10, 12, 14],
        clap: [12],
        shaker: [0, 2, 4, 6, 8, 10, 12, 14],
        conga: [3, 6, 11, 14],
        bell: [0, 3, 6, 10, 12],
      },
    });
    sections[0].guitar = deriveGuitarPattern(sections[0].chords, profile, 0.72);
    sections[0].organ = deriveOrganPattern(sections[0].chords, 0.72);
    sections[0].strings = deriveStringsPattern(sections[0].chords, 0.72);
    sections[0].choir = deriveChoirPattern(sections[0].chords, 0.72, 'Couplet 1');
  }

  // In full_song mode, arrange into the canonical 8-section song form (2m45s - 3m30s)
  let finalSections = sections;
  if (isFullSong) {
    if (sections.length < 8) {
      const findMotif = (regex: RegExp, fallbackIdx: number) =>
        sections.find((s) => regex.test(s.name)) || sections[Math.min(fallbackIdx, sections.length - 1)];

      const introMotif = findMotif(/intro/i, 0);
      const verseMotif = findMotif(/couplet|verse/i, 1);
      const chorusMotif = findMotif(/refrain|chorus|drop/i, 2);
      const bridgeMotif = findMotif(/pont|bridge/i, 3);

      const motifMap = [
        introMotif,
        verseMotif,
        verseMotif,
        chorusMotif,
        verseMotif,
        bridgeMotif,
        chorusMotif,
        introMotif,
      ];

      finalSections = FULL_SONG_SECTION_BLUEPRINT.map((bp, idx) => {
        const donor = motifMap[idx] || sections[0];
        return {
          ...donor,
          name: bp.name,
          bars: bp.weight,
          energy: bp.energy,
          guitar: deriveGuitarPattern(donor.chords, profile, bp.energy),
          organ: deriveOrganPattern(donor.chords, bp.energy),
          strings: deriveStringsPattern(donor.chords, bp.energy),
          choir: deriveChoirPattern(donor.chords, bp.energy, bp.name),
        };
      });
    }

    const targetSec = clamp(options?.targetDurationSec || 190, 165, 210);
    const barDurationSec = (4 * 60) / bpm;
    const targetTotalBars = Math.round(targetSec / barDurationSec);
    const currentTotalBars = finalSections.reduce((acc, s) => acc + s.bars, 0);

    if (currentTotalBars < Math.floor(165 / barDurationSec) || currentTotalBars > Math.ceil(210 / barDurationSec)) {
      const scale = targetTotalBars / Math.max(1, currentTotalBars);
      finalSections.forEach((sec, idx) => {
        const bpWeight = FULL_SONG_SECTION_BLUEPRINT[idx]?.weight || sec.bars;
        const scaled = Math.round((sec.bars >= 4 ? sec.bars : bpWeight) * scale);
        sec.bars = clamp(scaled, 4, 24);
      });
    }
  }

  const totalBars = finalSections.reduce((acc, s) => acc + s.bars, 0);
  const durationSec = Math.max(12, Math.round((totalBars * 4 * 60) / bpm));

  return {
    title: String(raw.title || fallbackPrompt.slice(0, 42) || 'Session Sans Titre').slice(0, 120),
    genre: genreStr,
    mood: String(raw.mood || fallbackMood || 'Atmospheric').slice(0, 60),
    bpm,
    musicalKey: String(raw.musicalKey || (profile === 'afro_gospel' ? 'G major' : 'Am')).slice(0, 24),
    durationSec,
    lyrics: formatLyricsSections(String(raw.lyrics || '')),
    arrangementNotes: String(raw.arrangementNotes || '').slice(0, 1000),
    synthPreset,
    sections: finalSections,
  };
}
