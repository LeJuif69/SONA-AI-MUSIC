import type { VoiceIdentityProfile } from '../types/music';

const DB_NAME = 'sona_voice_vault_db';
const STORE_NAME = 'voice_profiles';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function listVoiceProfiles(): Promise<VoiceIdentityProfile[]> {
  try {
    const db = await openDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = (req.result as VoiceIdentityProfile[]) || [];
        resolve(items.sort((a, b) => b.createdAtMs - a.createdAtMs));
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveVoiceProfile(profile: VoiceIdentityProfile): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(profile);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteVoiceProfile(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function estimateFramePitch(buf: Float32Array, sampleRate: number): number {
  const size = buf.length;
  let rms = 0;
  for (let i = 0; i < size; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / size);
  if (rms < 0.015) return -1;

  const minLag = Math.floor(sampleRate / 420); // max ~420 Hz
  const maxLag = Math.floor(sampleRate / 70); // min ~70 Hz
  let bestLag = -1;
  let bestCorr = 0;

  for (let lag = minLag; lag <= maxLag && lag < size / 2; lag++) {
    let corr = 0;
    let norm = 0;
    for (let i = 0; i < size - lag; i++) {
      corr += buf[i] * buf[i + lag];
      norm += buf[i] * buf[i];
    }
    const normalized = norm > 0 ? corr / norm : 0;
    if (normalized > bestCorr && normalized > 0.45) {
      bestCorr = normalized;
      bestLag = lag;
    }
  }
  return bestLag > 0 ? sampleRate / bestLag : -1;
}

function classifyVocalRange(hz: number): string {
  if (hz <= 110) return 'Basse';
  if (hz <= 145) return 'Baryton';
  if (hz <= 195) return 'Ténor';
  if (hz <= 255) return 'Alto';
  return 'Soprano';
}

export async function analyzeAndCreateVoiceProfile(
  name: string,
  blob: Blob
): Promise<VoiceIdentityProfile> {
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const arr = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arr);
    const channel = decoded.getChannelData(0);
    const sr = decoded.sampleRate;
    const frameSize = 2048;
    const pitches: number[] = [];
    let zcrTotal = 0;
    let zcrFrames = 0;

    for (let pos = 0; pos + frameSize < channel.length; pos += frameSize) {
      const slice = channel.subarray(pos, pos + frameSize);
      const p = estimateFramePitch(slice, sr);
      if (p > 0) pitches.push(p);

      let crossings = 0;
      for (let i = 1; i < slice.length; i++) {
        if ((slice[i - 1] >= 0 && slice[i] < 0) || (slice[i - 1] < 0 && slice[i] >= 0)) {
          crossings++;
        }
      }
      zcrTotal += (crossings * sr) / (2 * frameSize);
      zcrFrames++;
    }

    pitches.sort((a, b) => a - b);
    const medianPitch = pitches.length > 0 ? pitches[Math.floor(pitches.length / 2)] : 148;
    const brightnessHz = zcrFrames > 0 ? Math.round(zcrTotal / zcrFrames) : 1400;

    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(blob);
    });

    const profile: VoiceIdentityProfile = {
      id: `voice_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      name: name.trim().slice(0, 60) || 'Ma Voix Studio',
      createdAtMs: Date.now(),
      durationSec: Number(decoded.duration.toFixed(1)),
      estimatedPitchHz: Math.round(medianPitch),
      vocalRange: classifyVocalRange(medianPitch),
      brightnessHz,
      mimeType: blob.type || 'audio/wav',
      audioDataUrl: dataUrl,
    };
    return profile;
  } finally {
    await ctx.close().catch(() => {});
  }
}
