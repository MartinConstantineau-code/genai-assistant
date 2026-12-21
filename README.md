# GenAI Assistant

Local-first, cross-platform GenAI chat app. Android-first release target;
single Flutter codebase also builds for Linux, web, iOS, Windows, macOS.

## Design rules

- **On-device first** — Gemma runs on the phone via LiteRT
  ([flutter_gemma](https://pub.dev/packages/flutter_gemma)). Free, private,
  works offline.
- **Cloud Gemini is strictly opt-in** — the user's own API key, entered in
  Settings. Nothing leaves the device unless the cloud backend is selected.
- Everything must work free. Minimal dependencies, minimal technical debt,
  security first.

## Architecture

```
lib/
  core/inference/
    inference_service.dart       # backend abstraction (streaming contract)
    local_gemma_service.dart     # on-device Gemma (flutter_gemma)
    cloud_gemini_service.dart    # opt-in cloud fallback (user API key)
    mock_inference_service.dart  # deterministic backend for tests/dev
  features/
    chat/                        # chat screen, streaming controller, bubbles
    settings/                    # backend picker, tokens, persisted prefs
    models/message.dart
```

The chat feature depends only on the `InferenceService` contract, so backends
are swappable without touching UI.

## On-device model setup

Gemma `.task` bundles are hosted on HuggingFace behind the Gemma license:

1. Accept the license at https://huggingface.co/google/gemma-3n-E2B-it-litert-preview
2. Create a free read token at https://huggingface.co/settings/tokens
3. Paste it in the app's Settings screen — the model downloads once
   (~3 GB for the int4 E2B build) and runs offline afterwards.

## Development

```sh
flutter analyze
flutter test
flutter build apk --debug
```

Requires Flutter 3.50.x. Note: this Flutter version deprecates
`package:flutter/material.dart` — import `package:material_ui/material_ui.dart`
instead, and use `RadioGroup` rather than per-tile `groupValue`.
