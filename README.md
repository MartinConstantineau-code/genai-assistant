# Nova — Cross-Platform Monorepo (Web PWA + Native Kotlin Android)

Nova is a single-repository, dual-native personal GenAI assistant:

- **Web & Installable PWA** (`src/`, `server.ts`, `public/`): React 19, TypeScript, Vite, Tailwind CSS v4, Express, and `vite-plugin-pwa` with native-feel mobile bottom navigation, edge-to-edge safe-area support, haptic feedback, Web Share, offline caching, and 1-tap install on Android/iOS/Desktop.
- **Native Android App** (`apps/android/`): Kotlin + Jetpack Compose + Material 3 (edge-to-edge, native Android `TextToSpeech` and `RecognizerIntent` voice input, local document RAG, persistent memory, wellbeing mood logging, and shared `/api/chat` backend).
- **Shared Config** (`shared/nova-config.json`): Shared personality tones, focus modes, conversation templates, quick replies, and achievements.

## Running the Web + Backend Server

```bash
npm install
npm run dev
```

Set `GEMINI_API_KEY` in the server environment only when you want cloud fallback/tools (see `.env.example`). Nova is local-first: chat prefers an on-device or local model, personal data remains on the device unless cloud sync is explicitly enabled, and document extraction/RAG run locally before any cloud fallback.

## Building the Native Android App

Open `apps/android/` in **Android Studio** (or build in an Android-runtime AI Studio workspace / CI with JDK 17+ & Android SDK 35):

```bash
cd apps/android
./gradlew assembleDebug
```

Point `NOVA_SERVER_URL` in `apps/android/app/build.gradle.kts` (or in the Android app's Settings tab) to your deployed Nova web server URL.

## Feature overview

**Shared backend** (`server.ts` + `server-agent.ts`):
- Streaming chat (SSE, token-by-token) over the Gemini Interactions API as the cloud fallback, with multi-round tool calling
- Agent tools: weather (open-meteo), reminders, recurring routines (fired server-side even with no client open), morning briefing, full-page web reading, image generation (Imagen), SMS/call drafting (deep links), calculator, memory capture, mood logging
- Opt-in cross-device sync (`/api/sync/pull|push`) — off by default; union-merge semantics when explicitly enabled
- Per-user JSON store under `data/`; notification outbox polled by clients

**Web client** (`src/`):
- Streaming bubbles, fork/pin conversations, per-chat instructions, markdown/PDF export, regenerate, file attachments, smart auto-titles
- PIN lock, AES-GCM encrypted backups (PBKDF2), usage insights, notification polling with browser notifications

**Android app** (`apps/android/`):
- Everything above plus: PIN lock, home-screen widget (latest reply preview), launcher shortcuts (new chat / voice), Android notifications for fired reminders, sms:/tel: intent deep links
- SQLCipher-encrypted Room/SQLite transactional local persistence for conversations, messages, memories, document annotations, wellbeing entries, legacy chat migration, and deletion tombstones; the database passphrase is random, Android Keystore-wrapped, and never stored as plaintext application data. Settings and small preferences remain in SharedPreferences. Keystore wrapping is device-bound, so portable recovery uses the encrypted backup flow rather than copying the database file.
- Settings → Encrypted backup exports a user-chosen-passphrase AES-GCM/PBKDF2 backup of the local relational snapshot and non-secret preferences. Restore validates the package, inserts missing rows without overwriting existing rows, refuses conflicting rows atomically, and keeps deletion tombstones. PIN hashes, sync credentials, downloaded models, and original PDF files are excluded; extracted document text and annotations are included. Cloud sync remains off after restore until the user explicitly re-enables and pairs it. Android OS Auto Backup is disabled so preferences, sync identifiers and device-bound key material are not silently copied to a provider-controlled backup service; the explicit encrypted backup is the supported recovery path.
- **On-device inference first** (LiteRT-LM): Settings → On-device inference → download the public Qwen2-VL 2B model. Prefer on-device / local AI is enabled by default for new installs. Replies generate entirely on the phone whenever the local path is available — free, offline, private. Cloud Gemini is only the fallback or the explicit path for cloud-only capabilities. First inference is slow while the engine warms up; GPU is used when available with CPU fallback.

### On-device model notes
- Models download once from HuggingFace (litert-community) into app-private storage (~1.7 GB — use Wi-Fi); downloads are cancellable, resumable, size-checked, and SHA-256-verified before use
- `apps/android/app/libs/litertlm.aar` is the LiteRT-LM runtime (Apache-2.0, from the flutter_edge_ai distribution)
- Offline replies use your assistant name + memory facts in the system prompt; vision input, web search, image generation, reminders/routines and deep thinking remain cloud-backed capabilities
