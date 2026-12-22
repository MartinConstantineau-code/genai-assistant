import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../core/inference/inference_service.dart';
import '../models/message.dart';
import '../../core/rag/rag_service.dart';
import 'history_store.dart';

class ChatController extends ChangeNotifier {
  ChatController(this._inference);

  static const _kActiveConversation = 'active_conversation';

  final InferenceService _inference;

  final List<ChatMessage> messages = [];
  List<ConversationMeta> conversations = [];
  String conversationId = '';
  String conversationTitle = 'New conversation';
  bool generating = false;
  int? downloadProgress;
  String? error;
  int _counter = 0;

  /// Called once when an assistant reply finishes streaming.
  void Function(String text)? onReplyComplete;

  Future<void> disposeService() => _inference.dispose();

  Future<void> loadHistory() async {
    conversations = await HistoryStore.instance.loadConversations();
    final prefs = await SharedPreferences.getInstance();
    var active = prefs.getString(_kActiveConversation) ?? '';
    if (active.isEmpty && conversations.isNotEmpty) {
      active = conversations.first.id;
    }
    if (active.isEmpty) {
      await newConversation(notify: false);
    } else {
      await switchTo(active, notify: false);
    }
    notifyListeners();
  }

  Future<void> newConversation({bool notify = true}) async {
    await _inference.resetContext();
    conversationId = 'conv_${DateTime.now().millisecondsSinceEpoch}';
    conversationTitle = 'New conversation';
    messages.clear();
    error = null;
    _counter = 0;
    await HistoryStore.instance.upsertConversation(
      conversationId,
      conversationTitle,
    );
    conversations = await HistoryStore.instance.loadConversations();
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kActiveConversation, conversationId);
    if (notify) notifyListeners();
  }

  Future<void> switchTo(String id, {bool notify = true}) async {
    await _inference.resetContext();
    conversationId = id;
    messages
      ..clear()
      ..addAll(await HistoryStore.instance.load(id));
    _counter = messages.length;
    error = null;
    final meta = conversations.where((c) => c.id == id);
    conversationTitle = meta.isEmpty ? 'Conversation' : meta.first.title;
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_kActiveConversation, id);
    if (notify) notifyListeners();
  }

  Future<void> deleteConversation(String id) async {
    await HistoryStore.instance.deleteConversation(id);
    conversations = await HistoryStore.instance.loadConversations();
    if (id == conversationId) {
      if (conversations.isNotEmpty) {
        await switchTo(conversations.first.id);
      } else {
        await newConversation();
      }
      return;
    }
    notifyListeners();
  }

  void _persist(ChatMessage m) {
    HistoryStore.instance.upsert(
      m,
      conversationId,
      messages.indexWhere((x) => x.id == m.id),
    );
    HistoryStore.instance.touchConversation(conversationId);
  }

  Future<void> send(String prompt, {String? imagePath}) async {
    final trimmed = prompt.trim();
    if ((trimmed.isEmpty && imagePath == null) || generating) return;

    error = null;
    generating = true;
    messages.add(
      ChatMessage(
        id: '${conversationId}_u${_counter++}',
        role: MessageRole.user,
        text: trimmed,
        createdAt: DateTime.now(),
        imagePath: imagePath,
      ),
    );
    final pending = ChatMessage(
      id: '${conversationId}_a${_counter++}',
      role: MessageRole.assistant,
      text: '',
      createdAt: DateTime.now(),
      isStreaming: true,
    );
    messages.add(pending);
    _persist(messages[messages.length - 2]);
    const genericTitles = {'New conversation', 'Conversation'};
    if (genericTitles.contains(conversationTitle) && trimmed.isNotEmpty) {
      conversationTitle = trimmed.length > 40
          ? '${trimmed.substring(0, 40)}…'
          : trimmed;
      HistoryStore.instance.upsertConversation(
        conversationId,
        conversationTitle,
      );
      conversations = await HistoryStore.instance.loadConversations();
    }
    notifyListeners();

    // RAG: ground the reply in imported documents when relevant chunks exist.
    // The user-visible message stays clean; the model sees context + question.
    var effectivePrompt = trimmed;
    var sources = <String>[];
    if (RagService.instance.isReady) {
      final hits = await RagService.instance.retrieve(trimmed);
      if (hits.isNotEmpty) {
        sources = {
          for (final h in hits)
            if (h.document.isNotEmpty) h.document,
        }.toList(growable: false);
        final excerpts = [
          for (final h in hits)
            h.document.isNotEmpty
                ? '[From ${h.document}]\n${h.content}'
                : h.content,
        ];
        effectivePrompt =
            'Use the following document excerpts to answer, and mention '
            'which document the information comes from.\n\n'
            '---\n${excerpts.join('\n---\n')}\n---\n\n'
            'Question: $trimmed';
      }
    }

    if (!await _inference.isReady()) {
      // Progress events can outlive initialization (the download stream
      // delivers trailing updates after install() has returned) — without
      // this guard the banner sticks at 100% for the rest of the session.
      var initializing = true;
      try {
        await _inference.initialize(
          onProgress: (p) {
            if (!initializing) return;
            downloadProgress = p;
            notifyListeners();
          },
        );
      } catch (e) {
        initializing = false;
        error = 'Backend setup failed: $e';
        messages.removeWhere((m) => m.id == pending.id);
        HistoryStore.instance.delete(pending.id);
        generating = false;
        downloadProgress = null;
        notifyListeners();
        return;
      }
      initializing = false;
    }
    downloadProgress = null;

    final buffer = StringBuffer();
    try {
      final imageBytes = imagePath != null
          ? await File(imagePath).readAsBytes()
          : null;
      await for (final token in _inference.generate(
        List.unmodifiable(messages),
        effectivePrompt,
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
        messages[i] = messages[i]
            .copyWith(isStreaming: false, sources: sources);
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
}
