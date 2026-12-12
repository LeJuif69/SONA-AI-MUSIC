# JAMEUR — AI Music Production Studio

**La musique prend vie.**  
*Where Music Comes Alive.*

JAMEUR fait référence au « jameur », le musicien d’orchestre, de cabaret ou de formation musicale live dans la culture musicale camerounaise. Le nom célèbre cette tradition et positionne le produit comme un studio international de création musicale assistée par intelligence artificielle, sans recourir à des clichés visuels. Il permet de composer et arranger des morceaux, de générer des voix, puis de produire, mixer et masteriser dans un environnement multipiste.

## Fonctionnalités

- Blueprint de composition assistée par IA et arrangements multipistes.
- Voix parlée TTS explicitement présentée comme guide, pas comme chant.
- Aperçu synthétisé Web Audio clairement étiqueté si aucun moteur de rendu réel n’est disponible.
- Studio multipiste, mixage et mastering WAV des buffers audio importés ou rendus.
- Bibliothèque, exploration de titres et sauvegarde locale ou Firebase.
- Passerelle optionnelle vers les workers audio externes via le registre existant.

## Démarrage en développement

Prérequis : Node.js compatible avec les dépendances du projet et npm.

```bash
npm install --legacy-peer-deps
npm run dev
```

Le serveur de développement et l’API locale démarrent sur `http://localhost:3000` par défaut. Pour construire les fichiers statiques et vérifier les types :

```bash
npm run build
npm run lint
```

Le script `lint` effectue actuellement un contrôle TypeScript (`tsc --noEmit`).

## Configuration

- `GEMINI_API_KEY` active le probe du listing SDK `@google/genai`; le health/status et les logs exposent les lignes brutes retournées et les modèles dont le nom contient `lyria`. Sans clé, le listing n’est pas tenté et aucun modèle n’est revendiqué. Le probe ne constitue pas un adaptateur de génération Lyria : aucune intégration native n’est activée tant que le guide officiel du modèle et le contrat audio ne sont pas vérifiés.
- Firebase Auth utilise le projet indiqué dans `FIREBASE_PROJECT_ID` (par défaut celui de `firebase-applet-config.json`). Les endpoints de rendu exigent un ID token Firebase vérifié.
- Les variables `MUSIC_ENGINE_URL`, `VOCAL_ENGINE_URL`, `VOICE_CONVERSION_URL`, `MASTERING_ENGINE_URL` et `EXTERNAL_AUDIO_ENGINE_URL` sont facultatives. La disponibilité de l’URL n’est pas présentée comme une preuve de modèle ou de capacités vérifiés.
- Les jobs intermédiaires et leurs liens HMAC restent sur `AUDIO_RENDER_DIR` (par défaut `var/audio-renders`). Les mixes/stems terminés sont aussi transférés vers Firebase Storage sous `users/{uid}/renders/{renderId}.*`; les métadonnées de bibliothèque conservent `audioUrl`, `renderId` et jusqu’à quatre `audioStems`. `storage.rules` réserve l’accès privé au propriétaire et autorise la lecture publique uniquement quand le propriétaire publie le titre; l’app synchronise `isPublic` dans les métadonnées Storage. Les URLs Firebase à jeton sont toutefois des liens porteurs persistants — les règles ne peuvent pas révoquer un URL déjà partagé lorsqu’un titre repasse en privé. En production, garder `AUDIO_RENDER_DIR` persistant pour la file et l’annulation; fournir un `ASSET_SIGNING_SECRET` stable.
- `RENDER_COST_USD_PER_MINUTE` est facultatif. Sans tarif configuré, le journal de coût indique explicitement « unknown » au lieu d’inventer un coût.
- `firestore.rules` étend uniquement l’allowlist des documents `tracks` avec `audioUrl`, `renderId` et `audioStems`; `storage.rules` applique propriété UID, limites de taille et types MIME. Déployer les deux règles dans le projet Firebase avant d’activer l’upload. Aucune intégration Eleven Music n’est activée sans validation de son endpoint officiel.

## Données et compatibilité

Le changement de nom ne migre ni ne supprime les données. Les anciennes clés de stockage local (`sona_guest_tracks`, `sona_guest_project`) et la base IndexedDB de profils vocaux sont volontairement conservées afin que les sessions existantes restent lisibles. Les identifiants Firebase et les collections Firestore restent inchangés.

## Rendu audio réel (worker GPU)

Les routes ajoutées sont `POST /api/music/render`, `GET /api/jobs/:id`, `DELETE /api/jobs/:id` (annulation) et `GET /api/render-assets/:jobId/:fileName` (URL HMAC signée). `POST /api/music/compose` reste le blueprint et ne lance plus de rendu coûteux non authentifié. Limites serveur : 2 rendus simultanés, file bornée, 210 secondes maximum, une nouvelle tentative pour erreur transitoire, quota par UID (6 jobs/heure invité Firebase anonyme, 20/heure compte). Les quotas sont persistés sur disque pour un seul serveur; les déploiements multi-réplicas nécessitent un quota partagé.

Le worker de `MUSIC_ENGINE_URL` doit accepter `POST /generate` avec JSON `{ prompt, lyrics, style, genre, mood, duration_sec, language, voice }` et renvoyer `{ model, mimeType, audioBase64 }` ou `{ model, mimeType, audioDataUrl, stems: [{ name, mimeType, audioBase64 }] }`. `audioBase64` doit être du base64 brut, `audioDataUrl` une data URI audio base64. La taille d’un asset est limitée à 100 MiB. Les champs `model` et `stems` sont rapportés tels que renvoyés; le registre n’invente pas l’identité du modèle.

Si aucun moteur réel n’est configuré, le job se termine en erreur explicite et l’interface continue avec l’aperçu Web Audio existant, étiqueté « Aperçu synthétisé — moteur réel indisponible ». Le TTS existant reste un « guide parlé », pas du chant. Le transfert vocal exige l’envoi du consentement explicite `voiceRightsConfirmed: true`; le DSP local n’est pas présenté comme un transfert de timbre.

Les stems natifs sont chargés comme canaux AudioBuffer dans le Studio. Si le worker renvoie un mix unique, le projet le garde comme une piste; la séparation Demucs n’est faite que si le worker configuré répond effectivement à `POST /separate` avec des stems audio. L’export WAV OfflineAudioContext lit les vrais buffers et applique la chaîne de mastering existante.

Si une intégration Lyria est ajoutée ultérieurement, ses rendus peuvent porter SynthID; vérifier les consignes officielles du modèle et d’étiquetage avant diffusion. Cette mention n’indique pas qu’un adaptateur Lyria est présent ou activé aujourd’hui.
