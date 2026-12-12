import { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioLines,
  CheckCircle2,
  Cpu,
  Info,
  Loader2,
  Mic,
  Sliders,
  Square,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import { audioEngine, DEFAULT_MASTERING_SETTINGS } from '../audio/audioEngine';
import {
  analyzeAndCreateVoiceProfile,
  deleteVoiceProfile,
  listVoiceProfiles,
  saveVoiceProfile,
} from '../lib/voiceVault';
import type {
  AppLanguage,
  EngineModuleStatus,
  MasteringSettings,
  VoiceIdentityProfile,
} from '../types/music';

interface EnginesViewProps {
  language: AppLanguage;
  selectedVoiceId: string | null;
  onSelectVoiceProfile: (profile: VoiceIdentityProfile | null) => void;
}

const MASTERING_PRESETS: { id: string; labelFr: string; labelEn: string; settings: MasteringSettings }[] = [
  {
    id: 'afro_gospel',
    labelFr: 'Afro-Gospel Chaleureux',
    labelEn: 'Warm Afro-Gospel',
    settings: {
      eqLowDb: 2.2,
      eqPresenceDb: 1.8,
      eqAirDb: 1.6,
      stereoWidth: 1.22,
      warmth: 0.28,
      compThresholdDb: -13,
      limiterCeilingDb: -1.0,
      targetGain: 0.98,
    },
  },
  {
    id: 'streaming',
    labelFr: 'Streaming Équilibré',
    labelEn: 'Balanced Streaming',
    settings: {
      eqLowDb: 1.0,
      eqPresenceDb: 1.0,
      eqAirDb: 1.2,
      stereoWidth: 1.1,
      warmth: 0.16,
      compThresholdDb: -14,
      limiterCeilingDb: -1.2,
      targetGain: 0.94,
    },
  },
  {
    id: 'club',
    labelFr: 'Punch Studio & Basse',
    labelEn: 'Studio Punch & Bass',
    settings: {
      eqLowDb: 3.2,
      eqPresenceDb: 1.5,
      eqAirDb: 2.0,
      stereoWidth: 1.3,
      warmth: 0.34,
      compThresholdDb: -11,
      limiterCeilingDb: -0.8,
      targetGain: 1.02,
    },
  },
];

interface GeminiMusicProbe {
  attempted: boolean;
  ok: boolean;
  candidateLyriaModels: { name: string; displayName?: string; supportedActions: string[] }[];
  audioActionModels: { name: string; displayName?: string; supportedActions: string[] }[];
  rawModels: { name: string; displayName?: string; supportedActions: string[]; description?: string }[];
  error?: string;
}

export function EnginesView({ language, selectedVoiceId, onSelectVoiceProfile }: EnginesViewProps) {
  const isFr = language === 'fr';
  const [modules, setModules] = useState<EngineModuleStatus[]>([]);
  const [loadingModules, setLoadingModules] = useState(true);
  const [modelProbe, setModelProbe] = useState<GeminiMusicProbe | null>(null);

  const [voices, setVoices] = useState<VoiceIdentityProfile[]>([]);
  const [voiceName, setVoiceName] = useState(isFr ? 'Ma Voix Lead' : 'My Lead Voice');
  const [recording, setRecording] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState('');
  const [mastering, setMastering] = useState<MasteringSettings>(() => audioEngine.getMastering());

  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    fetch('/api/engines/status')
      .then((r) => r.json())
      .then((data) => {
        if (Array.isArray(data.modules)) setModules(data.modules);
        if (data.modelProbe && typeof data.modelProbe === 'object') setModelProbe(data.modelProbe as GeminiMusicProbe);
      })
      .catch(() => {})
      .finally(() => setLoadingModules(false));

    void listVoiceProfiles().then((list) => setVoices(list));
  }, []);

  const updateMastering = (patch: Partial<MasteringSettings>) => {
    const next = { ...mastering, ...patch };
    setMastering(next);
    audioEngine.setMastering(next);
  };

  const handleSaveVoiceBlob = async (blob: Blob) => {
    setAnalyzing(true);
    setVoiceStatus('');
    try {
      const profile = await analyzeAndCreateVoiceProfile(voiceName, blob);
      await saveVoiceProfile(profile);
      const updated = await listVoiceProfiles();
      setVoices(updated);
      onSelectVoiceProfile(profile);
      setVoiceStatus(
        isFr
          ? `Profil "${profile.name}" analysé (${profile.vocalRange}, ~${profile.estimatedPitchHz} Hz) et enregistré.`
          : `Profile "${profile.name}" analyzed (${profile.vocalRange}, ~${profile.estimatedPitchHz} Hz) and saved.`
      );
    } catch (err) {
      setVoiceStatus(err instanceof Error ? err.message : 'Erreur analyse vocale.');
    } finally {
      setAnalyzing(false);
    }
  };

  const toggleRecordVoice = async () => {
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        void handleSaveVoiceBlob(blob);
      };
      rec.start();
      recorderRef.current = rec;
      setRecording(true);
    } catch {
      setVoiceStatus(isFr ? 'Microphone indisponible.' : 'Microphone unavailable.');
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    void handleSaveVoiceBlob(file);
    e.target.value = '';
  };

  const handleRemoveVoice = async (id: string) => {
    await deleteVoiceProfile(id);
    const updated = await listVoiceProfiles();
    setVoices(updated);
    if (selectedVoiceId === id) {
      onSelectVoiceProfile(null);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-6 py-8 space-y-10">
      <div className="border-b border-white/[0.08] pb-6 space-y-2">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-white">
          {isFr ? 'Moteurs & Profils Vocaux Locaux' : 'Engines & Local Voice Profiles'}
        </h1>
        <p className="text-sm text-zinc-400 max-w-3xl">
          {isFr
            ? 'JAMEUR combine blueprint musical, guides parlés, profils vocaux locaux et mastering. Le chant neuronal et le transfert de timbre ne sont actifs qu’avec un worker réellement configuré et vérifié.'
            : 'JAMEUR combines music blueprints, spoken guides, local voice profiles, and mastering. Neural singing and timbre transfer are only active when a worker is actually configured and verified.'}
        </p>
      </div>

      {/* 4 Modular Engine Cards */}
      <section className="space-y-4">
        <h2 className="font-display text-lg font-semibold text-white flex items-center gap-2">
          <Cpu className="w-4 h-4 text-orange-400" />
          {isFr ? 'État des 4 Moteurs de Production' : '4 Production Engine Modules'}
        </h2>

        {loadingModules ? (
          <div className="py-8 flex items-center gap-2 text-xs text-zinc-400">
            <Loader2 className="w-4 h-4 animate-spin" />
            {isFr ? 'Chargement de la topologie...' : 'Loading engine topology...'}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {modules.map((mod) => (
              <div
                key={mod.id}
                className="bg-[#131317] border border-white/[0.08] rounded-2xl p-5 space-y-3.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-semibold text-white">{mod.label}</h3>
                    <p className="text-xs text-orange-300 mt-0.5">{mod.activeProvider}</p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium shrink-0 ${
                      mod.externalConfigured
                        ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                        : 'bg-white/[0.06] text-zinc-300 border border-white/[0.08]'
                    }`}
                  >
                    {mod.externalConfigured
                      ? isFr
                        ? 'URL worker configurée · non vérifiée'
                        : 'Worker URL configured · unverified'
                      : isFr
                        ? 'Aperçu/local seulement'
                        : 'Preview/local only'}
                  </span>
                </div>

                <ul className="space-y-1.5 text-xs text-zinc-300">
                  {mod.capabilities.map((cap) => (
                    <li key={cap} className="flex items-start gap-2">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{cap}</span>
                    </li>
                  ))}
                </ul>

                {mod.limitationNote && (
                  <div className="p-3 rounded-xl bg-[#0b0b0d] border border-white/[0.07] text-[11px] text-zinc-400 flex items-start gap-2 leading-relaxed">
                    <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                    <span>{mod.limitationNote}</span>
                  </div>
                )}

                <div className="pt-2 border-t border-white/[0.06] flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500">
                  <span>
                    {mod.supportedExternalModels.length
                      ? `${isFr ? 'Modèles déclarés :' : 'Declared models:'} ${mod.supportedExternalModels.join(', ')}`
                      : isFr ? 'Aucun modèle confirmé par le worker.' : 'No worker-reported model confirmed.'}
                  </span>
                  <code className="font-mono text-zinc-400">{mod.envVar}</code>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {modelProbe && (
        <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#101014] p-4">
          <h2 className="text-sm font-semibold text-white">{isFr ? 'Sonde réelle des modèles Gemini' : 'Live Gemini model probe'}</h2>
          {!modelProbe.attempted ? (
            <p className="text-xs text-amber-200">
              {isFr ? 'GEMINI_API_KEY absente : le listing n’a pas été exécuté. Aucun modèle musical n’est revendiqué.' : 'GEMINI_API_KEY is absent: model listing was not run. No music model availability is claimed.'}
            </p>
          ) : !modelProbe.ok ? (
            <p className="text-xs text-amber-200">{modelProbe.error || (isFr ? 'Le probe a échoué.' : 'The probe failed.')}</p>
          ) : (
            <div className="space-y-2 text-xs text-zinc-300">
              <p>{isFr ? 'Candidats Lyria retournés par cette clé :' : 'Lyria candidates returned for this key:'} {modelProbe.candidateLyriaModels.length
                ? modelProbe.candidateLyriaModels.map((model) => model.name).join(', ')
                : isFr ? 'aucun' : 'none'}</p>
              <p>{isFr ? 'Actions audio explicitement listées :' : 'Explicitly listed audio actions:'} {modelProbe.audioActionModels.length
                ? modelProbe.audioActionModels.map((model) => `${model.name} (${model.supportedActions.join(', ')})`).join('; ')
                : isFr ? 'aucune' : 'none'}</p>
              <details className="rounded-lg border border-white/10 p-3">
                <summary className="cursor-pointer text-zinc-400">{isFr ? 'Réponse brute du SDK' : 'Raw SDK response'}</summary>
                <pre className="mt-2 max-h-72 overflow-auto whitespace-pre-wrap break-all text-[10px] text-zinc-500">{JSON.stringify(modelProbe.rawModels, null, 2)}</pre>
              </details>
            </div>
          )}
          <p className="text-[11px] leading-relaxed text-zinc-500">
            {isFr
              ? 'Note : les rendus Lyria, s’ils sont activés pour votre projet, peuvent porter un filigrane SynthID. Vérifiez les indications officielles et les obligations de divulgation du modèle avant diffusion.'
              : 'Note: Lyria renders, if enabled for this project, may carry a SynthID watermark. Check the model’s official guidance and disclosure requirements before distribution.'}
          </p>
        </section>
      )}

      {/* Voice Identity Vault + Mastering Console Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Voice Identity Vault */}
        <section className="lg:col-span-6 bg-[#131317] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-semibold text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-orange-400" />
              {isFr ? 'Coffre de Profils Vocaux Locaux' : 'Local Voice Profile Vault'}
            </h2>
            <p className="text-xs text-zinc-400 leading-relaxed">
              {isFr
                ? 'Enregistrez ou importez un extrait de 5 à 20 secondes. Le profil reste dans le coffre local IndexedDB; il ne clone ni ne transfère un timbre sans consentement et worker configuré.'
                : 'Record or upload a 5–20 second sample. The profile stays in local IndexedDB; it does not clone or transfer timbre without consent and a configured worker.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              placeholder={isFr ? 'Nom du profil vocal...' : 'Voice profile name...'}
              className="flex-1 min-w-[160px] bg-[#0b0b0d] border border-white/[0.1] rounded-lg px-3 py-2 text-xs text-white"
            />
            <button
              type="button"
              disabled={analyzing}
              onClick={toggleRecordVoice}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium cursor-pointer ${
                recording
                  ? 'bg-red-500 text-white'
                  : 'bg-white text-black font-semibold hover:bg-zinc-200'
              }`}
            >
              {recording ? <Square className="w-3.5 h-3.5" /> : <Mic className="w-3.5 h-3.5" />}
              {recording ? (isFr ? 'Arrêter' : 'Stop') : isFr ? 'Enregistrer' : 'Record'}
            </button>
            <button
              type="button"
              disabled={analyzing}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#1c1c23] border border-white/10 text-xs text-zinc-200 hover:text-white cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              {isFr ? 'Importer WAV/MP3' : 'Upload Audio'}
            </button>
            <input ref={fileRef} type="file" accept="audio/*" onChange={handleFileUpload} className="hidden" />
          </div>

          {analyzing && (
            <p className="text-xs text-orange-400 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              {isFr ? 'Analyse acoustique F0 et tessiture en cours...' : 'Analyzing F0 pitch & timbre...'}
            </p>
          )}

          {voiceStatus && (
            <p className="text-xs text-zinc-300 bg-[#0b0b0d] border border-white/[0.08] rounded-lg px-3 py-2">
              {voiceStatus}
            </p>
          )}

          <div className="space-y-2.5">
            {voices.length === 0 ? (
              <div className="p-6 rounded-xl bg-[#0b0b0d] border border-white/[0.06] text-center text-xs text-zinc-500">
                {isFr
                  ? 'Aucun profil vocal enregistré. Capturez votre voix pour activer la sélection d’identité.'
                  : 'No voice profiles yet. Record or upload your voice to activate identity selection.'}
              </div>
            ) : (
              voices.map((v) => {
                const isSelected = selectedVoiceId === v.id;
                return (
                  <div
                    key={v.id}
                    className={`p-3.5 rounded-xl border space-y-2.5 ${
                      isSelected ? 'bg-[#1a1a22] border-orange-500/50' : 'bg-[#0b0b0d] border-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-white truncate">{v.name}</p>
                        <p className="text-[11px] text-zinc-400 font-mono tabular-nums">
                          {v.vocalRange} · ~{v.estimatedPitchHz} Hz · {v.durationSec}s
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => onSelectVoiceProfile(isSelected ? null : v)}
                          className={`px-3 py-1 rounded-md text-xs font-medium cursor-pointer ${
                            isSelected ? 'bg-orange-500 text-black' : 'bg-white/[0.08] text-zinc-200 hover:bg-white/[0.15]'
                          }`}
                        >
                          {isSelected ? (isFr ? 'Actif' : 'Active') : isFr ? 'Utiliser' : 'Select'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveVoice(v.id)}
                          aria-label="Supprimer profil"
                          className="p-1.5 rounded-md bg-white/[0.05] text-zinc-400 hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <audio controls src={v.audioDataUrl} className="w-full h-8" />
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Mastering Console */}
        <section className="lg:col-span-6 bg-[#131317] border border-white/[0.08] rounded-2xl p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-white flex items-center gap-2">
                <Sliders className="w-4 h-4 text-orange-400" />
                {isFr ? 'Console de Mastering Master Bus' : 'Master Bus Mastering Console'}
              </h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                {isFr
                  ? 'Appliquée en temps réel à la lecture et à l’export WAV 44.1 kHz stéréo.'
                  : 'Applied in real time and during 44.1 kHz stereo WAV export.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => updateMastering(DEFAULT_MASTERING_SETTINGS)}
              className="text-xs text-zinc-400 hover:text-white cursor-pointer"
            >
              Reset
            </button>
          </div>

          <div className="flex flex-wrap gap-2">
            {MASTERING_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => updateMastering(p.settings)}
                className="px-3 py-1.5 rounded-lg bg-[#0b0b0d] border border-white/[0.1] text-xs text-zinc-200 hover:border-white/30 cursor-pointer"
              >
                {isFr ? p.labelFr : p.labelEn}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
            {[
              { key: 'eqLowDb', label: 'Sub / Warmth EQ (110 Hz)', min: -6, max: 6, step: 0.2, unit: ' dB' },
              { key: 'eqPresenceDb', label: 'Vocal Presence (2.8 kHz)', min: -6, max: 6, step: 0.2, unit: ' dB' },
              { key: 'eqAirDb', label: 'Air & Brilliance (8.5 kHz)', min: -6, max: 6, step: 0.2, unit: ' dB' },
              { key: 'stereoWidth', label: 'Largeur Stéréo M/S', min: 0.5, max: 1.6, step: 0.05, unit: 'x' },
              { key: 'warmth', label: 'Saturation Analogique', min: 0, max: 0.8, step: 0.02, unit: '' },
              { key: 'compThresholdDb', label: 'Bus Compressor Seuil', min: -24, max: -6, step: 0.5, unit: ' dB' },
              { key: 'limiterCeilingDb', label: 'Brickwall Limiter', min: -3, max: -0.3, step: 0.1, unit: ' dBFS' },
              { key: 'targetGain', label: 'Gain Master', min: 0.6, max: 1.25, step: 0.02, unit: 'x' },
            ].map((ctl) => {
              const val = mastering[ctl.key as keyof MasteringSettings];
              return (
                <div key={ctl.key} className="space-y-1.5 bg-[#0b0b0d] border border-white/[0.06] rounded-xl p-3">
                  <div className="flex justify-between text-[11px] text-zinc-400">
                    <span className="flex items-center gap-1.5">
                      <AudioLines className="w-3 h-3 text-zinc-500" />
                      {ctl.label}
                    </span>
                    <span className="font-mono text-zinc-200 tabular-nums">
                      {Number(val).toFixed(ctl.step < 0.2 ? 2 : 1)}
                      {ctl.unit}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={ctl.min}
                    max={ctl.max}
                    step={ctl.step}
                    value={val}
                    onChange={(e) => updateMastering({ [ctl.key]: Number(e.target.value) })}
                    className="studio-slider w-full"
                  />
                </div>
              );
            })}
          </div>

          <div className="p-3 bg-[#0b0b0d] border border-white/[0.06] rounded-xl flex items-center gap-2.5 text-xs text-zinc-400">
            <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              {isFr
                ? 'Chaîne active : EQ 3 bandes → Saturateur harmonique 2x → Matrice Stéréo M/S → Compresseur Bus → Limiteur Brickwall.'
                : 'Active chain: 3-band EQ → 2x Harmonic Saturator → M/S Stereo Matrix → Bus Compressor → Brickwall Limiter.'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
}
