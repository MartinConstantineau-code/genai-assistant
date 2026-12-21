import '../../features/models/message.dart';

/// Abstraction over inference backends.
///
/// The app is local-first: [LocalGemmaService] runs Gemma on-device via
/// LiteRT so the core experience is free and private. [CloudGeminiService]
/// is an opt-in fallback for heavier queries. [MockInferenceService] keeps
/// development and widget tests fast.
abstract class InferenceService {
  String get name;

  /// Whether the backend is ready to serve requests (e.g. model downloaded).
  Future<bool> isReady();

  /// Prepare the backend (download/load model, validate keys).
  Future<void> initialize();

  /// Stream tokens for a single turn given the conversation so far.
  Stream<String> generate(List<ChatMessage> history, String prompt);

  Future<void> dispose();
}
