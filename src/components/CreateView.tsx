import { useEffect, useRef, useState } from 'react';
import {
  Dices,
  Download,
  FileAudio,
  Loader2,
  Mic,
  Music2,
  Play,
  Sliders,
  Sparkles,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { audioEngine } from '../audio/audioEngine';
import { signInAnonymously } from 'firebase/auth';
import { auth, persistGeneratedAudioAssets } from '../lib/firebase';
import type { AppLanguage, AudioStemAsset, SectionVocalClip, TrackRecord } from '../types/music';
import { COVER_ASSETS } from '../data/showcaseTracks';

interface CreateViewProps {
  language: AppLanguage;
  initialPrompt?: string;
  userDisplayName: string;
  userUid: string | null;
  onTrackCreated: (track: TrackRecord) => Promise<void>;
  onPlayTrack: (track: TrackRecord) => void;
  onOpenInStudio: (track: TrackRecord) => void;
  onExportWav: (track: TrackRecord) => Promise<void>;
}

const GENRES = [
  'Afro-Gospel Makossa',
  'Synthwave House',
  'Afrobeats',
  'Neo-Soul Lo-Fi',
  'French Rap',
  'Electro Pop',
  'Ambient Techno',
  'Indie Rock',
  'Jazz Fusion',
];

const MOODS = [
  'Triomphant & Lumineux',
  'Euphorique',
  'Mélancolique',
  'Énergique',
  'Chaleureux',
  'Nocturne',
  'Cinématique',
];

const PROMPT_IDEAS_FR = [
  'Makossa camerounais moderne fusionné avec Afro-Gospel contemporain, piano acoustique, guitare électrique expressive, basse groovy, orgue Hammond, percussions africaines et chœurs gospel à 105 BPM en Sol majeur',
  'Afrobeats solaire avec basse ronde, percussions douces et guitare électrique rêveuse à 104 BPM',
  'Synthwave nocturne parisienne avec arpèges analogiques, nappes mélancoliques et batterie punchy',
  'Neo-Soul chaleureux façon Rhodes vintage, groove lo-fi lent et paroles introspectives',
];

const PROMPT_IDEAS_EN = [
  'Modern Cameroonian Makossa blended with contemporary Afro-Gospel, acoustic piano, expressive electric guitar, warm bass groove, Hammond organ, African percussion and gospel choir at 105 BPM in G major',
  'Sunlit Afrobeats with warm sub bass, percussive shakers and dreamy electric guitar at 104 BPM',
  'Parisian midnight synthwave with analog arpeggios, lush pads and crisp electro drums',
  'Warm Neo-Soul Rhodes progression with lo-fi swing groove and reflective lyrics',
];

const MAKOSSA_MASTER_PRESET = {
  prompt:
    'Chanson complète Makossa camerounais moderne & Afro-Gospel contemporain : victoire spirituelle, espérance et gratitude. Arrangement complet : piano acoustique, guitare électrique rythmique et mélodique, basse chaude Makossa, batterie live organique, percussions africaines, orgue Hammond B3, cordes subtiles et chœurs gospel mixtes en appel-réponse.',
  genre: 'Afro-Gospel Makossa',
  mood: 'Triomphant & Lumineux',
  bpm: 105,
  musicalKey: 'G major',
  vocalStyle: 'Chanteur lead masculin africain chaleureux et expressif + chœurs gospel en appel-réponse',
  lyrics: `[Intro]
Sol majeur s'élève dans la lumière du matin
Les tambours résonnent, la foi trace le chemin

[Couplet 1]
Dans les nuits d'épreuve où l'horizon semblait fermé
Une flamme intérieure n'a jamais cessé de briller
Chaque pas fragile devient une force nouvelle
Sous le ciel ouvert, la promesse reste fidèle

[Pré-Refrain]
Lève les yeux, entends monter le chant d'espérance
Les cœurs s'unissent dans une même cadence

[Refrain]
Victoire de la foi, lumière sur nos chemins
Chante avec moi, l'avenir est entre nos mains
Oh-oh-oh, gratitude et joie qui nous élèvent
La grâce triomphe au-delà de tous nos rêves

[Couplet 2]
La guitare répond à l'élan du peuple assemblé
Des rues de Douala aux cœurs prêts à célébrer
Pas de doute ni de peur quand la voix devient prière
Chaque souffle vivant porte la paix sur la terre

[Pont]
(Chœur) Toujours fidèle, plus fort que l'orage
(Lead) Nous avançons ensemble avec courage
(Tous) Gloire et lumière, le chant ne s'éteint pas

[Refrain Final]
Victoire de la foi, lumière sur nos chemins
Chante avec moi, l'avenir est entre nos mains
Oh-oh-oh, toute l'assemblée chante d'une seule voix
L'espérance demeure, la victoire est dans la foi

[Outro]
Guitare et piano s'apaisent dans la clarté
Paix éternelle, gratitude et liberté`,
};

const VOICE_OPTIONS = ['Kore', 'Puck', 'Charon', 'Fenrir', 'Zephyr'] as const;

export function CreateView({
  language,
  initialPrompt = '',
  userDisplayName,
  userUid,
  onTrackCreated,
  onPlayTrack,
  onOpenInStudio,
  onExportWav,
}: CreateViewProps) {
  const isFr = language === 'fr';
  const [mode, setMode] = useState<'simple' | 'custom'>('custom');
  const [productionMode, setProductionMode] = useState<'standard' | 'full_song'>('full_song');
  const [prompt, setPrompt] = useState(initialPrompt);
  const [genre, setGenre] = useState('Afro-Gospel Makossa');
  const [mood, setMood] = useState('Triomphant & Lumineux');
  const [bpm, setBpm] = useState(105);
  const [musicalKey, setMusicalKey] = useState('G major');
  const [instrumentalOnly, setInstrumentalOnly] = useState(false);
  const [customLyrics, setCustomLyrics] = useState('');

  // Vocal AI Studio state
  const [includeAiVocals, setIncludeAiVocals] = useState(false);
  const [vocalMode, setVocalMode] = useState<'single' | 'duet'>('duet');
  const [voiceName, setVoiceName] = useState<string>('Charon');
  const [secondVoiceName, setSecondVoiceName] = useState<string>('Kore');
  const [vocalStyle, setVocalStyle] = useState(
    isFr ? 'Voix studio chaleureuse, expressive et rythmique' : 'Warm expressive contemporary studio vocalist'
  );

  // Audio transcription state
  const [isRecording, setIsRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [transcriptionNote, setTranscriptionNote] = useState('');
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [generating, setGenerating] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [realEngineAvailable, setRealEngineAvailable] = useState(false);
  const [useRealRender, setUseRealRender] = useState(false);
  const [lastRenderNotice, setLastRenderNotice] = useState('');
  const [activeRenderJobId, setActiveRenderJobId] = useState<string | null>(null);
  const [lastCreated, setLastCreated] = useState<TrackRecord | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let mounted = true;
    fetch('/api/engines/status')
      .then((res) => res.json())
      .then((data) => {
        if (mounted && typeof data.realMusicRenderAvailable === 'boolean') {
          setRealEngineAvailable(data.realMusicRenderAvailable);
          setUseRealRender(data.realMusicRenderAvailable);
        }
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  const loadMakossaPreset = () => {
    setMode('custom');
    setProductionMode('full_song');
    setPrompt(MAKOSSA_MASTER_PRESET.prompt);
    setGenre(MAKOSSA_MASTER_PRESET.genre);
    setMood(MAKOSSA_MASTER_PRESET.mood);
    setBpm(MAKOSSA_MASTER_PRESET.bpm);
    setMusicalKey(MAKOSSA_MASTER_PRESET.musicalKey);
    setCustomLyrics(MAKOSSA_MASTER_PRESET.lyrics);
    setVocalStyle(MAKOSSA_MASTER_PRESET.vocalStyle);
    setInstrumentalOnly(false);
    setVocalMode('duet');
    setVoiceName('Charon');
    setSecondVoiceName('Kore');
  };

  const pickRandomPrompt = () => {
    const pool = isFr ? PROMPT_IDEAS_FR : PROMPT_IDEAS_EN;
    const next = pool[Math.floor(Math.random() * pool.length)];
    setPrompt(next);
  };

  const pickCoverForGenre = (selectedGenre: string): string => {
    const g = selectedGenre.toLowerCase();
    if (g.includes('soul') || g.includes('jazz') || g.includes('indie')) return COVER_ASSETS.velvetSoul;
    if (g.includes('electro') || g.includes('pop') || g.includes('afro') || g.includes('makossa')) return COVER_ASSETS.spotlightRemix;
    if (g.includes('techno') || g.includes('synth')) return COVER_ASSETS.midnightSynth;
    return COVER_ASSETS.spotlightArtist;
  };

  const handleCompose = async () => {
    if (!prompt.trim()) {
      setErrorMessage(
        isFr ? 'Décrivez d’abord le style ou l’ambiance du morceau.' : 'Describe your song style or mood first.'
      );
      return;
    }
    setErrorMessage('');
    setGenerating(true);
    setStatusMessage(
      productionMode === 'full_song'
        ? isFr
          ? 'Composition complète 8 sections (2m45–3m30) et orchestration multi-instruments...'
          : 'Composing full 8-section song (2m45–3m30) and band orchestration...'
        : isFr
          ? 'Composition musicale et arrangement MIDI en cours...'
          : 'Composing arrangement and MIDI tracks...'
    );

    try {
      const res = await fetch('/api/music/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: prompt.trim(),
          genre,
          mood,
          bpm: mode === 'custom' ? bpm : undefined,
          musicalKey: mode === 'custom' ? musicalKey : undefined,
          customLyrics: mode === 'custom' ? customLyrics : undefined,
          instrumentalOnly,
          language,
          productionMode,
          targetDurationSec: productionMode === 'full_song' ? 192 : undefined,
          preferExternalEngine: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de la composition.');
      }

      const comp = data.composition;
      let fullSongAudioUrl: string | undefined = data.fullSongAudioUrl;
      let renderedAudioStems: AudioStemAsset[] = [];
      let renderEngineName = fullSongAudioUrl ? String(data.model || 'external worker') : '';
      let renderNotice = '';
      let renderId: string | undefined;
      let audioMimeType = 'audio/wav';

      if (useRealRender && !fullSongAudioUrl) {
        try {
          let currentUser = auth.currentUser;
          if (!currentUser) currentUser = (await signInAnonymously(auth)).user;
          setStatusMessage(isFr ? 'Envoi du rendu réel dans la file…' : 'Queueing neural music render…');
          const token = await currentUser.getIdToken();
          const createResponse = await fetch('/api/music/render', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({
              prompt: prompt.trim(), lyrics: comp.lyrics || customLyrics, style: vocalStyle, genre, mood,
              durationSec: Math.min(210, Math.max(1, Math.round(Number(comp.durationSec) || 180))), language,
              voice: voiceName,
            }),
          });
          const createdJob = await createResponse.json();
          if (!createResponse.ok || typeof createdJob.jobId !== 'string') throw new Error(createdJob.error || 'Impossible de créer le job de rendu.');
          renderId = createdJob.jobId;
          setActiveRenderJobId(createdJob.jobId);
          const deadline = Date.now() + 215_000;
          while (Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const pollToken = await currentUser.getIdToken();
            const statusResponse = await fetch(`/api/jobs/${encodeURIComponent(createdJob.jobId)}`, {
              headers: { Authorization: `Bearer ${pollToken}` },
            });
            const job = await statusResponse.json();
            if (!statusResponse.ok) throw new Error(job.error || 'Le suivi du rendu a échoué.');
            setStatusMessage(
              isFr
                ? `Rendu réel : ${job.status} · ${Math.round(job.progress || 0)} %`
                : `Real render: ${job.status} · ${Math.round(job.progress || 0)}%`
            );
            if (job.status === 'done' && typeof job.audioUrl === 'string') {
              fullSongAudioUrl = job.audioUrl;
              audioMimeType = typeof job.audioMimeType === 'string' ? job.audioMimeType : 'audio/wav';
              renderedAudioStems = Array.isArray(job.stems)
                ? job.stems.filter((stem: unknown) => stem && typeof stem === 'object' && typeof (stem as { audioUrl?: unknown }).audioUrl === 'string')
                    .map((stem: { name?: unknown; audioUrl: string; mimeType?: unknown }) => ({
                      name: String(stem.name || 'stem').slice(0, 40), audioUrl: stem.audioUrl,
                      ...(typeof stem.mimeType === 'string' ? { mimeType: stem.mimeType } : {}),
                    }))
                : [];
              setActiveRenderJobId(null);
              renderEngineName = String(job.engine || 'worker neuronal configuré');
              renderNotice = isFr ? `Rendu audio réel · ${renderEngineName}` : `Real audio render · ${renderEngineName}`;
              break;
            }
            if (job.status === 'error') throw new Error(job.error || 'Le moteur réel a échoué.');
          }
          if (!fullSongAudioUrl) throw new Error(isFr ? 'Le rendu a dépassé le délai autorisé.' : 'Render timed out.');
        } catch (renderError) {
          setActiveRenderJobId(null);
          renderNotice = isFr
            ? `Aperçu synthétisé — moteur réel indisponible. ${renderError instanceof Error ? renderError.message : ''}`
            : `Synthesized preview — real engine unavailable. ${renderError instanceof Error ? renderError.message : ''}`;
        }
      } else if (!fullSongAudioUrl) {
        renderNotice = isFr
          ? 'Aperçu synthétisé — moteur réel indisponible.'
          : 'Synthesized preview — real engine unavailable.';
      }
      let durableAudioUrl: string | undefined;
      if (fullSongAudioUrl && renderId) {
        try {
          const stored = await persistGeneratedAudioAssets(renderId, fullSongAudioUrl, renderedAudioStems, audioMimeType);
          durableAudioUrl = stored.audioUrl;
          fullSongAudioUrl = stored.audioUrl;
          renderedAudioStems = stored.audioStems;
        } catch (storageError) {
          renderNotice = `${renderNotice}${renderNotice ? ' · ' : ''}${isFr ? 'Audio temporaire : échec de persistance Firebase Storage.' : 'Temporary audio: Firebase Storage persistence failed.'}`;
          console.warn('[audio-persistence] upload failed', storageError);
        }
      }
      setLastRenderNotice(renderNotice);

      let vocalAudioDataUrl: string | undefined;
      const sectionVocalClips: SectionVocalClip[] = [];

      if (includeAiVocals && !instrumentalOnly && comp.lyrics && !fullSongAudioUrl) {
        setStatusMessage(
          isFr
            ? 'Génération des prises vocales synchronisées par section...'
            : 'Generating section-synced vocal clips...'
        );
        const sections = (comp.sections || []) as { name: string; bars: number; vocalDirection?: { leadLine?: string; choirLine?: string } }[];
        const barSec = (4 * 60) / (comp.bpm || 105);

        // Parse lyric blocks per section header if vocalDirection is sparse
        const rawBlocks = String(comp.lyrics)
          .split(/\n(?=\[)/)
          .map((blk) => {
            const lines = blk.split('\n').map((l) => l.trim()).filter(Boolean);
            const header = lines[0]?.replace(/[\[\]]/g, '').toLowerCase() || '';
            const body = lines.slice(1).join('. ');
            return { header, body };
          });

        let barCursor = 0;
        let clipsGenerated = 0;
        for (let sIdx = 0; sIdx < sections.length; sIdx++) {
          const sec = sections[sIdx];
          const startSec = Number((barCursor * barSec).toFixed(2));
          barCursor += sec.bars || 4;

          // Select up to 4 key vocal sections to avoid redundant latency while covering Couplet/Refrain/Pont/Final
          const isVocalSpotlight =
            productionMode === 'full_song'
              ? /couplet 1|refrain|pont|bridge|chorus/i.test(sec.name) && clipsGenerated < 4
              : sIdx === 1 && clipsGenerated < 1;

          if (!isVocalSpotlight) continue;

          const matchedBlock = rawBlocks.find((b) => sec.name.toLowerCase().includes(b.header) || b.header.includes(sec.name.toLowerCase()));
          const leadText = sec.vocalDirection?.leadLine || matchedBlock?.body || '';
          if (!leadText.trim()) continue;

          const isChorus = /refrain|chorus|pont|bridge|final/i.test(sec.name);
          const vRes = await fetch('/api/vocals/generate', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: leadText.slice(0, 500),
              style: vocalStyle,
              voiceName,
              mode: vocalMode === 'duet' || isChorus ? 'duet' : 'single',
              secondText: sec.vocalDirection?.choirLine || (isChorus ? leadText.slice(0, 300) : undefined),
              secondVoiceName,
            }),
          });
          if (vRes.ok) {
            const vData = await vRes.json();
            if (vData.audioDataUrl) {
              sectionVocalClips.push({
                sectionIndex: sIdx,
                sectionName: sec.name,
                startSec,
                audioDataUrl: vData.audioDataUrl,
                speakerMode: vocalMode === 'duet' || isChorus ? 'duet' : 'lead',
                model: vData.model || 'gemini-3.8-flash-tts',
              });
              if (!vocalAudioDataUrl) vocalAudioDataUrl = vData.audioDataUrl;
              clipsGenerated++;
            }
          }
        }
      }

      const trackId = `trk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const now = Date.now();
      const newTrack: TrackRecord = {
        id: trackId,
        ownerId: auth.currentUser?.uid || userUid || 'local_guest',
        authorName: userDisplayName || 'Créateur',
        title: comp.title,
        prompt: prompt.trim(),
        genre: comp.genre || genre,
        mood: comp.mood || mood,
        bpm: comp.bpm,
        musicalKey: comp.musicalKey,
        durationSec: comp.durationSec,
        lyrics: comp.lyrics || '',
        coverUrl: pickCoverForGenre(comp.genre || genre),
        isPublic: false,
        likesCount: 0,
        playsCount: 0,
        arrangement: {
          sections: comp.sections,
          synthPreset: comp.synthPreset,
          arrangementNotes: comp.arrangementNotes,
        },
        vocalAudioDataUrl,
        sectionVocalClips: sectionVocalClips.length > 0 ? sectionVocalClips : undefined,
        fullSongAudioUrl,
        ...(durableAudioUrl ? { audioUrl: durableAudioUrl } : {}),
        ...(renderId ? { renderId } : {}),
        audioStems: renderedAudioStems.length ? renderedAudioStems : undefined,
        mastering: audioEngine.getMastering(),
        productionEngine: fullSongAudioUrl ? renderEngineName : isFr ? 'Web Audio — aperçu synthétisé (moteur réel indisponible)' : 'Web Audio — synthesized preview (real engine unavailable)',
        createdAtMs: now,
        updatedAtMs: now,
      };

      await onTrackCreated(newTrack);
      setLastCreated(newTrack);
      onPlayTrack(newTrack);
      setStatusMessage('');
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Erreur de génération.');
    } finally {
      setGenerating(false);
    }
  };

  const sendAudioForTranscription = async (blob: Blob, mimeType: string) => {
    setTranscribing(true);
    setErrorMessage('');
    try {
      const arrayBuf = await blob.arrayBuffer();
      const bytes = new Uint8Array(arrayBuf);
      let binary = '';
      for (let i = 0; i < bytes.byteLength; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const base64 = btoa(binary);

      const res = await fetch('/api/audio/transcribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64: base64,
          mimeType,
          instruction: isFr
            ? 'Transcris les paroles ou fredonnements et décris le rythme, le genre musical et l’ambiance.'
            : 'Transcribe any lyrics or humming and describe the rhythm, genre, and musical mood.',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Transcription error.');

      const resultText = data.transcription || '';
      setTranscriptionNote(resultText);
      if (resultText && !prompt.trim()) {
        setPrompt(resultText.slice(0, 400));
      }
      if (resultText && mode === 'custom' && !customLyrics.trim()) {
        setCustomLyrics(resultText.slice(0, 2000));
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Impossible d’analyser cet audio.');
    } finally {
      setTranscribing(false);
    }
  };

  const toggleMicCapture = async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        await sendAudioForTranscription(blob, blob.type || 'audio/webm');
      };
      recorder.start();
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
    } catch {
      setErrorMessage(isFr ? 'Accès microphone refusé ou indisponible.' : 'Microphone unavailable.');
    }
  };

  const handleAudioUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await sendAudioForTranscription(file, file.type || 'audio/mpeg');
    e.target.value = '';
  };

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-6">
        <div className="space-y-1.5">
          <h1 className="font-display text-3xl font-semibold tracking-tight text-white">
            {isFr ? 'Atelier de Création Musicale' : 'AI Music Creation Studio'}
          </h1>
          <p className="text-sm text-zinc-400">
            {isFr
              ? 'Créez le blueprint multipiste et les paroles, puis lancez un rendu réel si un worker est disponible; sinon, l’écoute est un aperçu synthétisé. Le TTS reste un guide parlé, pas un chant.'
              : 'Create a multi-track blueprint and lyrics, then render real audio when a worker is available; otherwise playback is a synthesized preview. TTS is a spoken guide, not singing.'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#141418] border border-white/[0.08] rounded-lg">
          <button
            type="button"
            onClick={() => setMode('simple')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'simple' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {isFr ? 'Mode Rapide' : 'Quick Mode'}
          </button>
          <button
            type="button"
            onClick={() => setMode('custom')}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'custom' ? 'bg-white text-black' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {isFr ? 'Mode Avancé' : 'Custom Mode'}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left Composer Form */}
        <div className="lg:col-span-7 space-y-6 bg-[#131317] border border-white/[0.08] rounded-2xl p-6">
          {/* Production Duration Format & Master Preset Banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-[#0b0b0d] border border-white/[0.08] rounded-xl">
            <div className="flex items-center gap-1 p-0.5 bg-[#15151a] rounded-lg">
              <button
                type="button"
                onClick={() => setProductionMode('standard')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  productionMode === 'standard' ? 'bg-zinc-200 text-black' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {isFr ? 'Aperçu (~30s)' : 'Preview (~30s)'}
              </button>
              <button
                type="button"
                onClick={() => setProductionMode('full_song')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  productionMode === 'full_song' ? 'bg-orange-500 text-black font-semibold' : 'text-zinc-400 hover:text-white'
                }`}
              >
                {isFr ? 'Chanson Complète (2m45–3m30)' : 'Full Song (2m45–3m30)'}
              </button>
            </div>

            <button
              type="button"
              onClick={loadMakossaPreset}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1c1c25] border border-orange-500/35 text-xs font-medium text-orange-200 hover:bg-[#262632] cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-orange-400" />
              {isFr ? 'Preset Makossa Afro-Gospel (105 BPM · Sol)' : 'Makossa Afro-Gospel Preset'}
            </button>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="song-prompt" className="text-sm font-medium text-zinc-200">
                {isFr ? 'Description musicale' : 'Song Description'}
              </label>
              <button
                type="button"
                onClick={pickRandomPrompt}
                className="inline-flex items-center gap-1.5 text-xs text-zinc-400 hover:text-white transition-colors cursor-pointer"
              >
                <Dices className="w-3.5 h-3.5" />
                {isFr ? 'Inspiration' : 'Inspire me'}
              </button>
            </div>
            <textarea
              id="song-prompt"
              rows={3}
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder={
                isFr
                  ? 'Ex : Makossa camerounais moderne & Afro-Gospel avec piano acoustique, guitare électrique, basse groove, orgue Hammond et chœurs gospel à 105 BPM...'
                  : 'E.g. Modern Cameroonian Makossa & Afro-Gospel with acoustic piano, electric guitar, bass groove, Hammond organ and choir...'
              }
              className="w-full bg-[#0b0b0d] border border-white/[0.1] rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500/70 resize-none"
            />
          </div>

          {/* Genre & Mood selectors */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="genre-select" className="text-xs font-medium text-zinc-400">
                {isFr ? 'Genre musical' : 'Musical Genre'}
              </label>
              <select
                id="genre-select"
                value={genre}
                onChange={(e) => setGenre(e.target.value)}
                className="w-full bg-[#0b0b0d] border border-white/[0.1] rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-orange-500/70"
              >
                {GENRES.map((g) => (
                  <option key={g} value={g}>
                    {g}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="mood-select" className="text-xs font-medium text-zinc-400">
                {isFr ? 'Atmosphère' : 'Mood'}
              </label>
              <select
                id="mood-select"
                value={mood}
                onChange={(e) => setMood(e.target.value)}
                className="w-full bg-[#0b0b0d] border border-white/[0.1] rounded-lg px-3 py-2.5 text-sm text-white focus:outline-none focus:border-orange-500/70"
              >
                {MOODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {mode === 'custom' && (
            <div className="space-y-5 pt-2 border-t border-white/[0.08]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-zinc-300">{isFr ? 'Tempo' : 'Tempo'}</span>
                  <div className="flex items-center gap-2 flex-1 max-w-[190px]">
                    <input
                      type="range"
                      min={65}
                      max={175}
                      value={bpm}
                      onChange={(e) => setBpm(Number(e.target.value))}
                      className="studio-slider flex-1"
                    />
                    <span className="font-mono text-xs text-zinc-200 tabular-nums w-14 text-right">{bpm} BPM</span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs text-zinc-300">{isFr ? 'Tonalité' : 'Key'}</span>
                  <select
                    value={musicalKey}
                    onChange={(e) => setMusicalKey(e.target.value)}
                    className="bg-[#0b0b0d] border border-white/[0.1] rounded-lg px-3 py-1.5 text-xs text-white"
                  >
                    {['G major', 'C major', 'F major', 'D major', 'Am', 'Em', 'Dm', 'Cm'].map((k) => (
                      <option key={k} value={k}>
                        {k}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2">
                <label htmlFor="custom-lyrics" className="text-xs font-medium text-zinc-400">
                  {isFr ? 'Paroles personnalisées (optionnel)' : 'Custom Lyrics (optional)'}
                </label>
                <textarea
                  id="custom-lyrics"
                  rows={4}
                  value={customLyrics}
                  onChange={(e) => setCustomLyrics(e.target.value)}
                  disabled={instrumentalOnly}
                  placeholder={
                    isFr
                      ? '[Couplet 1]\nÉcrivez vos propres vers ici ou laissez l’IA composer...'
                      : '[Verse 1]\nWrite your own verses or let the AI compose them...'
                  }
                  className="w-full bg-[#0b0b0d] border border-white/[0.1] rounded-xl px-4 py-3 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-orange-500/70 disabled:opacity-40"
                />
              </div>
            </div>
          )}

          {/* Options row: Instrumental + AI Vocal Take */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-white/[0.08]">
            <label className="flex items-center justify-between gap-3 p-3 bg-[#0b0b0d] border border-white/[0.08] rounded-xl cursor-pointer">
              <span className="text-xs font-medium text-zinc-200">
                {isFr ? 'Instrumental uniquement' : 'Instrumental only'}
              </span>
              <input
                type="checkbox"
                checked={instrumentalOnly}
                onChange={(e) => setInstrumentalOnly(e.target.checked)}
                className="accent-orange-500 w-4 h-4"
              />
            </label>

            <label className="flex items-center justify-between gap-3 p-3 bg-[#0b0b0d] border border-white/[0.08] rounded-xl cursor-pointer">
              <div className="space-y-0.5">
                <span className="text-xs font-medium text-zinc-200 block">
                  {isFr ? 'Voix parlée (guide TTS)' : 'Spoken voice guide (TTS)'}
                </span>
                <span className="text-[10px] text-zinc-500 block">
                  {isFr ? 'Guide parlé synchronisé par section · ne chante pas' : 'Section-synced spoken guide · not sung'}
                </span>
              </div>
              <input
                type="checkbox"
                checked={includeAiVocals}
                disabled={instrumentalOnly}
                onChange={(e) => setIncludeAiVocals(e.target.checked)}
                className="accent-orange-500 w-4 h-4 shrink-0"
              />
            </label>
          </div>

          <label className="flex items-center justify-between gap-3 p-3 bg-[#0b0b0d] border border-white/[0.08] rounded-xl">
            <span className="space-y-0.5">
              <span className="text-xs font-medium text-zinc-200 block">{isFr ? 'Rendu réel' : 'Real render'}</span>
              <span className="text-[10px] text-zinc-500 block">
                {realEngineAvailable
                  ? isFr ? 'Worker configuré · connexion et modèle vérifiés pendant le rendu' : 'Worker configured · connection and model checked at render time'
                  : isFr ? 'Moteur réel indisponible · aperçu synthétisé clairement étiqueté' : 'Real engine unavailable · synthesized preview is clearly labelled'}
              </span>
            </span>
            <input
              type="checkbox"
              checked={useRealRender}
              disabled={!realEngineAvailable || generating}
              onChange={(e) => setUseRealRender(e.target.checked)}
              className="accent-orange-500 w-4 h-4 shrink-0"
              aria-label={isFr ? 'Activer le rendu réel' : 'Enable real render'}
            />
          </label>

          {includeAiVocals && !instrumentalOnly && (
            <div className="p-4 bg-[#0b0b0d] border border-white/[0.08] rounded-xl space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-300 flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-orange-400" />
                  {isFr ? 'Direction Vocale Studio' : 'Studio Vocal Direction'}
                </span>
                <div className="flex items-center gap-1 p-0.5 bg-[#15151a] rounded-md">
                  <button
                    type="button"
                    onClick={() => setVocalMode('single')}
                    className={`px-2.5 py-1 text-xs rounded cursor-pointer ${
                      vocalMode === 'single' ? 'bg-zinc-200 text-black font-medium' : 'text-zinc-400'
                    }`}
                  >
                    Solo
                  </button>
                  <button
                    type="button"
                    onClick={() => setVocalMode('duet')}
                    className={`px-2.5 py-1 text-xs rounded cursor-pointer ${
                      vocalMode === 'duet' ? 'bg-zinc-200 text-black font-medium' : 'text-zinc-400'
                    }`}
                  >
                    Duo
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <select
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value)}
                  className="bg-[#15151a] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
                >
                  {VOICE_OPTIONS.map((v) => (
                    <option key={v} value={v}>
                      {isFr ? `Voix principale : ${v}` : `Lead voice: ${v}`}
                    </option>
                  ))}
                </select>
                {vocalMode === 'duet' && (
                  <select
                    value={secondVoiceName}
                    onChange={(e) => setSecondVoiceName(e.target.value)}
                    className="bg-[#15151a] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
                  >
                    {VOICE_OPTIONS.map((v) => (
                      <option key={v} value={v}>
                        {isFr ? `Voix harmonie : ${v}` : `Harmony voice: ${v}`}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              <input
                type="text"
                value={vocalStyle}
                onChange={(e) => setVocalStyle(e.target.value)}
                placeholder={isFr ? 'Style d’interprétation vocale...' : 'Vocal delivery style...'}
                className="w-full bg-[#15151a] border border-white/[0.08] rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>
          )}

          {/* Audio inspiration capture (Mic + Upload transcription) */}
          <div className="pt-2 border-t border-white/[0.08] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">
                {isFr
                  ? 'Inspirer depuis une idée vocale ou un fichier audio'
                  : 'Transcribe lyrics or mood from mic or audio file'}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={toggleMicCapture}
                  disabled={transcribing}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                    isRecording
                      ? 'bg-red-500/20 border-red-500/50 text-red-300'
                      : 'bg-[#0b0b0d] border-white/[0.1] text-zinc-300 hover:text-white'
                  }`}
                >
                  {isRecording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
                  {isRecording ? (isFr ? 'Arrêter' : 'Stop') : isFr ? 'Enregistrer micro' : 'Record mic'}
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={transcribing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0b0b0d] border border-white/[0.1] text-zinc-300 hover:text-white transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {isFr ? 'Importer audio' : 'Upload audio'}
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={handleAudioUpload}
                  className="hidden"
                />
              </div>
            </div>

            {transcribing && (
              <p className="text-xs text-orange-400 flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                {isFr ? 'Analyse et transcription audio en cours...' : 'Analyzing and transcribing audio...'}
              </p>
            )}
            {transcriptionNote && (
              <div className="p-3 bg-[#0b0b0d] border border-white/[0.08] rounded-lg text-xs text-zinc-300 leading-relaxed">
                {transcriptionNote}
              </div>
            )}
          </div>

          {errorMessage && (
            <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-lg text-xs text-red-300 flex items-center justify-between gap-3">
              <span>{errorMessage}</span>
              <button
                type="button"
                onClick={handleCompose}
                disabled={generating}
                className="px-2.5 py-1 rounded bg-red-500/20 hover:bg-red-500/30 text-red-200 font-medium whitespace-nowrap shrink-0 cursor-pointer"
              >
                {isFr ? 'Réessayer' : 'Retry'}
              </button>
            </div>
          )}

          {statusMessage && (
            <div className="p-3 bg-orange-500/10 border border-orange-500/30 rounded-lg text-xs text-orange-200 flex items-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span className="flex-1">{statusMessage}</span>
              {activeRenderJobId && (
                <button
                  type="button"
                  onClick={async () => {
                    const currentUser = auth.currentUser;
                    if (!currentUser) return;
                    const token = await currentUser.getIdToken();
                    await fetch(`/api/jobs/${encodeURIComponent(activeRenderJobId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
                    setActiveRenderJobId(null);
                    setStatusMessage(isFr ? 'Rendu annulé — l’aperçu synthétisé reste disponible.' : 'Render cancelled — synthesized preview remains available.');
                  }}
                  className="text-red-200 hover:text-white underline underline-offset-2"
                >
                  {isFr ? 'Annuler' : 'Cancel'}
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleCompose}
            disabled={generating}
            className="w-full py-3.5 px-6 rounded-xl bg-white text-black font-semibold text-sm hover:bg-zinc-200 disabled:opacity-50 transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Music2 className="w-4 h-4" />}
            {generating
              ? isFr
                ? 'Création en cours...'
                : 'Composing...'
              : isFr
                ? 'Créer le morceau'
                : 'Generate Track'}
          </button>
        </div>

        {/* Right Result / Preview Panel */}
        <div className="lg:col-span-5 bg-[#131317] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          {lastCreated ? (
            <>
              <div className="flex items-start gap-4">
                <img
                  src={lastCreated.coverUrl}
                  alt={lastCreated.title}
                  referrerPolicy="no-referrer"
                  className="w-20 h-20 rounded-xl object-cover shrink-0 border border-white/10"
                />
                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="font-display text-lg font-semibold text-white truncate">
                    {lastCreated.title}
                  </h2>
                  <p className="text-xs text-zinc-400">
                    {lastCreated.genre} · {lastCreated.bpm} BPM · {lastCreated.musicalKey} ·{' '}
                    {Math.floor(lastCreated.durationSec / 60)}:
                    {(lastCreated.durationSec % 60).toString().padStart(2, '0')}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {lastCreated.arrangement.sections.length}{' '}
                    {isFr ? 'sections orchestrées' : 'arranged sections'}
                    {lastCreated.sectionVocalClips?.length
                      ? isFr
                        ? ` · ${lastCreated.sectionVocalClips.length} prises vocales`
                        : ` · ${lastCreated.sectionVocalClips.length} vocal clips`
                      : lastCreated.vocalAudioDataUrl
                        ? isFr
                          ? ' · Guide parlé TTS inclus'
                          : ' · Spoken TTS guide included'
                        : ''}
                  </p>
                </div>
              </div>
              <p className={`text-xs ${lastCreated.fullSongAudioUrl ? 'text-emerald-300' : 'text-amber-300'}`}>
                {lastCreated.productionEngine || lastRenderNotice || (isFr ? 'Aperçu synthétisé — moteur réel indisponible' : 'Synthesized preview — real engine unavailable')}
              </p>
              {lastCreated.fullSongAudioUrl && (
                <audio className="w-full h-10" controls preload="metadata" src={lastCreated.fullSongAudioUrl}>
                  {isFr ? 'Lecture du rendu audio réel' : 'Real audio render playback'}
                </audio>
              )}

              {/* Section Structure Timeline */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                {lastCreated.arrangement.sections.map((sec, i) => (
                  <div
                    key={`${sec.name}_${i}`}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0b0b0d] border border-white/[0.07] text-[11px]"
                  >
                    <p className="text-zinc-200 font-medium truncate">{sec.name}</p>
                    <p className="text-zinc-500 font-mono">{sec.bars}m</p>
                  </div>
                ))}
              </div>

              {lastCreated.arrangement.arrangementNotes && (
                <p className="text-xs text-zinc-400 leading-relaxed border-t border-white/[0.08] pt-4">
                  {lastCreated.arrangement.arrangementNotes}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => onPlayTrack(lastCreated)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-zinc-200 transition-colors cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  {isFr ? 'Écouter' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => onOpenInStudio(lastCreated)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d1d24] text-white text-xs font-medium border border-white/10 hover:bg-[#25252e] transition-colors cursor-pointer"
                >
                  <Sliders className="w-3.5 h-3.5" />
                  {isFr ? 'Éditer dans le Studio' : 'Open in Studio'}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={async () => {
                    setExporting(true);
                    try {
                      await onExportWav(lastCreated);
                    } finally {
                      setExporting(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#1d1d24] text-white text-xs font-medium border border-white/10 hover:bg-[#25252e] transition-colors cursor-pointer disabled:opacity-50"
                >
                  {exporting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  {isFr ? 'Exporter WAV' : 'Export WAV'}
                </button>
              </div>

              {lastCreated.lyrics && (
                <div className="border-t border-white/[0.08] pt-4 space-y-2">
                  <h3 className="text-xs font-medium text-zinc-400">
                    {isFr ? 'Paroles générées' : 'Generated Lyrics'}
                  </h3>
                  <pre className="whitespace-pre-wrap font-sans text-xs text-zinc-300 leading-relaxed max-h-64 overflow-y-auto">
                    {lastCreated.lyrics}
                  </pre>
                </div>
              )}
            </>
          ) : (
            <div className="py-12 text-center space-y-3">
              <div className="w-12 h-12 rounded-xl bg-white/[0.05] border border-white/[0.08] flex items-center justify-center mx-auto text-zinc-400">
                <FileAudio className="w-5 h-5" />
              </div>
              <h3 className="font-display text-base font-medium text-white">
                {isFr ? 'Prêt pour votre prochain titre' : 'Ready for your next track'}
              </h3>
              <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
                {isFr
                  ? 'Décrivez une ambiance, choisissez un genre ou fredonnez au micro. Le morceau généré se charge instantanément avec ses pistes MIDI et audio.'
                  : 'Describe a vibe, select a genre, or hum into your mic. Your generated track loads immediately with editable MIDI and audio.'}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
