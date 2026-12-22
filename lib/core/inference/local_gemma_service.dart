import 'dart:typed_data';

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

  /// Default: Qwen2-VL-2B — vision + text, downloads anonymously from
  /// litert-community (no HuggingFace token needed). One model covers
  /// both plain chat and image input.
  static const defaultModelUrl =
      'https://huggingface.co/litert-community/Qwen2-VL-2B/resolve/main/Qwen2-VL-2B.litertlm';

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
    final fileType = modelUrl.endsWith('.litertlm')
        ? ModelFileType.litertlm
        : ModelFileType.task;
    var builder = FlutterGemma.installModel(
      modelType: ModelType.qwen,
      fileType: fileType,
    ).fromNetwork(modelUrl, token: huggingFaceToken);
    if (onProgress != null) builder = builder.withProgress(onProgress);
    await builder.install();
    _model = await FlutterGemma.getActiveModel(
      maxTokens: 2048,
      // LiteRT-LM (.litertlm) weight offsets are only supported on GPU;
      // .task models run fine on CPU but also benefit.
      preferredBackend: modelUrl.endsWith('.litertlm')
          ? PreferredBackend.gpu
          : null,
    );
    _chat = await _model!.createChat(
      temperature: 0.8,
      topK: 40,
      topP: 0.95,
      tokenBuffer: 256,
      supportImage: true,
    );
  }

  @override
  Stream<String> generate(
    List<app.ChatMessage> history,
    String prompt, {
    Uint8List? imageBytes,
  }) async* {
    final chat = _chat;
    if (chat == null) {
      throw StateError(
        'Model not initialized — download it from Settings first.',
      );
    }
    await chat.addQuery(
      imageBytes != null
          ? Message.withImage(
              text: prompt,
              imageBytes: imageBytes,
              isUser: true,
            )
          : Message.text(text: prompt, isUser: true),
    );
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
