enum MessageRole { user, assistant, system }

class ChatMessage {
  ChatMessage({
    required this.id,
    required this.role,
    required this.text,
    required this.createdAt,
    this.isStreaming = false,
    this.imagePath,
    this.sources = const [],
  });

  final String id;
  final MessageRole role;
  final String text;
  final DateTime createdAt;
  final bool isStreaming;
  final String? imagePath;

  /// Document names whose excerpts informed this answer (RAG citations).
  final List<String> sources;

  ChatMessage copyWith({
    String? text,
    bool? isStreaming,
    List<String>? sources,
  }) =>
      ChatMessage(
        id: id,
        role: role,
        text: text ?? this.text,
        createdAt: createdAt,
        isStreaming: isStreaming ?? this.isStreaming,
        imagePath: imagePath,
        sources: sources ?? this.sources,
      );
}
