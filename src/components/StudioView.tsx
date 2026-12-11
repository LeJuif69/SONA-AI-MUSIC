import { useEffect, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Mic,
  Pause,
  Play,
  Plus,
  Save,
  Sparkles,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import type {
  AppLanguage,
  DrumPattern,
  InstrumentRole,
  MidiNoteEvent,
  StudioChannel,
  StudioProject,
  TrackRecord,
  VoiceIdentityProfile,
} from '../types/music';

interface StudioViewProps {
  language: AppLanguage;
  project: StudioProject;
  onUpdateProject: (next: StudioProject) => void;
  onSaveProject: (project: StudioProject) => Promise<void>;
  savedProjects: StudioProject[];
  onLoadProject: (project: StudioProject) => void;
  selectedVoiceProfile?: VoiceIdentityProfile | null;
}

// Full chromatic 4-octave range (C6 down to C2: MIDI 84..36) so all musical keys are editable
const PIANO_ROLL_NOTES = Array.from({ length: 49 }, (_, i) => 84 - i);
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

function midiLabel(midi: number): string {
  const octave = Math.floor(midi / 12) - 1;
  return `${NOTE_NAMES[midi % 12]}${octave}`;
}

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
  const tracks: StudioChannel[] = [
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

  if (sec?.guitar && sec.guitar.length > 0) {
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

  if (sec?.organ && sec.organ.length > 0) {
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

  if (sec?.choir && sec.choir.length > 0) {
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
  if (clipUrl) {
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

export function StudioView({
  language,
  project,
  onUpdateProject,
  onSaveProject,
  savedProjects,
  onLoadProject,
  selectedVoiceProfile,
}: StudioViewProps) {
  const isFr = language === 'fr';
  const [selectedChannelId, setSelectedChannelId] = useState<string>(project.tracks[0]?.id || '');
  const [studioPlaying, setStudioPlaying] = useState(false);
  const [activeStep, setActiveStep] = useState(0);
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [recordingChannelId, setRecordingChannelId] = useState<string | null>(null);
  const [vocalTextPrompt, setVocalTextPrompt] = useState('');
  const [vocalVoice, setVocalVoice] = useState('Kore');
  const [statusNote, setStatusNote] = useState('');
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    const unsub = audioEngine.subscribe((st) => {
      setStudioPlaying(st.isPlaying);
      setActiveStep(st.currentStep % 16);
    });
    return unsub;
  }, []);

  useEffect(() => {
    audioEngine.updateLiveProject(project);
  }, [project]);

  useEffect(() => {
    if (!project.tracks.some((t) => t.id === selectedChannelId) && project.tracks.length > 0) {
      setSelectedChannelId(project.tracks[0].id);
    }
  }, [project.tracks, selectedChannelId]);

  const selectedChannel = project.tracks.find((c) => c.id === selectedChannelId) || project.tracks[0];

  const togglePlay = () => {
    if (studioPlaying) {
      audioEngine.pause();
    } else {
      void audioEngine.playStudioProject(project, activeStep);
    }
  };

  const stopPlay = () => {
    audioEngine.stop();
    setActiveStep(0);
  };

  const updateChannel = (channelId: string, updater: (ch: StudioChannel) => StudioChannel) => {
    const nextTracks = project.tracks.map((ch) => (ch.id === channelId ? updater(ch) : ch));
    onUpdateProject({ ...project, tracks: nextTracks, updatedAtMs: Date.now() });
  };

  const toggleDrumCell = (lane: keyof DrumPattern, step: number) => {
    if (!selectedChannel || (selectedChannel.type !== 'drums' && selectedChannel.type !== 'percussion')) return;
    updateChannel(selectedChannel.id, (ch) => {
      const current = ch.drumPattern[lane] || [];
      const nextLane = current.includes(step)
        ? current.filter((s) => s !== step)
        : [...current, step].sort((a, b) => a - b);
      return {
        ...ch,
        drumPattern: {
          ...ch.drumPattern,
          [lane]: nextLane,
        },
      };
    });
  };

  const isMelodicChannel = (t: StudioChannel['type']) =>
    t === 'lead' || t === 'bass' || t === 'chords' || t === 'guitar' || t === 'organ' || t === 'strings' || t === 'choir';

  const togglePianoRollCell = (midi: number, step: number) => {
    if (!selectedChannel || !isMelodicChannel(selectedChannel.type)) {
      return;
    }
    const exists = selectedChannel.notes.some((n) => n.midi === midi && n.step === step);
    if (!exists) {
      audioEngine.previewMidiNote(midi, selectedChannel.waveform, 0.22);
    }
    updateChannel(selectedChannel.id, (ch) => {
      const nextNotes = exists
        ? ch.notes.filter((n) => !(n.midi === midi && n.step === step))
        : [...ch.notes, { step, midi, durationSteps: 2, velocity: 0.85 }];
      return { ...ch, notes: nextNotes };
    });
  };

  const addTrack = (type: StudioChannel['type']) => {
    if (project.tracks.length >= 12) return;
    const id = `ch_${Date.now()}`;
    const names: Record<StudioChannel['type'], string> = {
      drums: 'Batterie',
      percussion: 'Percussions Makossa',
      bass: 'Basse Électrique',
      lead: 'Synthé Mélodie',
      chords: 'Piano Accords',
      guitar: 'Guitare Électrique',
      organ: 'Orgue Hammond',
      strings: 'Cordes & Pads',
      choir: 'Chœurs Gospel',
      vocal: 'Voix IA',
      mic: 'Piste Micro',
    };
    const colors: Record<StudioChannel['type'], string> = {
      drums: '#f97316',
      percussion: '#fb923c',
      bass: '#3b82f6',
      lead: '#10b981',
      chords: '#8b5cf6',
      guitar: '#06b6d4',
      organ: '#f59e0b',
      strings: '#6366f1',
      choir: '#a855f7',
      vocal: '#ec4899',
      mic: '#eab308',
    };
    const roleMap: Partial<Record<StudioChannel['type'], InstrumentRole>> = {
      chords: 'piano',
      guitar: 'guitar',
      organ: 'organ',
      strings: 'strings',
      choir: 'choir',
      bass: 'bass',
      drums: 'drums',
      percussion: 'percussion',
    };
    const nextChannel: StudioChannel = {
      id,
      name: names[type],
      type,
      instrumentRole: roleMap[type],
      color: colors[type],
      waveform: type === 'bass' ? 'triangle' : type === 'lead' || type === 'choir' ? 'sawtooth' : 'sine',
      dsp: { volume: 0.85, pan: 0, mute: false, solo: false, eqLow: 0, eqMid: 0, eqHigh: 0, reverbSend: 0.22 },
      notes: [],
      drumPattern: { kick: [], snare: [], hihat: [], clap: [], shaker: [], conga: [], bell: [] },
    };
    onUpdateProject({ ...project, tracks: [...project.tracks, nextChannel], updatedAtMs: Date.now() });
    setSelectedChannelId(id);
  };

  const removeChannel = (id: string) => {
    if (project.tracks.length <= 1) return;
    const filtered = project.tracks.filter((c) => c.id !== id);
    onUpdateProject({ ...project, tracks: filtered, updatedAtMs: Date.now() });
  };

  const handleGenerateAiPattern = async () => {
    if (!selectedChannel || selectedChannel.type === 'vocal' || selectedChannel.type === 'mic') return;
    setAiLoading(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/studio/ai-pattern', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          style: project.name,
          bpm: project.bpm,
          musicalKey: 'Am',
          targetInstrument: selectedChannel.type,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Pattern error');
      const pat = data.pattern;
      updateChannel(selectedChannel.id, (ch) => ({
        ...ch,
        notes: ch.type === 'drums' ? ch.notes : (pat.notes || []).slice(0, 32),
        drumPattern: ch.type === 'drums' && pat.drumPattern ? pat.drumPattern : ch.drumPattern,
      }));
      setStatusNote(isFr ? 'Motif IA généré et chargé.' : 'AI pattern loaded.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Erreur pattern IA');
    } finally {
      setAiLoading(false);
    }
  };

  const handleGenerateChannelVocal = async () => {
    if (!selectedChannel || !vocalTextPrompt.trim()) return;
    setAiLoading(true);
    setStatusNote('');
    try {
      const res = await fetch('/api/vocals/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: vocalTextPrompt.trim(),
          style: 'Studio vocal stem, rhythmic clear delivery',
          voiceName: vocalVoice,
          mode: 'single',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'TTS failed');
      updateChannel(selectedChannel.id, (ch) => ({ ...ch, audioDataUrl: data.audioDataUrl }));
      setStatusNote(isFr ? 'Prise vocale IA intégrée à la piste.' : 'AI vocal clip added to channel.');
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Erreur voix IA');
    } finally {
      setAiLoading(false);
    }
  };

  const handleApplyVoiceIdentity = async () => {
    if (!selectedChannel || !selectedChannel.audioDataUrl || !selectedVoiceProfile) return;
    setAiLoading(true);
    setStatusNote('');
    try {
      const sourceB64 = selectedChannel.audioDataUrl.split(',')[1] || '';
      const targetB64 = selectedVoiceProfile.audioDataUrl.split(',')[1] || '';
      // Compute natural semitone offset toward user's estimated pitch
      const estimatedOffset = Math.max(-6, Math.min(6, Math.round(12 * Math.log2((selectedVoiceProfile.estimatedPitchHz || 155) / 165))));
      const res = await fetch('/api/vocals/convert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sourceAudioBase64: sourceB64,
          targetVoiceAudioBase64: targetB64,
          targetProfileName: selectedVoiceProfile.name,
          pitchSemitones: estimatedOffset,
          choirSpread: selectedChannel.dsp.choirSpread ?? 0.3,
          targetPitchHz: selectedVoiceProfile.estimatedPitchHz,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Voice identity conversion error');

      if (data.mode === 'external_neural_vc' && data.audioDataUrl) {
        updateChannel(selectedChannel.id, (ch) => ({
          ...ch,
          audioDataUrl: data.audioDataUrl,
        }));
        setStatusNote(
          isFr
            ? `Identité vocale "${selectedVoiceProfile.name}" convertie par ${data.model}.`
            : `Voice identity "${selectedVoiceProfile.name}" converted via ${data.model}.`
        );
      } else {
        updateChannel(selectedChannel.id, (ch) => ({
          ...ch,
          dsp: {
            ...ch.dsp,
            pitchSemitones: data.dspAdjustments?.pitchSemitones ?? estimatedOffset,
            choirSpread: data.dspAdjustments?.choirSpread ?? 0.35,
          },
        }));
        setStatusNote(
          isFr
            ? `Profil DSP "${selectedVoiceProfile.name}" (${selectedVoiceProfile.vocalRange}) appliqué (${estimatedOffset >= 0 ? '+' : ''}${estimatedOffset} demi-tons + doublage chœurs).`
            : `Local DSP profile "${selectedVoiceProfile.name}" applied (${estimatedOffset} st + choir doubler).`
        );
      }
    } catch (err) {
      setStatusNote(err instanceof Error ? err.message : 'Erreur identité vocale');
    } finally {
      setAiLoading(false);
    }
  };

  const toggleChannelMicRecord = async (channelId: string) => {
    if (recordingChannelId === channelId && recorderRef.current) {
      recorderRef.current.stop();
      setRecordingChannelId(null);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      recChunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) recChunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(recChunksRef.current, { type: rec.mimeType || 'audio/webm' });
        const reader = new FileReader();
        reader.onloadend = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (dataUrl) {
            updateChannel(channelId, (ch) => ({ ...ch, audioDataUrl: dataUrl }));
            setStatusNote(isFr ? 'Prise micro enregistrée sur la piste.' : 'Microphone take recorded.');
          }
        };
        reader.readAsDataURL(blob);
      };
      rec.start();
      recorderRef.current = rec;
      setRecordingChannelId(channelId);
    } catch {
      setStatusNote(isFr ? 'Microphone indisponible.' : 'Microphone unavailable.');
    }
  };

  const handleExportMasterWav = async () => {
    setExporting(true);
    try {
      const blob = await audioEngine.exportStudioProjectToWav(project, 4);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${project.name.replace(/[^a-zA-Z0-9_-]/g, '_')}_master.wav`;
      a.click();
      URL.revokeObjectURL(url);
    } finally {
      setExporting(false);
    }
  };

  return (
    <div className="max-w-[1400px] mx-auto px-6 py-6 space-y-6">
      {/* Studio Top Transport & Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-[#131317] border border-white/[0.08] rounded-2xl px-5 py-3.5">
        <div className="flex items-center gap-4 min-w-0">
          <input
            type="text"
            value={project.name}
            onChange={(e) => onUpdateProject({ ...project, name: e.target.value })}
            aria-label={isFr ? 'Nom du projet' : 'Project name'}
            className="bg-transparent font-display text-lg font-semibold text-white border-b border-transparent focus:border-white/20 focus:outline-none truncate max-w-[240px]"
          />

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={togglePlay}
              className="w-9 h-9 rounded-lg bg-white text-black flex items-center justify-center hover:bg-zinc-200 transition-colors cursor-pointer"
              aria-label={studioPlaying ? 'Pause' : 'Play'}
            >
              {studioPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            </button>
            <button
              type="button"
              onClick={stopPlay}
              className="w-9 h-9 rounded-lg bg-[#1d1d24] text-zinc-200 border border-white/10 flex items-center justify-center hover:bg-[#272730] transition-colors cursor-pointer"
              aria-label="Stop"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
            </button>
          </div>

          <div className="flex items-center gap-2 px-3 py-1.5 bg-[#0b0b0d] border border-white/[0.08] rounded-lg">
            <span className="text-xs text-zinc-400">BPM</span>
            <input
              type="number"
              min={50}
              max={200}
              value={project.bpm}
              onChange={(e) =>
                onUpdateProject({ ...project, bpm: Math.max(50, Math.min(200, Number(e.target.value) || 120)) })
              }
              className="w-12 bg-transparent font-mono text-xs text-white text-right focus:outline-none tabular-nums"
            />
          </div>

          <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 bg-[#0b0b0d] border border-white/[0.08] rounded-lg">
            <Volume2 className="w-3.5 h-3.5 text-zinc-400" />
            <input
              type="range"
              min={0}
              max={1.2}
              step={0.02}
              value={project.masterGain}
              onChange={(e) => onUpdateProject({ ...project, masterGain: Number(e.target.value) })}
              className="studio-slider w-20"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {savedProjects.length > 0 && (
            <select
              value={project.id}
              onChange={(e) => {
                const found = savedProjects.find((p) => p.id === e.target.value);
                if (found) onLoadProject(found);
              }}
              className="bg-[#0b0b0d] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-zinc-300"
            >
              <option value={project.id}>{project.name}</option>
              {savedProjects
                .filter((p) => p.id !== project.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
            </select>
          )}

          <button
            type="button"
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                await onSaveProject(project);
                setStatusNote(isFr ? 'Projet sauvegardé.' : 'Project saved.');
              } finally {
                setSaving(false);
              }
            }}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1d1d24] text-white text-xs font-medium border border-white/10 hover:bg-[#272730] transition-colors cursor-pointer"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            {isFr ? 'Sauvegarder' : 'Save'}
          </button>

          <button
            type="button"
            disabled={exporting}
            onClick={handleExportMasterWav}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
          >
            {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
            {isFr ? 'Master WAV' : 'Export WAV'}
          </button>
        </div>
      </div>

      {statusNote && (
        <div className="px-4 py-2 bg-[#16161c] border border-white/[0.08] rounded-lg text-xs text-zinc-300">
          {statusNote}
        </div>
      )}

      {/* Main Studio Grid: Track List & Sequencer/Piano Roll + DSP Channel Strip */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Track Rack (Left 4 cols) */}
        <div className="xl:col-span-4 bg-[#131317] border border-white/[0.08] rounded-2xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.08]">
            <h2 className="text-sm font-semibold text-white">{isFr ? 'Pistes Multipistes' : 'Tracks'}</h2>
            <div className="flex flex-wrap items-center gap-1">
              <button
                type="button"
                onClick={() => addTrack('guitar')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {isFr ? 'Guitare' : 'Guitar'}
              </button>
              <button
                type="button"
                onClick={() => addTrack('organ')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {isFr ? 'Orgue' : 'Organ'}
              </button>
              <button
                type="button"
                onClick={() => addTrack('choir')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {isFr ? 'Chœurs' : 'Choir'}
              </button>
              <button
                type="button"
                onClick={() => addTrack('vocal')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> {isFr ? 'Voix' : 'Vocal'}
              </button>
              <button
                type="button"
                onClick={() => addTrack('mic')}
                className="inline-flex items-center gap-1 px-2 py-1 text-[11px] rounded-md bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 cursor-pointer"
              >
                <Plus className="w-3 h-3" /> Micro
              </button>
            </div>
          </div>

          <div className="space-y-2">
            {project.tracks.map((ch) => {
              const isSelected = ch.id === selectedChannel?.id;
              return (
                <div
                  key={ch.id}
                  onClick={() => setSelectedChannelId(ch.id)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') setSelectedChannelId(ch.id);
                  }}
                  className={`p-3 rounded-xl border transition-colors cursor-pointer space-y-2.5 ${
                    isSelected
                      ? 'bg-[#1b1b22] border-white/25'
                      : 'bg-[#0e0e12] border-white/[0.06] hover:border-white/15'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: ch.color }}
                      />
                      <span className="text-sm font-medium text-white truncate">{ch.name}</span>
                      <span className="text-xs text-zinc-500 capitalize">{ch.type}</span>
                    </div>

                    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() =>
                          updateChannel(ch.id, (c) => ({ ...c, dsp: { ...c.dsp, mute: !c.dsp.mute } }))
                        }
                        className={`w-6 h-6 rounded text-[11px] font-semibold cursor-pointer ${
                          ch.dsp.mute ? 'bg-red-500/80 text-white' : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                        }`}
                      >
                        M
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateChannel(ch.id, (c) => ({ ...c, dsp: { ...c.dsp, solo: !c.dsp.solo } }))
                        }
                        className={`w-6 h-6 rounded text-[11px] font-semibold cursor-pointer ${
                          ch.dsp.solo ? 'bg-amber-400 text-black' : 'bg-white/[0.06] text-zinc-400 hover:text-white'
                        }`}
                      >
                        S
                      </button>
                      {project.tracks.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeChannel(ch.id)}
                          aria-label="Supprimer piste"
                          className="w-6 h-6 rounded bg-white/[0.04] text-zinc-500 hover:text-red-400 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="range"
                      min={0}
                      max={1.4}
                      step={0.02}
                      value={ch.dsp.volume}
                      onChange={(e) =>
                        updateChannel(ch.id, (c) => ({ ...c, dsp: { ...c.dsp, volume: Number(e.target.value) } }))
                      }
                      className="studio-slider flex-1"
                    />
                    <span className="font-mono text-[11px] text-zinc-400 tabular-nums w-10 text-right">
                      {Math.round(ch.dsp.volume * 100)}%
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Center/Right: Selected Track Editor (Piano Roll / Step Sequencer / Vocal) + DSP EQ */}
        {selectedChannel && (
          <div className="xl:col-span-8 space-y-6">
            <div className="bg-[#131317] border border-white/[0.08] rounded-2xl p-5 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
                <div className="flex items-center gap-3">
                  <span className="w-3 h-3 rounded-sm" style={{ backgroundColor: selectedChannel.color }} />
                  <h3 className="font-display text-base font-semibold text-white">{selectedChannel.name}</h3>
                  {isMelodicChannel(selectedChannel.type) && (
                    <select
                      value={selectedChannel.instrumentRole || selectedChannel.type}
                      onChange={(e) =>
                        updateChannel(selectedChannel.id, (c) => ({
                          ...c,
                          instrumentRole: e.target.value as InstrumentRole,
                        }))
                      }
                      className="bg-[#0b0b0d] border border-white/[0.1] rounded-md px-2.5 py-1 text-xs text-zinc-200"
                    >
                      <option value="piano">Piano Acoustique</option>
                      <option value="guitar">Guitare Électrique</option>
                      <option value="bass">Basse Électrique</option>
                      <option value="organ">Orgue Hammond</option>
                      <option value="strings">Cordes & Pads</option>
                      <option value="choir">Chœurs Gospel</option>
                      <option value="synth">Synthétiseur</option>
                    </select>
                  )}
                </div>

                {(selectedChannel.type === 'drums' ||
                  selectedChannel.type === 'percussion' ||
                  isMelodicChannel(selectedChannel.type)) && (
                  <button
                    type="button"
                    disabled={aiLoading}
                    onClick={handleGenerateAiPattern}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1d1d24] border border-white/10 text-xs font-medium text-white hover:bg-[#282832] transition-colors cursor-pointer disabled:opacity-50"
                  >
                    {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-orange-400" />}
                    {isFr ? 'Générer Groove IA' : 'AI Groove'}
                  </button>
                )}
              </div>

              {/* Editor Body by Track Type */}
              {(selectedChannel.type === 'drums' || selectedChannel.type === 'percussion') && (
                <div className="space-y-2.5 overflow-x-auto pb-2">
                  {(['kick', 'snare', 'hihat', 'clap', 'shaker', 'conga', 'bell'] as const).map((lane) => (
                    <div key={lane} className="flex items-center gap-2 min-w-[600px]">
                      <span className="w-16 text-xs font-medium text-zinc-400 capitalize shrink-0">{lane}</span>
                      <div className="grid grid-cols-16 gap-1 flex-1">
                        {Array.from({ length: 16 }).map((_, step) => {
                          const active = (selectedChannel.drumPattern[lane] || []).includes(step);
                          const isCurrent = studioPlaying && activeStep === step;
                          const beatAccent = step % 4 === 0;
                          return (
                            <button
                              key={step}
                              type="button"
                              onClick={() => toggleDrumCell(lane, step)}
                              className={`h-8 rounded transition-colors cursor-pointer border ${
                                active
                                  ? 'bg-orange-500 border-orange-400'
                                  : beatAccent
                                    ? 'bg-[#1a1a22] border-white/[0.09] hover:border-white/25'
                                    : 'bg-[#0e0e13] border-white/[0.05] hover:border-white/20'
                              } ${isCurrent ? 'ring-2 ring-white' : ''}`}
                              aria-label={`${lane} step ${step + 1}`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {isMelodicChannel(selectedChannel.type) && (
                <div className="max-h-72 overflow-y-auto overflow-x-auto border border-white/[0.06] rounded-xl bg-[#0b0b0d]">
                  <div className="min-w-[640px]">
                    {PIANO_ROLL_NOTES.map((midi) => {
                      const label = midiLabel(midi);
                      const isSharp = label.includes('#');
                      return (
                        <div key={midi} className="flex items-center border-b border-white/[0.04] h-6">
                          <span
                            className={`w-12 px-2 font-mono text-[10px] shrink-0 border-r border-white/[0.08] h-full flex items-center ${
                              isSharp ? 'bg-[#111116] text-zinc-500' : 'bg-[#16161d] text-zinc-300'
                            }`}
                          >
                            {label}
                          </span>
                          <div className="grid grid-cols-16 flex-1 h-full">
                            {Array.from({ length: 16 }).map((_, step) => {
                              const active = selectedChannel.notes.some((n) => n.midi === midi && n.step === step);
                              const isCurrent = studioPlaying && activeStep === step;
                              return (
                                <button
                                  key={step}
                                  type="button"
                                  onClick={() => togglePianoRollCell(midi, step)}
                                  className={`h-full border-r border-white/[0.04] transition-colors cursor-pointer ${
                                    active
                                      ? 'bg-emerald-500/85 hover:bg-emerald-400'
                                      : step % 4 === 0
                                        ? 'bg-white/[0.02] hover:bg-white/[0.08]'
                                        : 'hover:bg-white/[0.06]'
                                  } ${isCurrent ? 'bg-white/15' : ''}`}
                                  aria-label={`${label} step ${step + 1}`}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {(selectedChannel.type === 'vocal' || selectedChannel.type === 'mic') && (
                <div className="p-4 bg-[#0b0b0d] border border-white/[0.08] rounded-xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-1">
                      <p className="text-sm font-medium text-white">
                        {selectedChannel.type === 'mic'
                          ? isFr
                            ? 'Enregistrement Microphone Direct'
                            : 'Direct Microphone Recording'
                          : isFr
                            ? 'Générateur de Piste Vocale IA'
                            : 'AI Vocal Stem Generator'}
                      </p>
                      <p className="text-xs text-zinc-400">
                        {selectedChannel.audioDataUrl
                          ? isFr
                            ? 'Clip audio prêt sur cette piste.'
                            : 'Audio clip loaded on this track.'
                          : isFr
                            ? 'Enregistrez votre voix ou synthétisez une ligne vocale.'
                            : 'Record your voice or synthesize a vocal phrase.'}
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => toggleChannelMicRecord(selectedChannel.id)}
                      className={`inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                        recordingChannelId === selectedChannel.id
                          ? 'bg-red-500 text-white'
                          : 'bg-[#1a1a22] text-white border border-white/10 hover:bg-[#24242f]'
                      }`}
                    >
                      <Mic className="w-3.5 h-3.5" />
                      {recordingChannelId === selectedChannel.id
                        ? isFr
                          ? 'Arrêter l’enregistrement'
                          : 'Stop Recording'
                        : isFr
                          ? 'Enregistrer Micro'
                          : 'Record Mic'}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
                    <input
                      type="text"
                      value={vocalTextPrompt}
                      onChange={(e) => setVocalTextPrompt(e.target.value)}
                      placeholder={
                        isFr
                          ? 'Texte ou refrain à chanter/interpréter sur cette piste...'
                          : 'Lyrics or hook to synthesize on this track...'
                      }
                      className="flex-1 min-w-[200px] bg-[#141419] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
                    />
                    <select
                      value={vocalVoice}
                      onChange={(e) => setVocalVoice(e.target.value)}
                      className="bg-[#141419] border border-white/[0.1] rounded-lg px-2.5 py-2 text-xs text-zinc-200"
                    >
                      {['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'].map((v) => (
                        <option key={v} value={v}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={aiLoading || !vocalTextPrompt.trim()}
                      onClick={handleGenerateChannelVocal}
                      className="px-3.5 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-50 cursor-pointer"
                    >
                      {aiLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : isFr ? 'Générer Voix' : 'Synthesize'}
                    </button>
                  </div>

                  {selectedChannel.audioDataUrl && (
                    <>
                      <audio controls src={selectedChannel.audioDataUrl} className="w-full h-9" />
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/[0.06] items-center">
                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>{isFr ? 'Hauteur / Tessiture' : 'Pitch Shift'}</span>
                            <span className="font-mono">{selectedChannel.dsp.pitchSemitones ?? 0} st</span>
                          </div>
                          <input
                            type="range"
                            min={-6}
                            max={6}
                            step={1}
                            value={selectedChannel.dsp.pitchSemitones ?? 0}
                            onChange={(e) =>
                              updateChannel(selectedChannel.id, (c) => ({
                                ...c,
                                dsp: { ...c.dsp, pitchSemitones: Number(e.target.value) },
                              }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <div className="space-y-1">
                          <div className="flex justify-between text-[11px] text-zinc-400">
                            <span>{isFr ? 'Doublage Chœurs' : 'Choir Spread'}</span>
                            <span className="font-mono">{Math.round((selectedChannel.dsp.choirSpread ?? 0) * 100)}%</span>
                          </div>
                          <input
                            type="range"
                            min={0}
                            max={1}
                            step={0.05}
                            value={selectedChannel.dsp.choirSpread ?? 0}
                            onChange={(e) =>
                              updateChannel(selectedChannel.id, (c) => ({
                                ...c,
                                dsp: { ...c.dsp, choirSpread: Number(e.target.value) },
                              }))
                            }
                            className="studio-slider w-full"
                          />
                        </div>

                        <button
                          type="button"
                          disabled={aiLoading || !selectedVoiceProfile}
                          onClick={handleApplyVoiceIdentity}
                          className="px-3 py-2 rounded-lg bg-[#1d1d26] border border-white/15 text-xs text-white hover:bg-[#292935] disabled:opacity-45 cursor-pointer"
                        >
                          {selectedVoiceProfile
                            ? isFr
                              ? `Identité : ${selectedVoiceProfile.name}`
                              : `Apply: ${selectedVoiceProfile.name}`
                            : isFr
                              ? 'Sélectionnez une voix dans Moteurs IA'
                              : 'Select voice in AI Engines'}
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Per-Channel DSP Chain (EQ 3 bands + Pan + Reverb Send) */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-3 border-t border-white/[0.08]">
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>{isFr ? 'Pan' : 'Pan'}</span>
                    <span className="font-mono tabular-nums">{selectedChannel.dsp.pan.toFixed(2)}</span>
                  </div>
                  <input
                    type="range"
                    min={-1}
                    max={1}
                    step={0.05}
                    value={selectedChannel.dsp.pan}
                    onChange={(e) =>
                      updateChannel(selectedChannel.id, (c) => ({
                        ...c,
                        dsp: { ...c.dsp, pan: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>EQ Low</span>
                    <span className="font-mono tabular-nums">{selectedChannel.dsp.eqLow} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={selectedChannel.dsp.eqLow}
                    onChange={(e) =>
                      updateChannel(selectedChannel.id, (c) => ({
                        ...c,
                        dsp: { ...c.dsp, eqLow: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>EQ Mid</span>
                    <span className="font-mono tabular-nums">{selectedChannel.dsp.eqMid} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={selectedChannel.dsp.eqMid}
                    onChange={(e) =>
                      updateChannel(selectedChannel.id, (c) => ({
                        ...c,
                        dsp: { ...c.dsp, eqMid: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>EQ High</span>
                    <span className="font-mono tabular-nums">{selectedChannel.dsp.eqHigh} dB</span>
                  </div>
                  <input
                    type="range"
                    min={-12}
                    max={12}
                    step={1}
                    value={selectedChannel.dsp.eqHigh}
                    onChange={(e) =>
                      updateChannel(selectedChannel.id, (c) => ({
                        ...c,
                        dsp: { ...c.dsp, eqHigh: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>

                <div className="space-y-1.5">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span>Reverb</span>
                    <span className="font-mono tabular-nums">
                      {Math.round(selectedChannel.dsp.reverbSend * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={selectedChannel.dsp.reverbSend}
                    onChange={(e) =>
                      updateChannel(selectedChannel.id, (c) => ({
                        ...c,
                        dsp: { ...c.dsp, reverbSend: Number(e.target.value) },
                      }))
                    }
                    className="studio-slider w-full"
                  />
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
