import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import type { RenderJob } from '../server/engines/renderJobs.ts';

function createWav(silent = false) {
  const sampleRate = 44_100;
  const frames = 44_100;
  const channels = 2;
  const bytes = Buffer.alloc(44 + frames * channels * 2);
  bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4); bytes.write('WAVE', 8);
  bytes.write('fmt ', 12); bytes.writeUInt32LE(16, 16); bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(channels, 22); bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * channels * 2, 28); bytes.writeUInt16LE(channels * 2, 32);
  bytes.writeUInt16LE(16, 34); bytes.write('data', 36); bytes.writeUInt32LE(frames * channels * 2, 40);
  if (!silent) {
    for (let frame = 0; frame < frames; frame++) {
      const sample = Math.round(Math.sin(2 * Math.PI * 440 * frame / sampleRate) * 6_553);
      for (let channel = 0; channel < channels; channel++) bytes.writeInt16LE(sample, 44 + (frame * channels + channel) * 2);
    }
  }
  return bytes;
}

async function waitForTerminal(manager: { get(id: string): RenderJob | undefined }, id: string) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const job = manager.get(id);
    if (job?.status === 'done' || job?.status === 'error') return job;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error('Timed out waiting for render job test.');
}

const root = await mkdtemp(path.join(os.tmpdir(), 'jameur-render-tests-'));
let silentWorker = false;
let failOnce = true;
let hangWorker = false;
let workerCalls = 0;
const server = createServer((req, res) => {
  workerCalls++;
  if (hangWorker) {
    const timer = setTimeout(() => res.end(), 5000);
    res.on('close', () => clearTimeout(timer));
    return;
  }
  if (failOnce) {
    failOnce = false;
    res.writeHead(503, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'temporary fixture failure' }));
    return;
  }
  const audio = createWav(silentWorker).toString('base64');
  const stems = ['vocals', 'drums', 'bass', 'other'].map((name) => ({ name, mimeType: 'audio/wav', audioBase64: audio }));
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ model: 'fixture-worker-for-testing', mimeType: 'audio/wav', audioBase64: audio, stems }));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
process.env.MUSIC_ENGINE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
delete process.env.ASSET_SIGNING_SECRET;
try {
  const { RenderJobManager } = await import('../server/engines/renderJobs.ts');
  const manager = new RenderJobManager(root);
  await manager.initialize();

  const done = manager.create({ prompt: 'fixture', durationSec: 1, ownerUid: 'test-user', anonymous: true });
  const rendered = await waitForTerminal(manager, done.id);
  assert.equal(rendered?.status, 'done');
  assert.ok(workerCalls >= 2, 'transient HTTP 503 is retried once');
  assert.ok((rendered?.measuredRms || 0) > 0.001, 'generated WAV must be non-silent');
  assert.equal(rendered?.measuredDurationSec, 1);
  assert.ok((rendered?.stems.length || 0) >= 4, 'fixture worker returns four named stems');
  assert.equal(rendered?.engine, 'external worker: fixture-worker-for-testing');
  assert.ok(rendered?.audio);
  const asset = await manager.readAsset(rendered!.audio!.fileName);
  assert.equal(asset.length, createWav().length);
  const signed = new URL(manager.createAssetUrl(done.id, rendered!.audio!.fileName), 'https://jameur.test');
  assert.equal(manager.verifyAssetSignature(done.id, rendered!.audio!.fileName, signed.searchParams.get('expires')!, signed.searchParams.get('sig')!), true);
  const restartedManager = new RenderJobManager(root);
  await restartedManager.initialize();
  assert.ok(restartedManager.get(done.id), 'job metadata survives server restart');
  assert.equal((await restartedManager.readAsset(rendered!.audio!.fileName)).length, asset.length, 'audio asset survives server restart');
  assert.equal(restartedManager.verifyAssetSignature(done.id, rendered!.audio!.fileName, signed.searchParams.get('expires')!, signed.searchParams.get('sig')!), true, 'local signing key survives restart on persistent volume');

  silentWorker = true;
  const silent = manager.create({ prompt: 'silent fixture', durationSec: 1, ownerUid: 'test-user', anonymous: true });
  const rejected = await waitForTerminal(manager, silent.id);
  assert.equal(rejected?.status, 'error');
  assert.match(rejected?.error || '', /silent WAV/i);

  silentWorker = false;
  hangWorker = true;
  const cancellable = manager.create({ prompt: 'cancel fixture', durationSec: 1, ownerUid: 'test-user', anonymous: true });
  const runDeadline = Date.now() + 3000;
  while (manager.get(cancellable.id)?.status === 'queued' && Date.now() < runDeadline) await new Promise((resolve) => setTimeout(resolve, 10));
  await manager.cancel(manager.get(cancellable.id)!);
  assert.match(manager.get(cancellable.id)?.error || '', /cancelled/i);
  const stopDeadline = Date.now() + 3000;
  while (manager.activeCount() > 0 && Date.now() < stopDeadline) await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(manager.activeCount(), 0, 'cancel aborts the worker request');
  hangWorker = false;

  delete process.env.MUSIC_ENGINE_URL;
  const noEngine = manager.create({ prompt: 'fallback fixture', durationSec: 1, ownerUid: 'test-user', anonymous: true });
  const fallback = await waitForTerminal(manager, noEngine.id);
  assert.equal(fallback?.status, 'error');
  assert.match(fallback?.error || '', /synthesized preview/i);
  console.log('Render worker checks passed: async lifecycle, transient retry, cancellation, WAV RMS/duration validation, 4 stems, signed asset, restart persistence, silent-audio rejection, explicit no-engine fallback.');
} finally {
  server.close();
  await once(server, 'close');
  await rm(root, { recursive: true, force: true });
}
