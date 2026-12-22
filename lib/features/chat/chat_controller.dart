import 'dart:io';

import 'package:flutter/foundation.dart';

import '../../core/inference/inference_service.dart';
import '../models/message.dart';
import 'history_store.dart';

class ChatController extends ChangeNotifier {
  ChatController(this._inference);

  final InferenceService _inference;

  final List<ChatMessage> messages = [];
  bool generating = false;
  int? downloadProgress;
  String? error;
  int _counter = 0;

  Future<void> loadHistory() async {
    final stored = await HistoryStore.instance.load();
    if (stored.isEmpty) return;
    messages.addAll(stored);
    _counter = stored.length;
    notifyListeners();
  }

  void _persist(ChatMessage m) {
    HistoryStore.instance.upsert(m, messages.indexWhere((x) => x.id == m.id));
  }

  /// Called once when an assistant reply finishes streaming.
  void Function(String text)? onReplyComplete;

  Future<void> disposeService() => _inference.dispose();

  Future<void> send(String prompt, {String? imagePath}) async {
    final trimmed = prompt.trim();
    if ((trimmed.isEmpty && imagePath == null) || generating) return;

    error = null;
    generating = true;
    messages.add(
      ChatMessage(
        id: 'u${_counter++}',
        role: MessageRole.user,
        text: trimmed,
        createdAt: DateTime.now(),
        imagePath: imagePath,
      ),
    );
    final pending = ChatMessage(
      id: 'a${_counter++}',
      role: MessageRole.assistant,
      text: '',
      createdAt: DateTime.now(),
      isStreaming: true,
    );
    messages.add(pending);
    _persist(messages[messages.length - 2]);
    notifyListeners();

    if (!await _inference.isReady()) {
      try {
        await _inference.initialize(
          onProgress: (p) {
            downloadProgress = p;
            notifyListeners();
          },
        );
      } catch (e) {
        error = 'Backend setup failed: $e';
        messages.removeWhere((m) => m.id == pending.id);
        HistoryStore.instance.delete(pending.id);
        generating = false;
        downloadProgress = null;
        notifyListeners();
        return;
      }
    }
    downloadProgress = null;

    final buffer = StringBuffer();
    try {
      final imageBytes = imagePath != null
          ? await File(imagePath).readAsBytes()
          : null;
      await for (final token in _inference.generate(
        List.unmodifiable(messages),
        trimmed,
        imageBytes: imageBytes,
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
        _persist(messages[i]);
        if (messages[i].text.isNotEmpty) {
          onReplyComplete?.call(messages[i].text);
        }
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
    HistoryStore.instance.clear();
    notifyListeners();
  }
}
