import 'package:flutter_tts/flutter_tts.dart';

/// On-device text-to-speech. Uses the platform TTS engine — no network,
/// no cost, works offline like the rest of the app.
class TtsService {
  TtsService._();

  static final instance = TtsService._();

  final FlutterTts _tts = FlutterTts();
  bool _initialized = false;

  final List<void Function()> _completionListeners = [];

  /// Registered listeners fire when an utterance finishes speaking.
  /// The continuous voice loop uses this to re-open the microphone.
  void addCompletionListener(void Function() listener) {
    _completionListeners.add(listener);
  }

  void removeCompletionListener(void Function() listener) {
    _completionListeners.remove(listener);
  }

  Future<void> _init() async {
    if (_initialized) return;
    await _tts.setSpeechRate(0.5);
    await _tts.setVolume(1.0);
    _tts.setCompletionHandler(() {
      for (final listener in List.of(_completionListeners)) {
        listener();
      }
    });
    _initialized = true;
  }

  /// Replies render as markdown; spoken aloud the markers are noise
  /// ("asterisk asterisk"), so reduce to plain text first.
  static String stripMarkdown(String input) => input
      .replaceAll(RegExp(r'```[\s\S]*?```'), ' code block ')
      .replaceAllMapped(RegExp(r'`([^`]*)`'), (m) => '${m[1]}')
      .replaceAllMapped(RegExp(r'\*\*([^*]*)\*\*'), (m) => '${m[1]}')
      .replaceAllMapped(RegExp(r'\*([^*]*)\*'), (m) => '${m[1]}')
      .replaceAll(RegExp(r'^#+\s*', multiLine: true), '')
      .replaceAll(RegExp(r'^\s*[-*]\s+', multiLine: true), '')
      .replaceAllMapped(
        RegExp(r'\[([^\]]*)\]\([^)]*\)'),
        (m) => '${m[1]}',
      );

  Future<void> speak(String text) async {
    final clean = stripMarkdown(text.trim());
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
