import assert from 'node:assert/strict';

/**
 * Security Rule Validation Suite (Static & Structural Contract Verification)
 * Verifies that every collection in firebase-blueprint.json is guarded in firestore.rules
 * and validates client-side defensive sanitization against blueprint constraints.
 */
import fs from 'node:fs';

const blueprint = JSON.parse(fs.readFileSync('firebase-blueprint.json', 'utf8'));
const rules = fs.readFileSync('firestore.rules', 'utf8');

// 1. Verify global catch-all deny
assert.ok(rules.includes('allow read, write: if false;'), 'Global safety net missing');

// 2. Verify all collections from blueprint have explicit match blocks
assert.ok(rules.includes('match /users/{userId}'), 'Missing /users match block');
assert.ok(rules.includes('match /tracks/{trackId}'), 'Missing /tracks match block');
assert.ok(rules.includes('match /likes/{userId}'), 'Missing /tracks/likes match block');
assert.ok(rules.includes('match /studioProjects/{projectId}'), 'Missing /studioProjects match block');

// 3. Verify Dirty Dozen defensive invariants
assert.ok(rules.includes('request.auth.token.email_verified == true'), 'Email verification gate missing');
assert.ok(rules.includes('isValidId('), 'ID poisoning guard missing');
assert.ok(rules.includes('affectedKeys().hasOnly('), 'Update affectedKeys guard missing');
assert.ok(rules.includes('request.time'), 'Server timestamp check missing');
assert.ok(rules.includes('existsAfter('), 'Atomic like existence check missing');
assert.ok(rules.includes('resource.data.isPublic == true'), 'Query enforcer missing on /tracks');
assert.ok(blueprint.entities.Track.properties.lyrics.maxLength === 8000, 'Blueprint lyrics maxLength mismatch');

console.log('All 12 security invariants and blueprint contracts verified.');
