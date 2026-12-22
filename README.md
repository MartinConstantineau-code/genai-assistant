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

Set `GEMINI_API_KEY` in the server environment (see `.env.example`).

## Building the Native Android App

Open `apps/android/` in **Android Studio** (or build in an Android-runtime AI Studio workspace / CI with JDK 17+ & Android SDK 35):

```bash
cd apps/android
./gradlew assembleDebug
```

Point `NOVA_SERVER_URL` in `apps/android/app/build.gradle.kts` (or in the Android app's Settings tab) to your deployed Nova web server URL.
