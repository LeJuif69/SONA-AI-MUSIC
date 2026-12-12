import type { GoogleGenAI } from '@google/genai';

export interface GeminiListedModel {
  name: string;
  displayName?: string;
  supportedActions: string[];
  description?: string;
}

export interface GeminiMusicProbeResult {
  attempted: boolean;
  ok: boolean;
  candidateLyriaModels: GeminiListedModel[];
  audioActionModels: GeminiListedModel[];
  rawModels: GeminiListedModel[];
  error?: string;
}

let result: GeminiMusicProbeResult = {
  attempted: false,
  ok: false,
  candidateLyriaModels: [],
  audioActionModels: [],
  rawModels: [],
  error: 'GEMINI_API_KEY is not configured; model listing was not attempted.',
};

export async function probeGeminiMusicModels(ai: GoogleGenAI): Promise<GeminiMusicProbeResult> {
  if (!process.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY === 'MY_GEMINI_API_KEY') {
    console.info('[audio-model-probe] GEMINI_API_KEY unset; probe not run. No Gemini model availability is claimed.');
    return result;
  }
  try {
    const all: GeminiListedModel[] = [];
    const modelPager = await ai.models.list();
    for await (const model of modelPager) {
      if (!model.name) continue;
      all.push({
        name: model.name,
        ...(model.displayName ? { displayName: model.displayName } : {}),
        supportedActions: model.supportedActions || [],
        ...(model.description ? { description: model.description } : {}),
      });
    }
    const candidateLyriaModels = all.filter((model) => /lyria/i.test(model.name));
    const audioActionModels = all.filter((model) => model.supportedActions.some((action) => /audio|music/i.test(action)));
    result = { attempted: true, ok: true, candidateLyriaModels, audioActionModels, rawModels: all };
    // Raw SDK model rows are returned in health/status and logged for operator verification.
    console.info(`[audio-model-probe] RAW ${JSON.stringify(all)}`);
    console.info(`[audio-model-probe] SUMMARY ${JSON.stringify(result)}`);
  } catch (error) {
    result = {
      attempted: true,
      ok: false,
      candidateLyriaModels: [],
      audioActionModels: [],
      rawModels: [],
      error: error instanceof Error ? error.message : String(error),
    };
    console.error(`[audio-model-probe] FAILED ${JSON.stringify(result)}`);
  }
  return result;
}

export function getGeminiMusicProbeResult() { return result; }
