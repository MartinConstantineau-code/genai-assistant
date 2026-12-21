import 'package:flutter_gemma/flutter_gemma.dart';

import '../../features/models/message.dart' as app;
import 'inference_service.dart';

/// On-device inference using flutter_gemma (LiteRT / MediaPipe GenAI).
///
/// The model file (a `.task` or litert bundle) is downloaded once from
/// HuggingFace — Gemma models there require accepting the license and a
/// free HF token, entered in Settings. After that everything runs offline.
/// Despite the name, this backend is model-agnostic: Gemma, Qwen, Phi and
/// Llama `.task`/`.litertlm` bundles all run through the same plugin.
class LocalGemmaService implements InferenceService {
  LocalGemmaService({required this.modelUrl, this.huggingFaceToken});

  /// Default: Qwen2.5-1.5B-Instruct q8 — Apache-licensed, downloads
  /// anonymously from litert-community (no HuggingFace token needed).
  static const defaultModelUrl =
      'https://huggingface.co/litert-community/Qwen2.5-1.5B-Instruct/resolve/main/Qwen2.5-1.5B-Instruct_multi-prefill-seq_q8_ekv4096.task';

  final String modelUrl;
  final String? huggingFaceToken;

  InferenceModel? _model;
  InferenceChat? _chat;

  @override
  String get name => 'gemma-on-device';

  @override
  Future<bool> isReady() async => _chat != null;

  @override
  Future<void> initialize({void Function(int progress)? onProgress}) async {
    if (_chat != null) return;
    var builder = FlutterGemma.installModel(modelType: ModelType.qwen)
        .fromNetwork(modelUrl, token: huggingFaceToken);
    if (onProgress != null) builder = builder.withProgress(onProgress);
    await builder.install();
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
      throw StateError(
        'Model not initialized — download it from Settings first.',
      );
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
