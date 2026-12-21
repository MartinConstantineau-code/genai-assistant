import 'package:flutter/foundation.dart';

import '../../core/inference/inference_service.dart';
import '../models/message.dart';

class ChatController extends ChangeNotifier {
  ChatController(this._inference);

  final InferenceService _inference;

  final List<ChatMessage> messages = [];
  bool generating = false;
  String? error;
  int _counter = 0;

  Future<void> disposeService() => _inference.dispose();

  Future<void> send(String prompt) async {
    final trimmed = prompt.trim();
    if (trimmed.isEmpty || generating) return;

    error = null;
    if (!await _inference.isReady()) {
      try {
        await _inference.initialize();
      } catch (e) {
        error = 'Backend setup failed: $e';
        notifyListeners();
        return;
      }
    }
    generating = true;
    messages.add(ChatMessage(
      id: 'u${_counter++}',
      role: MessageRole.user,
      text: trimmed,
      createdAt: DateTime.now(),
    ));
    final pending = ChatMessage(
      id: 'a${_counter++}',
      role: MessageRole.assistant,
      text: '',
      createdAt: DateTime.now(),
      isStreaming: true,
    );
    messages.add(pending);
    notifyListeners();

    final buffer = StringBuffer();
    try {
      await for (final token in _inference.generate(
        List.unmodifiable(messages),
        trimmed,
      )) {
        buffer.write(token);
        final i = messages.indexWhere((m) => m.id == pending.id);
        if (i >= 0) {
          messages[i] = messages[i].copyWith(text: buffer.toString());
          notifyListeners();
        }
      }
    } catch (e) {
      error = 'Inference failed: $e';
    } finally {
      final i = messages.indexWhere((m) => m.id == pending.id);
      if (i >= 0) {
        messages[i] = messages[i].copyWith(isStreaming: false);
      }
      generating = false;
      notifyListeners();
    }
  }

  void dismissError() {
    error = null;
    notifyListeners();
  }

  void clear() {
    messages.clear();
    error = null;
    notifyListeners();
  }
}
