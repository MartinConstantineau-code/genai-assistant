# GenAI Assistant

Local-first, cross-platform GenAI chat app. Android-first release target;
single Flutter codebase also builds for Linux, web, iOS, Windows, macOS.

## Design rules

- **On-device first** — Gemma runs on the phone via LiteRT
  ([flutter_edge_ai](https://pub.dev/packages/flutter_edge_ai)). Free, private,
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
    local_gemma_service.dart     # on-device Gemma (flutter_edge_ai)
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

The default model is **Qwen2.5-1.5B-Instruct** (q8, ~1.7 GB) from
litert-community — Apache-licensed, downloads anonymously, no token needed.
It downloads once on first use and runs offline afterwards.

Stronger **Gemma** `.task` bundles are gated behind the Gemma license. To use
one: accept the license on HuggingFace, create a free read token, paste it in
Settings along with the model URL.

## Development

```sh
flutter analyze
flutter test
flutter build apk --debug
```

Requires Flutter 3.50.x. Note: this Flutter version deprecates
`package:flutter/material.dart` — import `package:material_ui/material_ui.dart`
instead, and use `RadioGroup` rather than per-tile `groupValue`.
