import { createVerify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { NextFunction, Request, Response } from 'express';

interface FirebaseClaims {
  aud: string;
  iss: string;
  sub: string;
  exp: number;
  iat: number;
  auth_time: number;
  firebase?: { sign_in_provider?: string };
}

declare global {
  namespace Express {
    interface Request {
      firebaseUser?: { uid: string; anonymous: boolean };
    }
  }
}

const firebaseConfig = JSON.parse(
  readFileSync(new URL('../../firebase-applet-config.json', import.meta.url), 'utf8')
) as { projectId?: string };
const projectId = process.env.FIREBASE_PROJECT_ID || firebaseConfig.projectId || '';
const CERT_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedCerts: Record<string, string> = {};
let certsExpireAt = 0;

async function getFirebaseCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpireAt && Object.keys(cachedCerts).length) return cachedCerts;
  const response = await fetch(CERT_URL, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error(`Firebase signing certificate fetch failed (${response.status})`);
  const certs = (await response.json()) as Record<string, string>;
  const maxAge = response.headers.get('cache-control')?.match(/max-age=(\d+)/)?.[1];
  cachedCerts = certs;
  certsExpireAt = Date.now() + Math.max(60, Number(maxAge || 3600) - 60) * 1000;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(token: string): Promise<{ uid: string; anonymous: boolean }> {
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is not configured.');
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed Firebase ID token.');
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as { alg?: string; kid?: string };
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as FirebaseClaims;
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Unsupported Firebase ID token signature.');
  if (claims.aud !== projectId || claims.iss !== `https://securetoken.google.com/${projectId}`) {
    throw new Error('Firebase ID token audience or issuer mismatch.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!claims.sub || claims.sub.length > 128 || claims.sub !== claims.sub.trim() ||
      !Number.isFinite(claims.exp) || claims.exp <= now || claims.iat > now + 60 ||
      !Number.isFinite(claims.auth_time) || claims.auth_time > now + 60) {
    throw new Error('Firebase ID token claims are invalid or expired.');
  }
  const cert = (await getFirebaseCerts())[header.kid];
  if (!cert) {
    cachedCerts = {};
    certsExpireAt = 0;
    throw new Error('Firebase ID token signing key is unknown.');
  }
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  if (!verifier.verify(cert, Buffer.from(parts[2], 'base64url'))) {
    throw new Error('Firebase ID token signature is invalid.');
  }
  return { uid: claims.sub, anonymous: claims.firebase?.sign_in_provider === 'anonymous' };
}

export async function requireFirebaseUser(req: Request, res: Response, next: NextFunction) {
  const auth = req.header('authorization') || '';
  const match = /^Bearer\s+([^\s]+)$/i.exec(auth);
  if (!match) return res.status(401).json({ error: 'Firebase ID token required.' });
  try {
    req.firebaseUser = await verifyFirebaseIdToken(match[1]);
    return next();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid Firebase ID token.';
    return res.status(401).json({ error: message });
  }
}
