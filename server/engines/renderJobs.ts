import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { forwardToExternalWorker, resolveEngineEndpoint } from './registry.ts';

export type RenderStatus = 'queued' | 'running' | 'separating' | 'mastering' | 'done' | 'error';
export interface RenderInput {
  prompt: string;
  lyrics?: string;
  style?: string;
  genre?: string;
  mood?: string;
  durationSec: number;
  language?: string;
  voice?: string;
  ownerUid: string;
  anonymous: boolean;
}
interface StoredAsset { name: string; fileName: string; mimeType: string; bytes: number }
export interface RenderJob {
  id: string;
  ownerUid: string;
  anonymous: boolean;
  status: RenderStatus;
  progress: number;
  createdAtMs: number;
  updatedAtMs: number;
  input: Omit<RenderInput, 'ownerUid' | 'anonymous'>;
  engine?: string;
  durationSec: number;
  audio?: StoredAsset;
  stems: StoredAsset[];
  error?: string;
  costEstimateUsd: number | null;
  measuredRms?: number;
  measuredDurationSec?: number;
}

const MAX_JOB_BYTES = 100 * 1024 * 1024;
const MAX_JOB_TOTAL_BYTES = 220 * 1024 * 1024;
const MAX_WORKER_RESPONSE_BYTES = 320 * 1024 * 1024;
const MAX_ACTIVE = 2;
const MAX_PENDING = 12;
const JOB_TIMEOUT_MS = 210_000;
const ALLOWED_MIME = new Set(['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/flac', 'audio/ogg', 'audio/mp4', 'audio/aac']);
const extForMime: Record<string, string> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3', 'audio/flac': 'flac',
  'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac',
};

function normalizeMime(raw?: unknown): string {
  const mime = typeof raw === 'string' ? raw.split(';')[0].trim().toLowerCase() : 'audio/wav';
  return ALLOWED_MIME.has(mime) ? mime : 'audio/wav';
}
function decodeAudio(raw: unknown, mimeRaw?: unknown): { bytes: Buffer; mimeType: string } {
  if (typeof raw !== 'string' || raw.length > Math.ceil(MAX_JOB_BYTES * 1.4)) throw new Error('Worker returned no valid audio data or exceeded the 100 MiB limit.');
  let data = raw;
  let mimeType = normalizeMime(mimeRaw);
  const dataUrl = /^data:(audio\/[a-z0-9.+-]+);base64,([\s\S]+)$/i.exec(raw);
  if (dataUrl) { mimeType = normalizeMime(dataUrl[1]); data = dataUrl[2]; }
  const bytes = Buffer.from(data, 'base64');
  if (!bytes.length || bytes.byteLength > MAX_JOB_BYTES) throw new Error('Worker audio payload is empty or too large.');
  return { bytes, mimeType };
}
function inspectWav(bytes: Buffer): { durationSec: number; rms: number } | null {
  if (bytes.length < 44 || bytes.toString('ascii', 0, 4) !== 'RIFF' || bytes.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let format = 0; let channels = 0; let sampleRate = 0; let byteRate = 0; let bits = 0;
  let dataOffset = -1; let dataSize = 0;
  while (offset + 8 <= bytes.length) {
    const tag = bytes.toString('ascii', offset, offset + 4);
    const size = bytes.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (body + size > bytes.length) break;
    if (tag === 'fmt ' && size >= 16) {
      format = bytes.readUInt16LE(body); channels = bytes.readUInt16LE(body + 2);
      sampleRate = bytes.readUInt32LE(body + 4); byteRate = bytes.readUInt32LE(body + 8);
      bits = bytes.readUInt16LE(body + 14);
    } else if (tag === 'data') { dataOffset = body; dataSize = size; break; }
    offset = body + size + (size & 1);
  }
  if (dataOffset < 0 || !channels || !sampleRate || !byteRate || !bits || ![1, 3].includes(format)) return null;
  const bytesPerSample = bits / 8;
  if (![1, 2, 3, 4].includes(bytesPerSample)) return null;
  const durationSec = dataSize / byteRate;
  const sampleCount = Math.floor(dataSize / bytesPerSample);
  const stride = Math.max(1, Math.floor(sampleCount / 200_000));
  let sum = 0; let count = 0;
  for (let sample = 0; sample < sampleCount; sample += stride) {
    const at = dataOffset + sample * bytesPerSample;
    let value = 0;
    if (format === 3 && bits === 32) value = bytes.readFloatLE(at);
    else if (bits === 8) value = (bytes.readUInt8(at) - 128) / 128;
    else if (bits === 16) value = bytes.readInt16LE(at) / 32768;
    else if (bits === 24) {
      let raw = bytes.readUIntLE(at, 3); if (raw & 0x800000) raw -= 0x1000000; value = raw / 8388608;
    } else if (bits === 32) value = bytes.readInt32LE(at) / 2147483648;
    sum += value * value; count++;
  }
  return count ? { durationSec, rms: Math.sqrt(sum / count) } : null;
}

function isTransient(status: number, error?: string): boolean {
  return [408, 429, 500, 502, 503, 504].includes(status) || /timeout|temporar|unreachable|ECONNRESET/i.test(error || '');
}

export class RenderJobManager {
  private jobs = new Map<string, RenderJob>();
  private queue: string[] = [];
  private controllers = new Map<string, AbortController>();
  private active = 0;
  private readonly root: string;
  private readonly assetsRoot: string;
  private readonly jobsRoot: string;
  private readonly signingSecret: string;

  constructor(root = path.resolve(process.env.AUDIO_RENDER_DIR || 'var/audio-renders')) {
    this.root = root;
    this.assetsRoot = path.join(root, 'assets');
    this.jobsRoot = path.join(root, 'jobs');
    const secretFile = path.join(root, '.asset-signing-secret');
    if (process.env.ASSET_SIGNING_SECRET) {
      this.signingSecret = process.env.ASSET_SIGNING_SECRET;
    } else {
      mkdirSync(root, { recursive: true });
      this.signingSecret = existsSync(secretFile) ? readFileSync(secretFile, 'utf8').trim() : randomBytes(32).toString('hex');
      if (!existsSync(secretFile)) writeFileSync(secretFile, this.signingSecret, { mode: 0o600, flag: 'wx' });
      console.warn('[render] ASSET_SIGNING_SECRET unset; using a mode-0600 key stored in AUDIO_RENDER_DIR. Use a persistent volume to preserve assets and links across restarts.');
    }
  }

  async initialize() {
    await Promise.all([mkdir(this.assetsRoot, { recursive: true }), mkdir(this.jobsRoot, { recursive: true })]);
    const files = (await readdir(this.jobsRoot)).filter((f) => f.endsWith('.json')).slice(-500);
    for (const file of files) {
      try {
        const job = JSON.parse(await readFile(path.join(this.jobsRoot, file), 'utf8')) as RenderJob;
        if (['queued', 'running', 'separating', 'mastering'].includes(job.status)) {
          job.status = 'error'; job.error = 'Server restarted before this render completed.'; job.updatedAtMs = Date.now();
        }
        this.jobs.set(job.id, job);
      } catch { /* ignore an incomplete job metadata file */ }
    }
    await this.persistAllInterruptedJobs();
  }

  private async persist(job: RenderJob) {
    // Unique temp names make concurrent status writes safe; the final rename remains atomic.
    const temp = path.join(this.jobsRoot, `${job.id}.${randomUUID()}.tmp`);
    try {
      await writeFile(temp, JSON.stringify(job), { mode: 0o600 });
      await rename(temp, path.join(this.jobsRoot, `${job.id}.json`));
    } finally {
      await rm(temp, { force: true }).catch(() => undefined);
    }
  }
  private async persistAllInterruptedJobs() {
    for (const job of this.jobs.values()) if (job.error === 'Server restarted before this render completed.') await this.persist(job);
  }

  create(input: RenderInput): RenderJob {
    if (this.active + this.queue.length >= MAX_PENDING) throw new Error('Render queue is full. Try again later.');
    const now = Date.now();
    const id = randomUUID();
    const job: RenderJob = {
      id, ownerUid: input.ownerUid, anonymous: input.anonymous,
      status: 'queued', progress: 0, createdAtMs: now, updatedAtMs: now,
      input: { prompt: input.prompt, lyrics: input.lyrics, style: input.style, genre: input.genre, mood: input.mood,
        durationSec: input.durationSec, language: input.language, voice: input.voice },
      durationSec: input.durationSec, stems: [], costEstimateUsd: this.estimateCost(input.durationSec),
    };
    this.jobs.set(id, job);
    this.queue.push(id);
    void this.persist(job).then(() => this.pump()).catch((error) => this.fail(job, String(error)));
    return job;
  }

  private estimateCost(durationSec: number): number | null {
    const rawRate = process.env.RENDER_COST_USD_PER_MINUTE?.trim();
    if (!rawRate) return null;
    const rate = Number(rawRate);
    return Number.isFinite(rate) && rate >= 0 ? Number((durationSec / 60 * rate).toFixed(4)) : null;
  }

  get(id: string) { return this.jobs.get(id); }
  activeCount() { return this.active; }
  pendingCount() { return this.queue.length; }

  async cancel(job: RenderJob) {
    if (job.status === 'done' || job.status === 'error') return;
    this.controllers.get(job.id)?.abort(new Error('Cancelled by owner.'));
    this.queue = this.queue.filter((id) => id !== job.id);
    await this.fail(job, 'Render cancelled by owner.');
  }

  private async fail(job: RenderJob, message: string) {
    if (job.status === 'error') return;
    const partialFiles = [job.audio?.fileName, ...job.stems.map((stem) => stem.fileName)].filter((file): file is string => Boolean(file));
    // Claim the terminal state synchronously so cancel/worker-failure paths cannot race twice.
    job.status = 'error'; job.error = message.slice(0, 500); job.updatedAtMs = Date.now();
    job.audio = undefined;
    job.stems = [];
    await Promise.all(partialFiles.map((file) => rm(path.join(this.assetsRoot, file), { force: true }).catch(() => undefined)));
    await this.persist(job).catch(() => undefined);
    this.logCost(job);
  }

  private logCost(job: RenderJob) {
    console.info(JSON.stringify({ event: 'render_cost', jobId: job.id, engine: job.engine || 'unavailable', durationSec: job.durationSec,
      estimateUsd: job.costEstimateUsd, estimateBasis: job.costEstimateUsd === null ? 'unknown; configure RENDER_COST_USD_PER_MINUTE for accounting' : 'configured per-minute rate' }));
  }

  private async pump() {
    while (this.active < MAX_ACTIVE && this.queue.length) {
      const id = this.queue.shift()!;
      const job = this.jobs.get(id);
      if (!job || job.status !== 'queued') continue;
      this.active++;
      void this.run(job).finally(() => { this.active--; this.controllers.delete(id); void this.pump(); });
    }
  }

  private async run(job: RenderJob) {
    const endpoint = resolveEngineEndpoint('music_generation');
    if (!endpoint) {
      job.engine = 'Web Audio synth fallback only';
      await this.fail(job, 'No neural music worker is configured. Use the clearly labelled synthesized preview; no neuronal singing was produced.');
      return;
    }

    job.status = 'running'; job.progress = 5; job.engine = 'configured external music worker'; job.updatedAtMs = Date.now();
    const controller = new AbortController();
    this.controllers.set(job.id, controller);
    await this.persist(job);
    const timeout = setTimeout(() => controller.abort(new Error('Render exceeded the 210 second server timeout.')), JOB_TIMEOUT_MS);
    try {
      const request = {
        prompt: job.input.prompt,
        lyrics: job.input.lyrics || '',
        style: job.input.style || '',
        genre: job.input.genre || '', mood: job.input.mood || '', language: job.input.language || 'fr', voice: job.input.voice || '',
        duration_sec: Math.min(210, Math.max(1, job.durationSec)),
      };
      let response: { ok: boolean; status: number; data?: unknown; error?: string } | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        response = await forwardToExternalWorker('music_generation', '/generate', request, JOB_TIMEOUT_MS, controller.signal, MAX_WORKER_RESPONSE_BYTES);
        if (response.ok || !isTransient(response.status, response.error) || attempt === 1) break;
        await new Promise((resolve) => setTimeout(resolve, 900));
      }
      if (!response?.ok || !response.data || typeof response.data !== 'object') {
        throw new Error(response?.error || 'Configured music worker did not return a render.');
      }
      const result = response.data as Record<string, unknown>;
      job.engine = typeof result.model === 'string' && result.model.trim()
        ? `external worker: ${result.model.trim().replace(/[\r\n\0]/g, ' ').slice(0, 100)}`
        : 'external music worker (model not reported)';
      const audio = decodeAudio(result.audioDataUrl || result.audioBase64 || result.audio, result.mimeType);
      const wavStats = audio.mimeType === 'audio/wav' || audio.mimeType === 'audio/x-wav' ? inspectWav(audio.bytes) : null;
      if (wavStats) {
        if (wavStats.rms < 0.00001) throw new Error(`Worker returned a silent WAV (RMS ${wavStats.rms}).`);
        const maxDuration = Math.min(210, job.durationSec + Math.max(5, job.durationSec * 0.05));
        if (wavStats.durationSec > maxDuration) throw new Error(`Worker audio duration ${wavStats.durationSec.toFixed(2)}s exceeds the permitted ${maxDuration.toFixed(2)}s.`);
        job.measuredRms = Number(wavStats.rms.toFixed(6));
        job.measuredDurationSec = Number(wavStats.durationSec.toFixed(2));
      }
      job.status = 'separating'; job.progress = 65; job.updatedAtMs = Date.now();
      await this.persist(job);
      let totalAssetBytes = audio.bytes.byteLength;
      if (totalAssetBytes > MAX_JOB_TOTAL_BYTES) throw new Error('Total render asset size exceeds the 220 MiB job limit.');
      const audioFile = `${job.id}-mix.${extForMime[audio.mimeType]}`;
      await writeFile(path.join(this.assetsRoot, audioFile), audio.bytes, { mode: 0o600 });
      job.audio = { name: 'mix', fileName: audioFile, mimeType: audio.mimeType, bytes: audio.bytes.byteLength };

      const suppliedStems = Array.isArray(result.stems) ? result.stems.slice(0, 8) : [];
      for (let index = 0; index < suppliedStems.length; index++) {
        const item = suppliedStems[index];
        if (!item || typeof item !== 'object') continue;
        const stem = item as Record<string, unknown>;
        const decoded = decodeAudio(stem.audioDataUrl || stem.audioBase64 || stem.audio, stem.mimeType);
        totalAssetBytes += decoded.bytes.byteLength;
        if (totalAssetBytes > MAX_JOB_TOTAL_BYTES) throw new Error('Total render asset size exceeds the 220 MiB job limit.');
        const safeName = typeof stem.name === 'string' ? stem.name.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) : '';
        const name = safeName || `stem-${index + 1}`;
        const fileName = `${job.id}-${name}-${index}.${extForMime[decoded.mimeType]}`;
        await writeFile(path.join(this.assetsRoot, fileName), decoded.bytes, { mode: 0o600 });
        job.stems.push({ name, fileName, mimeType: decoded.mimeType, bytes: decoded.bytes.byteLength });
      }
      // Demucs-compatible worker integration is explicit: a worker may expose /separate and return 4 or more named stems.
      if (!job.stems.length && resolveEngineEndpoint('audio_production')) {
        job.status = 'separating'; job.progress = 72; await this.persist(job);
        const separate = await forwardToExternalWorker('audio_production', '/separate', { audioBase64: audio.bytes.toString('base64'), mimeType: audio.mimeType }, 90_000, controller.signal, MAX_WORKER_RESPONSE_BYTES);
        const data = separate.data && typeof separate.data === 'object' ? separate.data as Record<string, unknown> : {};
        if (separate.ok && Array.isArray(data.stems)) {
          for (let index = 0; index < Math.min(8, data.stems.length); index++) {
            const s = data.stems[index] as Record<string, unknown>;
            const decoded = decodeAudio(s.audioDataUrl || s.audioBase64 || s.audio, s.mimeType);
            totalAssetBytes += decoded.bytes.byteLength;
            if (totalAssetBytes > MAX_JOB_TOTAL_BYTES) throw new Error('Total render asset size exceeds the 220 MiB job limit.');
            const safeName = typeof s.name === 'string' ? s.name.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32) : '';
            const name = safeName || `stem-${index + 1}`;
            const fileName = `${job.id}-${name}-${index}.${extForMime[decoded.mimeType]}`;
            await writeFile(path.join(this.assetsRoot, fileName), decoded.bytes, { mode: 0o600 });
            job.stems.push({ name, fileName, mimeType: decoded.mimeType, bytes: decoded.bytes.byteLength });
          }
        } else {
          console.warn(JSON.stringify({ event: 'render_separation_unavailable', jobId: job.id, detail: separate.error || 'No stems returned' }));
        }
      }
      if (!job.stems.length) job.stems.push(job.audio);
      job.status = 'mastering'; job.progress = 88; job.updatedAtMs = Date.now(); await this.persist(job);
      // Workers can supply a mastered mix with masteringApplied=true; otherwise UI/mastering remains a client OfflineAudioContext stage.
      if (result.masteringApplied === true) job.engine += ' (worker mastering applied)';
      job.status = 'done'; job.progress = 100; job.updatedAtMs = Date.now(); await this.persist(job); this.logCost(job);
    } catch (error) {
      await this.fail(job, error instanceof Error ? error.message : 'External render failed.');
    } finally {
      clearTimeout(timeout);
      void rm(path.join(this.assetsRoot, `${job.id}-partial`), { force: true });
    }
  }

  createAssetUrl(jobId: string, fileName: string) {
    // Long-lived signed URLs keep metadata-only track records playable across reloads; rotate with ASSET_SIGNING_SECRET.
    const expires = Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60;
    const sig = createHmac('sha256', this.signingSecret).update(`${jobId}:${fileName}:${expires}`).digest('hex');
    return `/api/render-assets/${encodeURIComponent(jobId)}/${encodeURIComponent(fileName)}?expires=${expires}&sig=${sig}`;
  }

  verifyAssetSignature(jobId: string, fileName: string, expiresRaw: string, sig: string) {
    const expires = Number(expiresRaw);
    if (!Number.isInteger(expires) || expires < Math.floor(Date.now() / 1000) || expires > Math.floor(Date.now() / 1000) + 366 * 24 * 60 * 60) return false;
    const expected = createHmac('sha256', this.signingSecret).update(`${jobId}:${fileName}:${expires}`).digest();
    let received: Buffer;
    try { received = Buffer.from(sig, 'hex'); } catch { return false; }
    return received.length === expected.length && timingSafeEqual(expected, received);
  }

  getAssetPath(fileName: string) { return path.join(this.assetsRoot, fileName); }
  async readAsset(fileName: string) { return readFile(this.getAssetPath(fileName)); }
  async assetStat(fileName: string) { return stat(this.getAssetPath(fileName)); }
}
