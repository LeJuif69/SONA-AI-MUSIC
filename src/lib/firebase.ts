import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import { getStorage, ref as storageRef, uploadBytes, getDownloadURL, updateMetadata } from 'firebase/storage';
import {
  getFirestore,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  setDoc,
  deleteDoc,
  collection,
  query,
  where,
  limit,
  serverTimestamp,
  writeBatch,
  increment,
  type Timestamp,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { StudioProject, TrackRecord } from '../types/music';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const storage = getStorage(app);
const googleProvider = new GoogleAuthProvider();

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Firestore client is offline. Verify Firebase configuration.');
    }
  }
}

export async function signInWithGoogle(): Promise<User> {
  const result = await signInWithPopup(auth, googleProvider);
  await upsertUserProfile(result.user);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  await firebaseSignOut(auth);
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128) || 'item_1';
}

export async function upsertUserProfile(user: User, preferredLanguage: 'fr' | 'en' = 'fr'): Promise<void> {
  const uid = sanitizeId(user.uid);
  const userRef = doc(db, 'users', uid);
  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid,
        displayName: (user.displayName || user.email?.split('@')[0] || 'Créateur').slice(0, 80),
        email: (user.email || '').slice(0, 160),
        photoURL: (user.photoURL || '').slice(0, 500),
        preferredLanguage,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        userRef,
        {
          displayName: (user.displayName || snap.data().displayName || 'Créateur').slice(0, 80),
          email: (user.email || snap.data().email || '').slice(0, 160),
          photoURL: (user.photoURL || snap.data().photoURL || '').slice(0, 500),
          preferredLanguage: snap.data().preferredLanguage || preferredLanguage,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

function tsToMs(ts: unknown): number {
  if (ts && typeof ts === 'object' && 'toMillis' in ts) {
    return (ts as Timestamp).toMillis();
  }
  return Date.now();
}

export async function persistGeneratedAudioAssets(
  renderId: string,
  mixUrl: string,
  stems: { name: string; audioUrl: string; mimeType?: string }[] = [],
  mixMimeType = 'audio/wav'
): Promise<{ audioUrl: string; audioStems: { name: string; audioUrl: string; mimeType?: string }[] }> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required to persist rendered audio.');
  const uid = sanitizeId(user.uid);
  const safeRenderId = sanitizeId(renderId);
  const total = stems.length + 1;
  if (!safeRenderId || total > 5) throw new Error('Invalid render assets.');
  let totalBytes = 0;
  const extensionFor = (mime: string) => ({ 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/mpeg': 'mp3', 'audio/flac': 'flac', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/aac': 'aac' } as Record<string, string>)[mime] || 'wav';
  const upload = async (sourceUrl: string, destinationBase: string, mimeType?: string) => {
    const response = await fetch(sourceUrl);
    if (!response.ok) throw new Error(`Rendered audio download failed (${response.status}).`);
    const blob = await response.blob();
    totalBytes += blob.size;
    if (blob.size > 100 * 1024 * 1024 || totalBytes > 220 * 1024 * 1024) {
      throw new Error('Rendered audio exceeds Firebase Storage limits.');
    }
    const type = (mimeType || blob.type || 'audio/wav').split(';')[0].toLowerCase();
    if (!['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/flac', 'audio/ogg', 'audio/mp4', 'audio/aac'].includes(type)) {
      throw new Error(`Unsupported audio MIME type: ${type}`);
    }
    const target = storageRef(storage, `${destinationBase}.${extensionFor(type)}`);
    await uploadBytes(target, blob, { contentType: type, customMetadata: { renderId: safeRenderId, isPublic: 'false' } });
    return getDownloadURL(target);
  };

  const audioUrl = await upload(mixUrl, `users/${uid}/renders/${safeRenderId}`, mixMimeType);
  const audioStems = await Promise.all(stems.map(async (stem, index) => {
    const safeName = sanitizeId(stem.name).slice(0, 48) || `stem_${index}`;
    const audioUrl = await upload(stem.audioUrl, `users/${uid}/renders/${safeRenderId}-${index}-${safeName}`, stem.mimeType);
    return { name: stem.name.slice(0, 60), audioUrl, ...(stem.mimeType ? { mimeType: stem.mimeType.slice(0, 80) } : {}) };
  }));
  return { audioUrl, audioStems };
}

export async function setGeneratedAudioVisibility(track: TrackRecord, isPublic: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user || !track.ownerId || sanitizeId(track.ownerId) !== sanitizeId(user.uid)) {
    throw new Error('Only the audio owner can change its visibility.');
  }
  const urls = [track.audioUrl || track.fullSongAudioUrl, ...(track.audioStems || []).map((stem) => stem.audioUrl)]
    .filter((url): url is string => Boolean(url?.includes('firebasestorage.googleapis.com')));
  await Promise.all(urls.map((url) => updateMetadata(storageRef(storage, url), {
    customMetadata: { ...(track.renderId ? { renderId: track.renderId } : {}), isPublic: String(isPublic) },
  })));
}

export async function saveTrackToFirestore(track: TrackRecord): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required to save track.');
  const id = sanitizeId(track.id);
  const path = `tracks/${id}`;
  try {
    const existing = await getDoc(doc(db, 'tracks', id));
    const safePayload = {
      id,
      ownerId: sanitizeId(user.uid),
      authorName: (track.authorName || user.displayName || 'Créateur').slice(0, 80),
      title: (track.title || 'Sans Titre').slice(0, 120),
      prompt: (track.prompt || 'Composition IA').slice(0, 600),
      genre: (track.genre || 'Electronic').slice(0, 60),
      mood: (track.mood || 'Atmospheric').slice(0, 60),
      bpm: Math.max(40, Math.min(240, Math.round(track.bpm || 120))),
      musicalKey: (track.musicalKey || 'Am').slice(0, 24),
      durationSec: Math.max(4, Math.min(600, Math.round(track.durationSec || 32))),
      lyrics: (track.lyrics || '').slice(0, 8000),
      coverUrl: (track.coverUrl || '').slice(0, 500),
      ...(track.audioUrl || track.fullSongAudioUrl ? { audioUrl: (track.audioUrl || track.fullSongAudioUrl || '').slice(0, 2048) } : {}),
      ...(track.renderId ? { renderId: sanitizeId(track.renderId) } : {}),
      ...(track.audioStems?.length ? { audioStems: track.audioStems.slice(0, 4).map((stem) => ({
        name: stem.name.slice(0, 60), audioUrl: stem.audioUrl.slice(0, 2048), ...(stem.mimeType ? { mimeType: stem.mimeType.slice(0, 80) } : {}),
      })) } : {}),
      isPublic: Boolean(track.isPublic),
      arrangement: {
        sections: (track.arrangement.sections || []).slice(0, 16),
        synthPreset: track.arrangement.synthPreset,
        arrangementNotes: (track.arrangement.arrangementNotes || '').slice(0, 1000),
      },
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(doc(db, 'tracks', id), {
        ...safePayload,
        likesCount: 0,
        playsCount: 0,
        createdAt: serverTimestamp(),
      });
    } else {
      await setDoc(
        doc(db, 'tracks', id),
        {
          title: safePayload.title,
          lyrics: safePayload.lyrics,
          isPublic: safePayload.isPublic,
          arrangement: safePayload.arrangement,
          coverUrl: safePayload.coverUrl,
          ...(safePayload.audioUrl ? { audioUrl: safePayload.audioUrl } : {}),
          ...(safePayload.renderId ? { renderId: safePayload.renderId } : {}),
          ...(safePayload.audioStems ? { audioStems: safePayload.audioStems } : {}),
          bpm: safePayload.bpm,
          musicalKey: safePayload.musicalKey,
          updatedAt: serverTimestamp(),
        },
        { merge: true }
      );
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchUserTracks(uid: string): Promise<TrackRecord[]> {
  const path = 'tracks';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', sanitizeId(uid)),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<TrackRecord, 'createdAtMs' | 'updatedAtMs'>),
          id: d.id,
          fullSongAudioUrl: typeof data.audioUrl === 'string' ? data.audioUrl : undefined,
          audioUrl: typeof data.audioUrl === 'string' ? data.audioUrl : undefined,
          createdAtMs: tsToMs(data.createdAt),
          updatedAtMs: tsToMs(data.updatedAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchPublicTracks(): Promise<TrackRecord[]> {
  const path = 'tracks';
  try {
    const q = query(
      collection(db, path),
      where('isPublic', '==', true),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          ...(data as Omit<TrackRecord, 'createdAtMs' | 'updatedAtMs'>),
          id: d.id,
          fullSongAudioUrl: typeof data.audioUrl === 'string' ? data.audioUrl : undefined,
          audioUrl: typeof data.audioUrl === 'string' ? data.audioUrl : undefined,
          createdAtMs: tsToMs(data.createdAt),
          updatedAtMs: tsToMs(data.updatedAt),
        };
      })
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function deleteUserTrack(trackId: string): Promise<void> {
  const id = sanitizeId(trackId);
  try {
    await deleteDoc(doc(db, 'tracks', id));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `tracks/${id}`);
  }
}

export async function toggleTrackLike(trackId: string, currentlyLiked: boolean): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Connectez-vous pour aimer un morceau.');
  const id = sanitizeId(trackId);
  const uid = sanitizeId(user.uid);
  const trackRef = doc(db, 'tracks', id);
  const likeRef = doc(db, 'tracks', id, 'likes', uid);

  try {
    const batch = writeBatch(db);
    if (currentlyLiked) {
      batch.delete(likeRef);
      batch.update(trackRef, { likesCount: increment(-1), updatedAt: serverTimestamp() });
    } else {
      batch.set(likeRef, {
        userId: uid,
        trackId: id,
        createdAt: serverTimestamp(),
      });
      batch.update(trackRef, { likesCount: increment(1), updatedAt: serverTimestamp() });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `tracks/${id}/likes/${uid}`);
  }
}

export async function fetchLikedTrackIds(uid: string, trackIds: string[]): Promise<Set<string>> {
  const liked = new Set<string>();
  const safeUid = sanitizeId(uid);
  for (const tid of trackIds.slice(0, 25)) {
    const safeTid = sanitizeId(tid);
    try {
      const snap = await getDoc(doc(db, 'tracks', safeTid, 'likes', safeUid));
      if (snap.exists()) liked.add(safeTid);
    } catch {
      // Ignore non-Firestore showcase track IDs
    }
  }
  return liked;
}

export async function saveStudioProjectToFirestore(project: StudioProject): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Authentication required to save studio project.');
  const id = sanitizeId(project.id);
  const path = `studioProjects/${id}`;

  // Strip transient audioDataUrl blobs before storing to Firestore (keep lightweight metadata & MIDI/DSP in cloud)
  const sanitizedTracks = project.tracks.slice(0, 16).map((ch) => ({
    id: ch.id,
    name: ch.name.slice(0, 60),
    type: ch.type,
    instrumentRole: ch.instrumentRole || null,
    color: ch.color,
    waveform: ch.waveform,
    dsp: ch.dsp,
    notes: ch.notes.slice(0, 64),
    drumPattern: ch.drumPattern,
  }));

  try {
    const existing = await getDoc(doc(db, 'studioProjects', id));
    const base = {
      id,
      ownerId: sanitizeId(user.uid),
      name: (project.name || 'Projet Studio').slice(0, 120),
      bpm: Math.max(40, Math.min(240, Math.round(project.bpm || 120))),
      timeSignature: (project.timeSignature || '4/4').slice(0, 16),
      masterGain: Math.max(0, Math.min(2, Number(project.masterGain ?? 0.9))),
      tracks: sanitizedTracks,
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(doc(db, 'studioProjects', id), {
        ...base,
        createdAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'studioProjects', id), base, { merge: true });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchUserStudioProjects(uid: string): Promise<StudioProject[]> {
  const path = 'studioProjects';
  try {
    const q = query(
      collection(db, path),
      where('ownerId', '==', sanitizeId(uid)),
      limit(20)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          ownerId: data.ownerId,
          name: data.name,
          bpm: data.bpm,
          timeSignature: data.timeSignature,
          masterGain: data.masterGain,
          tracks: data.tracks || [],
          updatedAtMs: tsToMs(data.updatedAt),
        };
      })
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
