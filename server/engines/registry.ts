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
        ? 'Configured external music worker (model not health-verified)'
        : 'Web Audio arrangement synth (preview only)',
      supportedExternalModels: [],
      envVar: 'MUSIC_ENGINE_URL',
      externalConfigured: Boolean(musicUrl),
      capabilities: musicUrl
        ? ['Le worker configuré peut être appelé via /generate; son identifiant de modèle est consigné avec le job.', 'Durée plafonnée à 210 s; réponse audio vérifiée et conservée sur disque.']
        : ['Blueprint et pré-écoute synthétisée Web Audio uniquement.', 'Aucun audio neuronal ni chant n’est généré sans worker configuré.'],
      limitationNote: musicUrl
        ? 'URL configurée ne signifie pas moteur vérifié; le worker doit renvoyer audioDataUrl/audioBase64 et son champ model pour identifier réellement le rendu.'
        : 'Moteur réel indisponible. Le fallback est un aperçu synthétisé Web Audio, jamais présenté comme chant neuronal.',
    },
    {
      id: 'vocal_generation',
      label: 'Voix chantées / guide parlé',
      mode: vocalUrl ? 'external_worker' : 'builtin',
      activeProvider: vocalUrl
        ? 'Configured vocal worker (singing capability not verified)'
        : 'Spoken-guide TTS only; not singing',
      supportedExternalModels: [],
      envVar: 'VOCAL_ENGINE_URL',
      externalConfigured: Boolean(vocalUrl),
      capabilities: vocalUrl
        ? ['Worker endpoint configured; singing capability must be verified from its output/manifest.']
        : ['Legacy TTS route is only a spoken guide; it does not sing.', 'No neural singing engine is currently configured.'],
      limitationNote: vocalUrl
        ? 'A configured VOCAL_ENGINE_URL is not proof of singing; worker must report its actual model and provide sung audio.'
        : 'Spoken-guide TTS is not a substitute for singing. Configure a singing-capable worker to render real vocals.',
    },
    {
      id: 'voice_conversion',
      label: 'Profil vocal & transfert de timbre (consentement requis)',
      mode: vcUrl ? 'external_worker' : 'builtin',
      activeProvider: vcUrl
        ? 'Configured voice-conversion worker (model not health-verified)'
        : 'Local voice-profile vault; no neural timbre transfer',
      supportedExternalModels: [],
      envVar: 'VOICE_CONVERSION_URL',
      externalConfigured: Boolean(vcUrl),
      capabilities: [
        'Capture micro ou import d’échantillon vocal de référence',
        'Analyse spectrale F0 (Tessiture Baryton/Ténor/Alto/Soprano) & brillance',
        'Local pitch/choir DSP shaping; an external worker may convert timbre only after consent and its capability is confirmed.',
      ],
      limitationNote: vcUrl
        ? 'Worker endpoint configured; exact model and consent handling still need independent verification.'
        : 'No neural timbre transfer is active. The local profile vault only stores the user-provided sample and local DSP profile; it does not clone a voice.',
    },
    {
      id: 'audio_production',
      label: 'Production, Mixage & Mastering',
      mode: masterUrl ? 'external_worker' : 'builtin',
      activeProvider: masterUrl
        ? 'Configured audio-production worker (capabilities not health-verified)'
        : 'Browser mastering chain (OfflineAudioContext export)',
      supportedExternalModels: [],
      envVar: 'MASTERING_ENGINE_URL',
      externalConfigured: Boolean(masterUrl),
      capabilities: [
        'Web Audio mix bus: per-channel gain, pan, 3-band EQ, mute/solo and reverb send for decoded audio buffers.',
        'OfflineAudioContext WAV export routes real audio buffers through the existing EQ, M/S, compressor and limiter chain.',
        'External separation/mastering only runs when a configured worker actually responds with supported audio payloads.',
      ],
      limitationNote: masterUrl ? 'Configured worker capabilities and model are not independently verified.' : 'No Demucs worker configured; the full mix is retained as one audio channel unless the music worker returns native stems.'
    },
  ];
}

export async function forwardToExternalWorker(
  capability: EngineCapabilityId,
  routePath: string,
  payload: Record<string, unknown>,
  timeoutMs = 120_000,
  externalSignal?: AbortSignal,
  maxResponseBytes = 20 * 1024 * 1024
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
      signal: externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal,
    });
    const declaredLength = Number(res.headers.get('content-length') || 0);
    if (declaredLength > maxResponseBytes) {
      controller.abort();
      return { ok: false, status: 413, error: `Worker response exceeds ${maxResponseBytes} bytes.` };
    }
    let text: string;
    if (res.body) {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxResponseBytes) {
          controller.abort();
          return { ok: false, status: 413, error: `Worker response exceeds ${maxResponseBytes} bytes.` };
        }
        chunks.push(value);
      }
      text = Buffer.concat(chunks.map((chunk) => Buffer.from(chunk))).toString('utf8');
    } else {
      text = '';
    }
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text.slice(0, 1000) };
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
