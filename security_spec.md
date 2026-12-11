# Security Specification & Payload TDD

## 1. Data Invariants
1. **Owner-Isolated Profiles (`/users/{userId}`)**: A user profile contains PII (`email`) and may only be read, created, or updated by the verified owner (`request.auth.uid == userId`).
2. **Track Ownership & Public Visibility (`/tracks/{trackId}`)**: Private tracks (`isPublic == false`) may only be read or listed by `ownerId == request.auth.uid`. Public tracks (`isPublic == true`) may be listed or read by visitors and authenticated users, while mutations (`create`, `update`, `delete`) are restricted to the verified owner (except atomic like counter increments tied to `/tracks/{trackId}/likes/{userId}` creation/deletion or play counter increments).
3. **Like Atomicity (`/tracks/{trackId}/likes/{userId}`)**: A like document ID must equal `request.auth.uid`, the parent track must exist and be `isPublic == true`, and creating/deleting a like must atomically update `likesCount` on `/tracks/{trackId}` via `getAfter` / `existsAfter`.
4. **Studio Project Isolation (`/studioProjects/{projectId}`)**: Multi-track DAW projects are strictly private to `ownerId == request.auth.uid` for all operations (`get`, `list`, `create`, `update`, `delete`).
5. **Temporal & Structural Integrity**: `createdAt` and `updatedAt` must equal `request.time`; `ownerId` and `createdAt` are immutable on update; IDs must match `^[a-zA-Z0-9_-]+$` and strings/arrays enforce strict upper bounds.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Identity Spoofing on Track Create**: `{ id: "t1", ownerId: "victim-uid", ... }` by attacker UID.
2. **Shadow Field Injection on Track Create**: `{ id: "t1", ownerId: "attacker", isAdmin: true, ... }`.
3. **Unverified Email Write**: Authenticated token with `email_verified: false` attempting `create` on `/tracks/t1`.
4. **Backdated Timestamp Poisoning**: `createdAt: Timestamp(2020-01-01)` instead of `serverTimestamp()`.
5. **PII Cross-Read**: Attacker reading `/users/victim-uid`.
6. **Private Track Scraping**: Unauthenticated or non-owner `list` query on `/tracks` without `isPublic == true` or `ownerId == uid`.
7. **ID Poisoning**: Document ID `../../etc/passwd` or 500-char ID on `/tracks/{trackId}`.
8. **Oversized Lyrics DoW Attack**: `lyrics` string exceeding `8000` characters.
9. **Owner Transfer on Update**: Owner updating `ownerId` to another UID.
10. **Unbounded Tracks Array in DAW**: `/studioProjects/p1` with `tracks.size() > 16`.
11. **Like Spoofing**: Creating `/tracks/t1/likes/other-uid` while signed in as `attacker-uid`.
12. **Unsynchronized Like Counter Tampering**: Updating `likesCount` by `+999` without creating a valid like document or changing `title` during a like action.
