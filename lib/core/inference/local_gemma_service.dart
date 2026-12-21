import 'package:flutter_gemma/flutter_gemma.dart';

import '../../features/models/message.dart' as app;
import 'inference_service.dart';

/// On-device inference using flutter_gemma (LiteRT / MediaPipe GenAI).
///
/// The model file (a `.task` or litert bundle) is downloaded once from
/// HuggingFace — Gemma models there require accepting the license and a
/// free HF token, entered in Settings. After that everything runs offline.
class LocalGemmaService implements InferenceService {
  LocalGemmaService({
    required this.modelUrl,
    this.huggingFaceToken,
  });

  /// Default: Gemma 3n E2B instruction-tuned, int4 — fits phones with 4GB+ RAM.
  static const defaultModelUrl =
      'https://huggingface.co/google/gemma-3n-E2B-it-litert-preview/resolve/main/gemma-3n-e2b-it-int4.task';

  final String modelUrl;
  final String? huggingFaceToken;

  InferenceModel? _model;
  InferenceChat? _chat;

  @override
  String get name => 'gemma-on-device';

  @override
  Future<bool> isReady() async => _chat != null;

  @override
  Future<void> initialize() async {
    if (_chat != null) return;
    await FlutterGemma.installModel(modelType: ModelType.gemmaIt)
        .fromNetwork(modelUrl, token: huggingFaceToken)
        .install();
    _model = await FlutterGemma.getActiveModel(maxTokens: 2048);
    _chat = await _model!.createChat(
      temperature: 0.8,
      topK: 40,
      topP: 0.95,
      tokenBuffer: 256,
    );
  }

  @override
  Stream<String> generate(List<app.ChatMessage> history, String prompt) async* {
    final chat = _chat;
    if (chat == null) {
      throw StateError('Model not initialized — download it from Settings first.');
    }
    await chat.addQuery(Message.text(text: prompt));
    await for (final response in chat.generateChatResponseAsync()) {
      if (response is TextResponse) {
        yield response.token;
      }
    }
  }

  @override
  Future<void> dispose() async {
    _chat = null;
    await _model?.close();
    _model = null;
  }
}
