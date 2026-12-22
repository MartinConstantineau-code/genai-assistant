import 'package:flutter_tts/flutter_tts.dart';

/// On-device text-to-speech. Uses the platform TTS engine — no network,
/// no cost, works offline like the rest of the app.
class TtsService {
  TtsService._();

  static final instance = TtsService._();

  final FlutterTts _tts = FlutterTts();
  bool _initialized = false;

  Future<void> _init() async {
    if (_initialized) return;
    await _tts.setSpeechRate(0.5);
    await _tts.setVolume(1.0);
    _initialized = true;
  }

  Future<void> speak(String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return;
    await _init();
    await _tts.stop();
    await _tts.speak(clean);
  }

  Future<void> stop() async {
    if (!_initialized) return;
    await _tts.stop();
  }
}
