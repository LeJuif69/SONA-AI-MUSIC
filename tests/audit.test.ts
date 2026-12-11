import assert from 'node:assert/strict';

const BASE = 'http://localhost:3000';

function verifyWavHeader(base64DataUrl: string) {
  assert.ok(base64DataUrl.startsWith('data:audio/wav;base64,'), 'Expected WAV data URL');
  const b64 = base64DataUrl.split(',')[1];
  const buf = Buffer.from(b64, 'base64');
  assert.ok(buf.length > 44, 'WAV buffer must exceed 44-byte RIFF header');
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF', 'Missing RIFF signature');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE', 'Missing WAVE signature');
  assert.equal(buf.toString('ascii', 12, 16), 'fmt ', 'Missing fmt chunk');
  return buf;
}

async function main() {
  // 1. Health check
  const health = await fetch(`${BASE}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true, 'Health endpoint failed');
  assert.equal(health.engines.apiKeyConfigured, true, 'GEMINI_API_KEY must be configured');
  console.log('[PASS] 1. /api/health');

  // 2. Modular 4-Engine Registry Status
  const engStatus = await fetch(`${BASE}/api/engines/status`).then((r) => r.json());
  assert.equal(engStatus.ok, true, 'Engine status failed');
  assert.equal(engStatus.modules.length, 4, 'Expected 4 modular capabilities');
  console.log(
    `[PASS] 2. /api/engines/status -> ${engStatus.modules.map((m: { id: string; mode: string }) => `${m.id}:${m.mode}`).join(', ')}`
  );

  // 3. Full-Song Production Mode (2m45s - 3m30s, Makossa Afro-Gospel @ 105 BPM, G major, 8 sections)
  const composeRes = await fetch(`${BASE}/api/music/compose`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt:
        'Modern Cameroonian Makossa blended with contemporary Afro-Gospel, acoustic piano, expressive electric guitar, warm bass, Hammond organ, African percussion and gospel choir',
      genre: 'Afro-Gospel Makossa',
      mood: 'Triomphant & Lumineux',
      bpm: 105,
      musicalKey: 'G major',
      language: 'fr',
      productionMode: 'full_song',
      targetDurationSec: 192,
    }),
  });
  assert.equal(composeRes.status, 200, 'Full-song Compose API returned non-200');
  const composeData = await composeRes.json();
  const comp = composeData.composition;
  assert.ok(comp && comp.title.length > 0, 'Composition missing title');
  assert.equal(comp.bpm, 105, 'Expected 105 BPM');
  assert.ok(comp.sections.length >= 8, `Expected >= 8 sections in full_song mode, got ${comp.sections.length}`);
  assert.ok(
    comp.durationSec >= 165 && comp.durationSec <= 210,
    `Expected full song duration 165..210s (2m45s-3m30s), got ${comp.durationSec}s`
  );
  assert.ok(comp.lyrics.includes('\n'), 'Lyrics should preserve structured newline breaks');
  for (const sec of comp.sections) {
    assert.ok(sec.chords.length >= 1, `Section ${sec.name} missing chords`);
    assert.ok(Array.isArray(sec.guitar) && sec.guitar.length > 0, `Section ${sec.name} missing guitar layer`);
    assert.ok(Array.isArray(sec.organ) && sec.organ.length > 0, `Section ${sec.name} missing organ layer`);
    assert.ok(Array.isArray(sec.strings) && sec.strings.length > 0, `Section ${sec.name} missing strings layer`);
    assert.ok(Array.isArray(sec.drums.shaker) && sec.drums.shaker.length > 0, `Section ${sec.name} missing African shaker`);
    for (const note of [...sec.melody, ...sec.bass, ...sec.guitar]) {
      assert.ok(note.step >= 0 && note.step <= 15, 'MIDI step out of 0..15 range');
      assert.ok(note.midi >= 24 && note.midi <= 96, 'MIDI pitch out of range');
    }
  }
  console.log(
    `[PASS] 3. /api/music/compose [full_song] (${composeData.model}) -> "${comp.title}" (${comp.sections.length} sections, ${comp.durationSec}s, ${comp.bpm} BPM, ${comp.musicalKey})`
  );

  // 4. Vocal Solo TTS (gemini-3.8-flash-lite-tts)
  const vocalSoloRes = await fetch(`${BASE}/api/vocals/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'Victoire de la foi, lumière sur nos chemins.',
      style: 'Warm African studio vocalist',
      voiceName: 'Charon',
      mode: 'single',
    }),
  });
  assert.equal(vocalSoloRes.status, 200, 'Solo vocal API returned non-200');
  const vocalSoloData = await vocalSoloRes.json();
  const soloWav = verifyWavHeader(vocalSoloData.audioDataUrl);
  console.log(`[PASS] 4. /api/vocals/generate solo (${vocalSoloData.model}) -> ${soloWav.length} bytes WAV`);

  // 5. Vocal Duet TTS (gemini-3.8-flash-tts)
  const vocalDuetRes = await fetch(`${BASE}/api/vocals/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: 'Chante avec moi, l’avenir est entre nos mains',
      secondText: 'Victoire de la foi, toute l’assemblée répond',
      style: 'Lead singer',
      secondStyle: 'Gospel choir backing harmony',
      voiceName: 'Charon',
      secondVoiceName: 'Kore',
      mode: 'duet',
    }),
  });
  assert.equal(vocalDuetRes.status, 200, 'Duet vocal API returned non-200');
  const vocalDuetData = await vocalDuetRes.json();
  const duetWav = verifyWavHeader(vocalDuetData.audioDataUrl);
  console.log(`[PASS] 5. /api/vocals/generate duet (${vocalDuetData.model}) -> ${duetWav.length} bytes WAV`);

  // 6. Voice Identity Conversion Adapter
  const vcRes = await fetch(`${BASE}/api/vocals/convert`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      sourceAudioBase64: soloWav.toString('base64'),
      targetProfileName: 'Voix Test Baryton',
      pitchSemitones: -1,
      choirSpread: 0.4,
      targetPitchHz: 132,
    }),
  });
  assert.equal(vcRes.status, 200, 'Voice conversion endpoint returned non-200');
  const vcData = await vcRes.json();
  assert.ok(vcData.mode === 'local_dsp_shaping' || vcData.mode === 'external_neural_vc', 'Unexpected VC mode');
  console.log(`[PASS] 6. /api/vocals/convert (${vcData.mode})`);

  // 7. Audio Transcription (gemini-3.5-transcribe via v1beta)
  const transcribeRes = await fetch(`${BASE}/api/audio/transcribe`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audioBase64: soloWav.toString('base64'),
      mimeType: 'audio/wav',
    }),
  });
  assert.equal(transcribeRes.status, 200, 'Transcribe API returned non-200');
  const transcribeData = await transcribeRes.json();
  assert.ok(transcribeData.transcription && transcribeData.transcription.length > 5, 'Transcription empty');
  console.log(`[PASS] 7. /api/audio/transcribe (${transcribeData.model}) -> "${transcribeData.transcription.slice(0, 70)}"`);

  // 8. Studio AI Pattern (guitar groove in G major)
  const patRes = await fetch(`${BASE}/api/studio/ai-pattern`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      style: 'Cameroonian Makossa Afro-Gospel',
      bpm: 105,
      musicalKey: 'G major',
      targetInstrument: 'guitar',
    }),
  });
  assert.equal(patRes.status, 200, 'AI Pattern API returned non-200');
  const patData = await patRes.json();
  assert.ok(patData.pattern && Array.isArray(patData.pattern.notes), 'Missing guitar notes');
  console.log(`[PASS] 8. /api/studio/ai-pattern (${patData.model}) -> ${patData.pattern.notes.length} guitar notes`);
}

main().catch((err) => {
  console.error('AUDIT TEST FAILED:', err);
  process.exit(1);
});
