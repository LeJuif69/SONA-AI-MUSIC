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

function getEnvUrl(varName: string): string | null {
  const raw = process.env[varName]?.trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    // Block cloud metadata endpoint SSRF
    if (parsed.hostname === '169.254.169.254' || parsed.hostname === 'metadata.google.internal') {
      return null;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

export function resolveEngineEndpoint(capability: EngineCapabilityId): string | null {
  if (capability === 'music_generation') {
    return getEnvUrl('MUSIC_ENGINE_URL') || getEnvUrl('EXTERNAL_AUDIO_ENGINE_URL');
  }
  if (capability === 'vocal_generation') {
    return getEnvUrl('VOCAL_ENGINE_URL') || getEnvUrl('MUSIC_ENGINE_URL') || getEnvUrl('EXTERNAL_AUDIO_ENGINE_URL');
  }
  if (capability === 'voice_conversion') {
    return getEnvUrl('VOICE_CONVERSION_URL') || getEnvUrl('EXTERNAL_AUDIO_ENGINE_URL');
  }
  return getEnvUrl('MASTERING_ENGINE_URL') || getEnvUrl('EXTERNAL_AUDIO_ENGINE_URL');
}

export function getEngineRegistryStatus(): EngineModuleStatus[] {
  const musicUrl = resolveEngineEndpoint('music_generation');
  const vocalUrl = resolveEngineEndpoint('vocal_generation');
  const vcUrl = resolveEngineEndpoint('voice_conversion');
  const masterUrl = resolveEngineEndpoint('audio_production');

  return [
    {
      id: 'music_generation',
      label: 'Génération Musicale Complète',
      mode: musicUrl ? 'external_worker' : 'builtin',
      activeProvider: musicUrl
        ? 'External Full-Song Diffusion/LM Worker'
        : 'Gemini Long-Form Arranger + Multi-Instrument Acoustic Synth',
      supportedExternalModels: ['ACE-Step 1.5', 'YuE (HKUST)', 'DiffRhythm', 'HeartMuLa'],
      envVar: 'MUSIC_ENGINE_URL',
      externalConfigured: Boolean(musicUrl),
      capabilities: [
        'Structure longue durée 2m45 – 3m30 (8 sections)',
        'Orchestration Piano, Guitare, Basse, Orgue Hammond, Cordes, Percussions africaines',
        'Fallback automatique multi-modèles Gemini + moteur acoustique local',
      ],
      limitationNote: musicUrl
        ? undefined
        : 'Sans worker GPU externe (ACE-Step / YuE), la musique est synthétisée par modélisation acoustique Web Audio multi-couches (sans rendu audio neuronal brut).',
    },
    {
      id: 'vocal_generation',
      label: 'Génération Vocale & Chœurs',
      mode: vocalUrl ? 'external_worker' : 'builtin',
      activeProvider: vocalUrl
        ? 'External Singing Voice Synthesis Worker'
        : 'Gemini 3.8 Studio Vocal (TTS) + Harmoniseur Formantique Chœurs',
      supportedExternalModels: ['ACE-Step Vocal', 'YuE Vocal', 'DiffSinger', 'Fish-Speech / XTTS'],
      envVar: 'VOCAL_ENGINE_URL',
      externalConfigured: Boolean(vocalUrl),
      capabilities: [
        'Voix Lead & Duo synchronisées par section',
        'Couche Chœurs Gospel (formants A/O/E + harmonie tierce/quinte)',
        'Enregistrement microphone direct & import WAV/MP3',
      ],
      limitationNote: vocalUrl
        ? undefined
        : 'Gemini 3.8 TTS génère une interprétation vocale parlée/rythmique, pas du chant mélodique humain réaliste. Connectez un worker ACE-Step/YuE/DiffSinger pour du chant neuronal complet.',
    },
    {
      id: 'voice_conversion',
      label: 'Identité Vocale & Conversion (Voice Cloning)',
      mode: vcUrl ? 'external_worker' : 'builtin',
      activeProvider: vcUrl
        ? 'External Zero-Shot Voice Conversion Worker'
        : 'Coffre Identité Vocale (IndexedDB) + Processeur Formant/Pitch Local',
      supportedExternalModels: ['Seed-VC', 'RVC v2', 'So-VITS-SVC', 'OpenVoice v2'],
      envVar: 'VOICE_CONVERSION_URL',
      externalConfigured: Boolean(vcUrl),
      capabilities: [
        'Capture micro ou import d’échantillon vocal de référence',
        'Analyse spectrale F0 (Tessiture Baryton/Ténor/Alto/Soprano) & brillance',
        'Transfert DSP hauteur/chœurs local ou conversion neurale via worker Seed-VC/RVC',
      ],
      limitationNote: vcUrl
        ? undefined
        : 'Le transfert neuronal exact de timbre vocal nécessite un worker Seed-VC ou RVC v2 (VOICE_CONVERSION_URL). Le mode local ajuste hauteur, chaleur et doublage chœur.',
    },
    {
      id: 'audio_production',
      label: 'Production, Mixage & Mastering',
      mode: masterUrl ? 'external_worker' : 'builtin',
      activeProvider: masterUrl
        ? 'External Demucs / Mastering Worker'
        : 'SONA Mastering Console (EQ 3 bandes + M/S Width + Compression + Limiter -1 dBFS)',
      supportedExternalModels: ['Demucs v4 (Stems)', 'Matchering 2.0', 'Pedalboard Studio'],
      envVar: 'MASTERING_ENGINE_URL',
      externalConfigured: Boolean(masterUrl),
      capabilities: [
        'Mixage multipiste temps réel avec EQ, Panoramique, Reverb',
        'Console Master (Largeur Stéréo M/S, Saturation analogique, Compresseur Bus, Limiteur Brickwall)',
        'Export WAV 44.1 kHz 16-bit stéréo pleine durée sans clipping',
      ],
    },
  ];
}

export async function forwardToExternalWorker(
  capability: EngineCapabilityId,
  routePath: string,
  payload: Record<string, unknown>,
  timeoutMs = 120_000
): Promise<{ ok: boolean; status: number; data?: unknown; error?: string }> {
  const endpoint = resolveEngineEndpoint(capability);
  if (!endpoint) {
    return {
      ok: false,
      status: 501,
      error: `External worker for ${capability} is not configured.`,
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const cleanRoute = routePath.startsWith('/') ? routePath : `/${routePath}`;
    const res = await fetch(`${endpoint}${cleanRoute}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const text = await res.text();
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        data,
        error: `Worker HTTP ${res.status}`,
      };
    }
    return { ok: true, status: res.status, data };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'External worker unreachable',
    };
  } finally {
    clearTimeout(timer);
  }
}
