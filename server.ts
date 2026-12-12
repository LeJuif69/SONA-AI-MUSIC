import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { sanitizeComposition } from './server/engines/arranger.ts';
import {
  forwardToExternalWorker,
  getEngineRegistryStatus,
  resolveEngineEndpoint,
} from './server/engines/registry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

// Standard v1 client for text/JSON models (gemini-4-hydrogen, gemini-3.5-flash-lite)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    timeout: 55_000,
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client required for Gemini 3.8 TTS & Gemini 3.5 Transcribe
const betaAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    timeout: 45_000,
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function requireApiKey(): string | null {
  const key = process.env.GEMINI_API_KEY;
  if (!key || key === 'MY_GEMINI_API_KEY') {
    return 'GEMINI_API_KEY is not configured in environment secrets.';
  }
  return null;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function parseGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw);
    const code = Number(parsed?.error?.code) || 500;
    const msg = String(parsed?.error?.message || raw);
    if (code === 503) {
      return {
        status: 503,
        message: 'Le moteur IA connaît un pic de trafic temporaire (503). Veuillez réessayer dans quelques secondes.',
      };
    }
    if (code === 429) {
      return {
        status: 429,
        message: 'Quota API temporairement atteint (429). Patientez un instant ou vérifiez votre clé dans Settings > Secrets.',
      };
    }
    return { status: code >= 400 && code < 600 ? code : 500, message: msg };
  } catch {
    if (raw.includes('503') || raw.includes('UNAVAILABLE')) {
      return {
        status: 503,
        message: 'Le moteur IA connaît un pic de trafic temporaire (503). Veuillez réessayer dans quelques secondes.',
      };
    }
    if (raw.includes('429') || raw.includes('RESOURCE_EXHAUSTED')) {
      return {
        status: 429,
        message: 'Quota API temporairement atteint (429). Veuillez réessayer dans un instant.',
      };
    }
    if (raw.includes('504') || raw.includes('DEADLINE_EXCEEDED') || raw.includes('timeout')) {
      return {
        status: 504,
        message: 'Délai dépassé lors de la génération IA (504). Veuillez réessayer.',
      };
    }
    return { status: 500, message: raw };
  }
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('503') ||
    msg.includes('504') ||
    msg.includes('429') ||
    msg.includes('UNAVAILABLE') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('DEADLINE_EXCEEDED') ||
    msg.includes('timeout')
  );
}

async function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callWithRetryAndFallback<T>(
  primaryLabel: string,
  primaryFn: () => Promise<T>,
  fallbackFn?: () => Promise<T>,
  fallbackLabel = 'gemini-3.5-flash-lite'
): Promise<{ result: T; modelUsed: string }> {
  const attempts: { label: string; fn: () => Promise<T>; delayMs: number }[] = [
    { label: primaryLabel, fn: primaryFn, delayMs: 0 },
    ...(fallbackFn ? [{ label: fallbackLabel, fn: fallbackFn, delayMs: 400 }] : []),
    { label: primaryLabel, fn: primaryFn, delayMs: 1100 },
    ...(fallbackFn ? [{ label: fallbackLabel, fn: fallbackFn, delayMs: 1800 }] : []),
    { label: primaryLabel, fn: primaryFn, delayMs: 2800 },
  ];

  let lastError: unknown;
  for (const step of attempts) {
    if (step.delayMs > 0) {
      await sleep(step.delayMs + Math.floor(Math.random() * 250));
    }
    try {
      const result = await step.fn();
      return { result, modelUsed: step.label };
    } catch (err) {
      lastError = err;
      if (!isTransientError(err)) {
        break;
      }
    }
  }

  throw lastError;
}

const NOTE_ARRAY_SCHEMA = {
  type: Type.ARRAY,
  items: {
    type: Type.OBJECT,
    properties: {
      step: { type: Type.NUMBER },
      midi: { type: Type.NUMBER },
      durationSteps: { type: Type.NUMBER },
      velocity: { type: Type.NUMBER },
    },
    required: ['step', 'midi', 'durationSteps', 'velocity'],
  },
};

const COMPOSITION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    title: { type: Type.STRING },
    genre: { type: Type.STRING },
    mood: { type: Type.STRING },
    bpm: { type: Type.NUMBER },
    musicalKey: { type: Type.STRING },
    lyrics: { type: Type.STRING },
    arrangementNotes: { type: Type.STRING },
    synthPreset: {
      type: Type.OBJECT,
      properties: {
        leadWave: { type: Type.STRING },
        bassWave: { type: Type.STRING },
        padWave: { type: Type.STRING },
        filterCutoff: { type: Type.NUMBER },
        reverbMix: { type: Type.NUMBER },
        swing: { type: Type.NUMBER },
      },
      required: ['leadWave', 'bassWave', 'padWave', 'filterCutoff', 'reverbMix', 'swing'],
    },
    sections: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING },
          bars: { type: Type.NUMBER },
          chords: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                rootMidi: { type: Type.NUMBER },
                intervals: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                durationBeats: { type: Type.NUMBER },
              },
              required: ['rootMidi', 'intervals', 'durationBeats'],
            },
          },
          melody: NOTE_ARRAY_SCHEMA,
          bass: NOTE_ARRAY_SCHEMA,
          drums: {
            type: Type.OBJECT,
            properties: {
              kick: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              snare: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              hihat: { type: Type.ARRAY, items: { type: Type.NUMBER } },
              clap: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            },
            required: ['kick', 'snare', 'hihat', 'clap'],
          },
        },
        required: ['name', 'bars', 'chords', 'melody', 'bass', 'drums'],
      },
    },
  },
  required: ['title', 'genre', 'mood', 'bpm', 'musicalKey', 'lyrics', 'arrangementNotes', 'synthPreset', 'sections'],
};

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    const hasKey = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY');
    res.json({
      ok: true,
      engines: {
        composer: 'gemini-4-hydrogen',
        composerFallback: 'gemini-3.5-flash-lite',
        vocals: 'gemini-3.8-flash-tts',
        vocalsLite: 'gemini-3.8-flash-lite-tts',
        transcription: 'gemini-3.5-transcribe (v1beta)',
        externalAudioGatewayConfigured: Boolean(resolveEngineEndpoint('music_generation')),
        apiKeyConfigured: hasKey,
      },
    });
  });

  app.get('/api/engines/status', (_req, res) => {
    res.json({
      ok: true,
      modules: getEngineRegistryStatus(),
    });
  });

  // 1. Compose structured song + MIDI arrangement + lyrics (standard or full_song 2m45s-3m30s)
  app.post('/api/music/compose', async (req, res) => {
    const keyErr = requireApiKey();
    if (keyErr) return res.status(400).json({ error: keyErr });

    const {
      prompt,
      genre,
      mood,
      bpm,
      musicalKey,
      customLyrics,
      instrumentalOnly,
      language,
      productionMode,
      targetDurationSec,
      preferExternalEngine,
    } = req.body ?? {};
    if (!prompt || typeof prompt !== 'string' || !prompt.trim()) {
      return res.status(400).json({ error: 'A musical prompt is required.' });
    }

    const isFullSong = productionMode === 'full_song';
    let fullSongAudioUrl: string | undefined;
    let externalModelName: string | undefined;

    if (preferExternalEngine && resolveEngineEndpoint('music_generation')) {
      const ext = await forwardToExternalWorker('music_generation', '/generate', {
        prompt: prompt.trim(),
        genre,
        mood,
        bpm,
        musicalKey,
        lyrics: customLyrics,
        duration_sec: targetDurationSec || 190,
      });
      if (ext.ok && ext.data && typeof ext.data === 'object') {
        const d = ext.data as Record<string, unknown>;
        if (typeof d.audioDataUrl === 'string' || typeof d.audioUrl === 'string') {
          fullSongAudioUrl = String(d.audioDataUrl || d.audioUrl);
          externalModelName = String(d.model || 'external_music_worker');
        }
      }
    }

    const targetLang = language === 'en' ? 'English' : 'French';
    const systemInstruction = [
      'You are an expert music producer, songwriter, composer, and arranger.',
      'Compose a cohesive, musically rich multi-section track with authentic chord progressions, groovy basslines, memorable lead melodies, and tight 16-step drum patterns.',
      `Write lyrics in ${targetLang} unless the user prompt explicitly requests another language.`,
      instrumentalOnly
        ? 'The track is instrumental: return an empty string for lyrics.'
        : isFullSong
          ? 'Include COMPLETE full-song lyrics formatted with newline breaks before each section header ([Intro], [Couplet 1], [Pré-Refrain], [Refrain], [Couplet 2], [Pont], [Refrain Final], [Outro]).'
          : 'Include structured lyrics formatted with newline breaks before each section header ([Intro], [Couplet 1], [Refrain], [Couplet 2], [Pont], [Outro]).',
      'Every step index must be an integer between 0 and 15 (16th-note grid per bar).',
      'Ensure MIDI note numbers fit the chosen musicalKey and chord progression harmoniously.',
      'Create 4 distinct musical sections (Intro, Couplet, Refrain, Pont) with 2 to 4 bars each (the studio arranger expands them into the full song structure). Keep note arrays concise (6-12 notes per section).',
    ].join(' ');

    const userPrompt = [
      `Song prompt: ${prompt.trim()}`,
      genre ? `Preferred genre: ${genre}` : '',
      mood ? `Preferred mood: ${mood}` : '',
      bpm ? `Target BPM: ${bpm}` : '',
      musicalKey ? `Target musical key: ${musicalKey}` : '',
      isFullSong ? `Production mode: FULL SONG (${targetDurationSec || 190} seconds, 8 sections, full band arrangement)` : '',
      customLyrics ? `Incorporate or refine these user lyrics:\n${String(customLyrics).slice(0, 4000)}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const { result, modelUsed } = await callWithRetryAndFallback(
        'gemini-4-hydrogen',
        () =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: userPrompt,
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: COMPOSITION_SCHEMA,
            },
          }),
        () =>
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: userPrompt,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: COMPOSITION_SCHEMA,
            },
          }),
        'gemini-3.5-flash-lite'
      );

      const rawText = (result.text ?? '{}').trim();
      const parsed = JSON.parse(rawText) as Record<string, unknown>;
      const composition = sanitizeComposition(parsed, prompt, genre || 'Electronic', mood || 'Atmospheric', bpm, {
        productionMode: isFullSong ? 'full_song' : 'standard',
        targetDurationSec: Number(targetDurationSec) || 190,
      });
      return res.json({
        composition,
        model: externalModelName ? `${externalModelName} + ${modelUsed}` : modelUsed,
        fullSongAudioUrl,
        productionMode: isFullSong ? 'full_song' : 'standard',
      });
    } catch (err) {
      console.error('Error in /api/music/compose:', err);
      const { status, message } = parseGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 2. Generate studio vocal take / duet via Gemini 3.8 TTS (v1beta + retry)
  app.post('/api/vocals/generate', async (req, res) => {
    const keyErr = requireApiKey();
    if (keyErr) return res.status(400).json({ error: keyErr });

    const { text, style, voiceName, mode, secondText, secondVoiceName, secondStyle } = req.body ?? {};
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ error: 'Vocal lyrics or text is required.' });
    }

    const allowedVoices = ['Puck', 'Charon', 'Kore', 'Fenrir', 'Zephyr'];
    const primaryVoice = allowedVoices.includes(voiceName) ? voiceName : 'Kore';
    const secondaryVoice = allowedVoices.includes(secondVoiceName) ? secondVoiceName : 'Puck';

    try {
      if (mode === 'duet' && secondText && typeof secondText === 'string' && secondText.trim()) {
        const { result } = await callWithRetryAndFallback('gemini-3.8-flash-tts', () =>
          betaAi.models.generateContent({
            model: 'gemini-3.8-flash-tts',
            contents: [
              {
                role: 'user',
                parts: [
                  {
                    text: `Lead: ${text.trim().slice(0, 1200)}`,
                    speechMetadata: {
                      speaker: 'Lead',
                      style: String(style || 'Expressive contemporary vocalist, rhythmic studio delivery').slice(0, 200),
                    },
                  },
                  {
                    text: `Harmony: ${secondText.trim().slice(0, 1200)}`,
                    speechMetadata: {
                      speaker: 'Harmony',
                      style: String(secondStyle || 'Warm soulful backing vocal response').slice(0, 200),
                    },
                  },
                ],
              },
            ],
            config: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                multiSpeakerVoiceConfig: {
                  speakerVoiceConfigs: [
                    { speaker: 'Lead', voiceConfig: { prebuiltVoiceConfig: { voiceName: primaryVoice } } },
                    { speaker: 'Harmony', voiceConfig: { prebuiltVoiceConfig: { voiceName: secondaryVoice } } },
                  ],
                },
              },
            },
          })
        );

        const base64Audio = result.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
        if (!base64Audio) {
          return res.status(502).json({ error: 'No vocal audio returned by TTS model.' });
        }
        return res.json({
          audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
          mimeType: 'audio/wav',
          model: 'gemini-3.8-flash-tts',
        });
      }

      const { result } = await callWithRetryAndFallback('gemini-3.8-flash-lite-tts', () =>
        betaAi.models.generateContent({
          model: 'gemini-3.8-flash-lite-tts',
          contents: [
            {
              role: 'user',
              parts: [
                {
                  text: text.trim().slice(0, 1800),
                  speechMetadata: {
                    style: String(style || 'Warm, rhythmic music studio vocal delivery').slice(0, 200),
                  },
                },
              ],
            },
          ],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: { voiceName: primaryVoice },
              },
            },
          },
        })
      );

      const base64Audio = result.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        return res.status(502).json({ error: 'No vocal audio returned by TTS model.' });
      }
      return res.json({
        audioDataUrl: `data:audio/wav;base64,${base64Audio}`,
        mimeType: 'audio/wav',
        model: 'gemini-3.8-flash-lite-tts',
      });
    } catch (err) {
      console.error('Error in /api/vocals/generate:', err);
      const { status, message } = parseGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 3. Transcribe & analyze audio via gemini-3.5-transcribe (v1beta) with fallback to gemini-4-hydrogen
  app.post('/api/audio/transcribe', async (req, res) => {
    const keyErr = requireApiKey();
    if (keyErr) return res.status(400).json({ error: keyErr });

    const { audioBase64, mimeType, instruction } = req.body ?? {};
    if (!audioBase64 || typeof audioBase64 !== 'string') {
      return res.status(400).json({ error: 'Base64 audio payload is required.' });
    }

    const parts = [
      {
        inlineData: {
          mimeType: String(mimeType || 'audio/webm'),
          data: audioBase64,
        },
      },
      {
        text: String(
          instruction ||
            'Transcribe any lyrics or vocals accurately and describe the rhythm, vocal tone, and musical atmosphere.'
        ),
      },
    ];

    try {
      const { result, modelUsed } = await callWithRetryAndFallback(
        'gemini-3.5-transcribe',
        () =>
          betaAi.models.generateContent({
            model: 'gemini-3.5-transcribe',
            contents: { parts },
          }),
        () =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: { parts },
          }),
        'gemini-4-hydrogen'
      );

      return res.json({
        transcription: (result.text ?? '').trim(),
        model: modelUsed,
      });
    } catch (err) {
      console.error('Error in /api/audio/transcribe:', err);
      const { status, message } = parseGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 4. Generate AI Studio pattern (supports drums, bass, lead, chords, guitar, organ, strings, percussion, choir)
  app.post('/api/studio/ai-pattern', async (req, res) => {
    const keyErr = requireApiKey();
    if (keyErr) return res.status(400).json({ error: keyErr });

    const { style, bpm, musicalKey, targetInstrument } = req.body ?? {};
    const validInstruments = ['drums', 'bass', 'lead', 'chords', 'guitar', 'organ', 'strings', 'percussion', 'choir'];
    const instrument = validInstruments.includes(targetInstrument) ? targetInstrument : 'drums';

    const patternSchema = {
      type: Type.OBJECT,
      properties: {
        notes: NOTE_ARRAY_SCHEMA,
        drumPattern: {
          type: Type.OBJECT,
          properties: {
            kick: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            snare: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            hihat: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            clap: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            shaker: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            conga: { type: Type.ARRAY, items: { type: Type.NUMBER } },
            bell: { type: Type.ARRAY, items: { type: Type.NUMBER } },
          },
          required: ['kick', 'snare', 'hihat', 'clap'],
        },
      },
      required: ['notes', 'drumPattern'],
    };

    const promptText = `Generate a 16-step ${instrument} groove in ${style || 'Modern Electronic'} style at ${bpm || 120} BPM in key ${musicalKey || 'G major'}.`;
    const sysInst = 'You are a MIDI pattern generator. Return step numbers 0..15 and valid MIDI pitches (bass: 30..52, guitar/organ/strings/choir/lead/chords: 52..84).';

    try {
      const { result, modelUsed } = await callWithRetryAndFallback(
        'gemini-4-hydrogen',
        () =>
          ai.models.generateContent({
            model: 'gemini-4-hydrogen',
            contents: promptText,
            config: {
              systemInstruction: sysInst,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: patternSchema,
            },
          }),
        () =>
          ai.models.generateContent({
            model: 'gemini-3.5-flash-lite',
            contents: promptText,
            config: {
              systemInstruction: sysInst,
              responseMimeType: 'application/json',
              responseSchema: patternSchema,
            },
          }),
        'gemini-3.5-flash-lite'
      );

      const parsed = JSON.parse((result.text ?? '{}').trim());
      return res.json({
        pattern: parsed,
        model: modelUsed,
      });
    } catch (err) {
      console.error('Error in /api/studio/ai-pattern:', err);
      const { status, message } = parseGeminiError(err);
      return res.status(status).json({ error: message });
    }
  });

  // 5. Voice Identity Conversion Adapter (routes to VOICE_CONVERSION_URL Seed-VC/RVC worker if configured, else returns DSP matching profile)
  app.post('/api/vocals/convert', async (req, res) => {
    const { sourceAudioBase64, targetVoiceAudioBase64, targetProfileName, pitchSemitones, choirSpread, targetPitchHz } = req.body ?? {};
    if (!sourceAudioBase64 || typeof sourceAudioBase64 !== 'string') {
      return res.status(400).json({ error: 'Source vocal audio payload is required.' });
    }

    if (resolveEngineEndpoint('voice_conversion')) {
      const ext = await forwardToExternalWorker('voice_conversion', '/convert', {
        source_audio_base64: sourceAudioBase64,
        target_voice_base64: targetVoiceAudioBase64,
        pitch_semitones: Number(pitchSemitones) || 0,
      });
      if (ext.ok && ext.data && typeof ext.data === 'object') {
        const d = ext.data as Record<string, unknown>;
        return res.json({
          mode: 'external_neural_vc',
          externalConfigured: true,
          audioDataUrl: d.audioDataUrl || d.audio_data_url,
          model: d.model || 'Seed-VC / RVC Worker',
        });
      }
      return res.status(ext.status).json({ error: ext.error || 'Voice conversion worker failed.' });
    }

    // Honest local DSP identity fallback (formant/pitch & choir harmony parameters applied in Studio audioEngine)
    return res.json({
      mode: 'local_dsp_shaping',
      externalConfigured: false,
      profileName: String(targetProfileName || 'Identité Vocale Locale'),
      dspAdjustments: {
        pitchSemitones: clamp(Number(pitchSemitones) || 0, -12, 12),
        choirSpread: clamp(Number(choirSpread) || 0.35, 0, 1),
        targetPitchHz: clamp(Number(targetPitchHz) || 165, 70, 500),
      },
      notice:
        'Aucun serveur GPU Seed-VC/RVC configuré (VOICE_CONVERSION_URL). Application du profil DSP hauteur/chœurs local sur la piste vocale.',
    });
  });

  // 6. External open-source inference adapter (capability-routed)
  app.post('/api/engines/external', async (req, res) => {
    const { capability = 'music_generation', route = '/generate', ...rest } = req.body ?? {};
    const validCap = ['music_generation', 'vocal_generation', 'voice_conversion', 'audio_production'].includes(capability)
      ? capability
      : 'music_generation';
    const result = await forwardToExternalWorker(validCap, String(route), rest);
    if (!result.ok) {
      return res.status(result.status).json({ error: result.error, details: result.data });
    }
    return res.status(result.status).json(result.data);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SONA Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start SONA Studio server:', err);
  process.exit(1);
});
