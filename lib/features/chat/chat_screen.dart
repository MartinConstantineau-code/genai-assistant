import 'dart:io';

import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

import '../../core/tts/tts_service.dart';

import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:speech_to_text/speech_to_text.dart';

import '../models/message.dart';
import '../documents/documents_screen.dart';
import 'chat_controller.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({
    super.key,
    required this.controller,
    this.onOpenSettings,
    this.speakReplies = true,
    this.onToggleSpeak,
  });

  final ChatController controller;
  final void Function(BuildContext context)? onOpenSettings;
  final bool speakReplies;
  final ValueChanged<bool>? onToggleSpeak;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _input = TextEditingController();
  final _scroll = ScrollController();
  final _picker = ImagePicker();
  XFile? _pendingImage;

  Future<void> _pickImage() async {
    final picked = await _picker.pickImage(
      source: ImageSource.gallery,
      maxWidth: 1024,
      maxHeight: 1024,
    );
    if (picked != null) setState(() => _pendingImage = picked);
  }

  @override
  void dispose() {
    _input.dispose();
    _scroll.dispose();
    super.dispose();
  }

  void _send() async {
    final text = _input.text;
    final image = _pendingImage;
    _input.clear();
    setState(() => _pendingImage = null);
    String? imagePath;
    if (image != null) {
      // Copy out of the picker cache (OS may clean it) so history keeps it.
      final dir = await getApplicationDocumentsDirectory();
      final images = Directory('${dir.path}/images')..createSync();
      imagePath =
          '${images.path}/img_${DateTime.now().millisecondsSinceEpoch}.jpg';
      await File(image.path).copy(imagePath);
    }
    widget.controller.send(text, imagePath: imagePath);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (_scroll.hasClients) {
        _scroll.jumpTo(_scroll.position.maxScrollExtent);
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: AnimatedBuilder(
          animation: widget.controller,
          builder: (context, _) =>
              Text(widget.controller.conversationTitle),
        ),
        actions: [
          IconButton(
            icon: Icon(
              widget.speakReplies ? Icons.volume_up : Icons.volume_off,
            ),
            tooltip: widget.speakReplies ? 'Mute replies' : 'Speak replies',
            onPressed: () => widget.onToggleSpeak?.call(!widget.speakReplies),
          ),
          if (widget.onOpenSettings != null)
            IconButton(
              icon: const Icon(Icons.settings_outlined),
              tooltip: 'Settings',
              onPressed: () => widget.onOpenSettings?.call(context),
            ),
          IconButton(
            icon: const Icon(Icons.edit_outlined),
            tooltip: 'New conversation',
            onPressed: widget.controller.newConversation,
          ),
        ],
      ),
      drawer: Drawer(
        child: SafeArea(
          child: AnimatedBuilder(
            animation: widget.controller,
            builder: (context, _) {
              final convs = widget.controller.conversations;
              return ListView(
                children: [
                  const ListTile(
                    title: Text(
                      'Conversations',
                      style: TextStyle(fontWeight: FontWeight.bold),
                    ),
                  ),
                  const Divider(),
                  for (final c in convs)
                    ListTile(
                      title: Text(
                        c.title,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      selected: c.id == widget.controller.conversationId,
                      trailing: IconButton(
                        icon: const Icon(Icons.delete_outline, size: 20),
                        onPressed: () =>
                            widget.controller.deleteConversation(c.id),
                      ),
                      onTap: () {
                        widget.controller.switchTo(c.id);
                        Navigator.of(context).pop();
                      },
                    ),
                  const Divider(),
                  ListTile(
                    leading: const Icon(Icons.description_outlined),
                    title: const Text('Documents'),
                    onTap: () {
                      Navigator.of(context).pop();
                      Navigator.of(context).push(
                        MaterialPageRoute<void>(
                          builder: (_) => const DocumentsScreen(),
                        ),
                      );
                    },
                  ),
                ],
              );
            },
          ),
        ),
      ),
      body: SafeArea(
        child: AnimatedBuilder(
          animation: widget.controller,
          builder: (context, _) {
            return Column(
              children: [
                if (widget.controller.downloadProgress != null)
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'Downloading on-device model — ${widget.controller.downloadProgress}% (first use only)',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                        const SizedBox(height: 6),
                        LinearProgressIndicator(
                          value: widget.controller.downloadProgress! / 100,
                        ),
                      ],
                    ),
                  ),
                if (widget.controller.error != null)
                  MaterialBanner(
                    content: Text(
                      widget.controller.error!,
                      maxLines: 6,
                      overflow: TextOverflow.ellipsis,
                    ),
                    actions: [
                      TextButton(
                        onPressed: widget.controller.dismissError,
                        child: const Text('Dismiss'),
                      ),
                    ],
                  ),
                Expanded(
                  child: widget.controller.messages.isEmpty
                      ? const Center(
                          child: Text('Ask anything — runs on-device.'),
                        )
                      : ListView.builder(
                          controller: _scroll,
                          padding: const EdgeInsets.all(12),
                          itemCount: widget.controller.messages.length,
                          itemBuilder: (context, i) =>
                              _MessageBubble(widget.controller.messages[i]),
                        ),
                ),
                _Composer(
                  controller: _input,
                  enabled: !widget.controller.generating,
                  onSend: _send,
                  pendingImage: _pendingImage,
                  onPickImage: _pickImage,
                  onClearImage: () => setState(() => _pendingImage = null),
                ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble(this.message);

  final ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final isUser = message.role == MessageRole.user;
    final colors = Theme.of(context).colorScheme;
    final bubble = Container(
      margin: const EdgeInsets.symmetric(vertical: 4),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      constraints: BoxConstraints(
        maxWidth: MediaQuery.of(context).size.width * 0.8,
      ),
      decoration: BoxDecoration(
        color: isUser
            ? colors.primaryContainer
            : colors.surfaceContainerHighest,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        mainAxisSize: MainAxisSize.min,
        children: [
          if (message.imagePath != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: ClipRRect(
                borderRadius: BorderRadius.circular(8),
                child: Image.file(
                  File(message.imagePath!),
                  height: 160,
                  fit: BoxFit.cover,
                ),
              ),
            ),
          if (!isUser && !message.isStreaming && message.text.isNotEmpty)
            MarkdownBody(
              data: message.text,
              selectable: true,
              styleSheet: MarkdownStyleSheet(
                code: TextStyle(
                  fontFamily: 'monospace',
                  fontSize: 13,
                  backgroundColor: colors.surface,
                ),
                codeblockDecoration: BoxDecoration(
                  color: colors.surface,
                  borderRadius: BorderRadius.circular(8),
                ),
              ),
            )
          else
            Text(
              message.isStreaming && message.text.isEmpty ? '…' : message.text,
            ),
          if (!isUser && message.sources.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                'Sources: ${message.sources.join(', ')}',
                style: TextStyle(
                  fontSize: 11,
                  fontStyle: FontStyle.italic,
                  color: colors.onSurfaceVariant,
                ),
              ),
            ),
        ],
      ),
    );
    if (isUser || message.isStreaming || message.text.isEmpty) {
      return Align(
        alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
        child: bubble,
      );
    }
    return Align(
      alignment: Alignment.centerLeft,
      child: GestureDetector(
        onTap: () => TtsService.instance.speak(message.text),
        child: bubble,
      ),
    );
  }
}

class _Composer extends StatefulWidget {
  const _Composer({
    required this.controller,
    required this.enabled,
    required this.onSend,
    this.pendingImage,
    this.onPickImage,
    this.onClearImage,
  });

  final TextEditingController controller;
  final bool enabled;
  final VoidCallback onSend;
  final XFile? pendingImage;
  final VoidCallback? onPickImage;
  final VoidCallback? onClearImage;

  @override
  State<_Composer> createState() => _ComposerState();
}

class _ComposerState extends State<_Composer> {
  final _speech = SpeechToText();
  bool _listening = false;
  bool _speechAvailable = false;

  Future<void> _toggleListening() async {
    if (_listening) {
      await _speech.stop();
      setState(() => _listening = false);
      return;
    }
    _speechAvailable = await _speech.initialize();
    if (!_speechAvailable) return;
    setState(() => _listening = true);
    _speech.statusListener = (status) {
      if (status == 'notListening' && _listening) {
        setState(() => _listening = false);
      }
    };
    await _speech.listen(
      onResult: (result) {
        widget.controller.text = result.recognizedWords;
        widget.controller.selection = TextSelection.collapsed(
          offset: widget.controller.text.length,
        );
        // Voice loop: a finished utterance sends itself, and the reply is
        // spoken back (when speak-replies is on) — full hands-free turn.
        if (result.finalResult) {
          setState(() => _listening = false);
          if (result.recognizedWords.trim().isNotEmpty) {
            widget.onSend();
          }
        }
      },
    );
  }

  @override
  void dispose() {
    _speech.stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final image = widget.pendingImage;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
      child: Column(
        children: [
          if (image != null)
            Align(
              alignment: Alignment.centerLeft,
              child: Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Stack(
                  children: [
                    ClipRRect(
                      borderRadius: BorderRadius.circular(8),
                      child: Image.file(
                        File(image.path),
                        height: 72,
                        width: 72,
                        fit: BoxFit.cover,
                      ),
                    ),
                    Positioned(
                      top: 0,
                      right: 0,
                      child: GestureDetector(
                        onTap: widget.onClearImage,
                        child: const Icon(Icons.cancel, size: 20),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          Row(
            children: [
              IconButton(
                onPressed: widget.enabled ? widget.onPickImage : null,
                icon: const Icon(Icons.image_outlined),
                tooltip: 'Attach image',
              ),
              Expanded(
                child: TextField(
                  controller: widget.controller,
                  enabled: widget.enabled,
                  textInputAction: TextInputAction.send,
                  onSubmitted: (_) => widget.onSend(),
                  decoration: InputDecoration(
                    hintText: _listening ? 'Listening…' : 'Message',
                    border: const OutlineInputBorder(),
                    isDense: true,
                  ),
                ),
              ),
              const SizedBox(width: 8),
              IconButton(
                onPressed: widget.enabled ? _toggleListening : null,
                icon: Icon(_listening ? Icons.mic : Icons.mic_none),
                color: _listening ? Theme.of(context).colorScheme.error : null,
                tooltip: _listening ? 'Stop listening' : 'Voice input',
              ),
              IconButton.filled(
                onPressed: widget.enabled ? widget.onSend : null,
                icon: const Icon(Icons.send),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
