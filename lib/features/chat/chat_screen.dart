import 'dart:io';

import 'package:shared_preferences/shared_preferences.dart';

import '../../core/imagegen/image_gen_service.dart';
import '../../core/quickreplies/quick_replies.dart';

import 'package:image_picker/image_picker.dart';
import 'package:path_provider/path_provider.dart';

import '../../core/tts/tts_service.dart';

import 'package:flutter/services.dart';
import 'package:flutter_markdown_plus/flutter_markdown_plus.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../media/media_screen.dart';
import '../notifications/notification_inbox_screen.dart';
import 'history_store.dart';
import '../search/search_screen.dart';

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
    HapticFeedback.lightImpact();
    final text = _input.text;
    final image = _pendingImage;
    if (widget.controller.generating) return; // keep input for later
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

  List<Widget> _groupedConversationTiles(
    List<ConversationMeta> convs,
    bool inDrawer,
  ) {
    Widget tile(ConversationMeta c) => ListTile(
      dense: true,
      leading: c.pinned ? const Icon(Icons.push_pin, size: 16) : null,
      title: Text(c.title, maxLines: 1, overflow: TextOverflow.ellipsis),
      selected: c.id == widget.controller.conversationId,
      trailing: IconButton(
        icon: const Icon(Icons.delete_outline, size: 20),
        onPressed: () => widget.controller.deleteConversation(c.id),
      ),
      onTap: () {
        widget.controller.switchTo(c.id);
        if (inDrawer) Navigator.of(context).pop();
      },
      onLongPress: () => _conversationActions(context, c),
    );

    final tiles = <Widget>[];
    final pinned = convs.where((c) => c.pinned).toList();
    final unpinned = convs.where((c) => !c.pinned).toList();
    final folders = <String>{};
    for (final c in unpinned) {
      if ((c.folder ?? '').isNotEmpty) folders.add(c.folder!);
    }
    final sortedFolders = folders.toList()..sort();
    for (final c in pinned) {
      tiles.add(tile(c));
    }
    for (final f in sortedFolders) {
      tiles.add(
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 2),
          child: Text(
            f,
            style: TextStyle(
              fontSize: 12,
              fontWeight: FontWeight.bold,
              color: Theme.of(context).colorScheme.primary,
            ),
          ),
        ),
      );
      for (final c in unpinned.where((c) => c.folder == f)) {
        tiles.add(tile(c));
      }
    }
    for (final c in unpinned.where((c) => (c.folder ?? '').isEmpty)) {
      tiles.add(tile(c));
    }
    return tiles;
  }

  void _conversationActions(BuildContext context, ConversationMeta c) {
    showModalBottomSheet<void>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: Icon(
                c.pinned ? Icons.push_pin_outlined : Icons.push_pin,
              ),
              title: Text(c.pinned ? 'Unpin' : 'Pin to top'),
              onTap: () {
                Navigator.pop(sheetContext);
                widget.controller.setPinned(c.id, !c.pinned);
              },
            ),
            ListTile(
              leading: const Icon(Icons.edit_outlined),
              title: const Text('Rename'),
              onTap: () async {
                Navigator.pop(sheetContext);
                final controller = TextEditingController(text: c.title);
                final name = await showDialog<String>(
                  context: context,
                  builder: (dialogContext) => AlertDialog(
                    title: const Text('Rename conversation'),
                    content: TextField(
                      controller: controller,
                      autofocus: true,
                      decoration: const InputDecoration(
                        border: OutlineInputBorder(),
                      ),
                      onSubmitted: (v) => Navigator.pop(dialogContext, v),
                    ),
                    actions: [
                      TextButton(
                        onPressed: () => Navigator.pop(dialogContext),
                        child: const Text('Cancel'),
                      ),
                      FilledButton(
                        onPressed: () =>
                            Navigator.pop(dialogContext, controller.text),
                        child: const Text('Rename'),
                      ),
                    ],
                  ),
                );
                if (name != null) {
                  await widget.controller.renameConversation(c.id, name);
                }
                controller.dispose();
              },
            ),
            ListTile(
              leading: const Icon(Icons.folder_outlined),
              title: Text(
                (c.folder ?? '').isEmpty ? 'Move to folder' : 'Change folder',
              ),
              subtitle: (c.folder ?? '').isEmpty ? null : Text(c.folder!),
              onTap: () async {
                Navigator.pop(sheetContext);
                await _pickFolder(c);
              },
            ),
          ],
        ),
      ),
    );
  }

  Future<void> _pickFolder(ConversationMeta c) async {
    final existing = <String>{};
    for (final other in widget.controller.conversations) {
      if ((other.folder ?? '').isNotEmpty) existing.add(other.folder!);
    }
    final names = existing.toList()..sort();
    final customController = TextEditingController();
    final result = await showDialog<String>(
      context: context,
      builder: (dialogContext) => SimpleDialog(
        title: const Text('Move to folder'),
        children: [
          for (final f in names)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, f),
              child: Text(f),
            ),
          if ((c.folder ?? '').isNotEmpty)
            SimpleDialogOption(
              onPressed: () => Navigator.pop(dialogContext, ''),
              child: const Text('Remove from folder'),
            ),
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 8, 24, 4),
            child: TextField(
              controller: customController,
              decoration: const InputDecoration(
                labelText: 'New folder',
                border: OutlineInputBorder(),
              ),
              onSubmitted: (v) => Navigator.pop(dialogContext, v.trim()),
            ),
          ),
        ],
      ),
    );
    if (result != null) {
      await widget.controller.setFolder(c.id, result.isEmpty ? null : result);
    }
    customController.dispose();
  }

  /// Conversation list shared by the narrow-screen drawer and the
  /// wide-screen permanent side panel.
  Widget _conversationPanel({required bool inDrawer}) {
    return SafeArea(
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
              // Ordering: pinned first, then folder groups (alphabetical),
              // then unfiled — each sorted by recency from the store.
              ..._groupedConversationTiles(convs, inDrawer),
              const Divider(),
              ListTile(
                leading: const Icon(Icons.notifications_outlined),
                title: const Text('Notifications'),
                onTap: () {
                  if (inDrawer) Navigator.of(context).pop();
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const NotificationInboxScreen(),
                    ),
                  );
                },
              ),
              ListTile(
                leading: const Icon(Icons.photo_library_outlined),
                title: const Text('Media'),
                onTap: () {
                  if (inDrawer) Navigator.of(context).pop();
                  Navigator.of(context).push(
                    MaterialPageRoute<void>(
                      builder: (_) => const MediaScreen(),
                    ),
                  );
                },
              ),
              ListTile(
                leading: const Icon(Icons.description_outlined),
                title: const Text('Documents'),
                onTap: () {
                  if (inDrawer) Navigator.of(context).pop();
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
    );
  }

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        // Tablets/foldables: permanent two-pane layout — conversation
        // list always visible, chat content width-capped for readable
        // line lengths. Phones keep the classic drawer.
        final wide = constraints.maxWidth >= 700;
        return Scaffold(
          appBar: AppBar(
            automaticallyImplyLeading: !wide,
            title: AnimatedBuilder(
              animation: widget.controller,
              builder: (context, _) =>
                  Text(widget.controller.conversationTitle),
            ),
            actions: [
              IconButton(
                icon: const Icon(Icons.search),
                tooltip: 'Search conversations',
                onPressed: () async {
                  final id = await Navigator.of(context).push<String>(
                    MaterialPageRoute<String>(
                      builder: (_) => const SearchScreen(),
                    ),
                  );
                  if (id != null && id.isNotEmpty) {
                    await widget.controller.switchTo(id);
                  }
                },
              ),
              PopupMenuButton<String>(
                icon: const Icon(Icons.more_vert),
                onSelected: (v) {
                  if (v == 'export') {
                    SharePlus.instance.share(
                      ShareParams(
                        text: widget.controller.transcript(),
                        subject: widget.controller.conversationTitle,
                      ),
                    );
                  } else if (v == 'copy') {
                    Clipboard.setData(
                      ClipboardData(text: widget.controller.transcript()),
                    );
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(content: Text('Conversation copied')),
                    );
                  } else if (v == 'photos') {
                    Navigator.of(context).push(
                      MaterialPageRoute<void>(
                        builder: (_) => MediaScreen(
                          conversationId: widget.controller.conversationId,
                        ),
                      ),
                    );
                  }
                },
                itemBuilder: (context) => const [
                  PopupMenuItem(
                    value: 'export',
                    child: Text('Share as markdown'),
                  ),
                  PopupMenuItem(value: 'copy', child: Text('Copy transcript')),
                  PopupMenuItem(
                    value: 'photos',
                    child: Text('Photos in this chat'),
                  ),
                ],
              ),
              IconButton(
                icon: Icon(
                  widget.speakReplies ? Icons.volume_up : Icons.volume_off,
                ),
                tooltip: widget.speakReplies ? 'Mute replies' : 'Speak replies',
                onPressed: () =>
                    widget.onToggleSpeak?.call(!widget.speakReplies),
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
          drawer: wide
              ? null
              : Drawer(child: _conversationPanel(inDrawer: true)),
          body: Row(
            children: [
              if (wide) ...[
                SizedBox(
                  width: 300,
                  child: _conversationPanel(inDrawer: false),
                ),
                const VerticalDivider(width: 1),
              ],
              Expanded(
                child: Center(
                  child: ConstrainedBox(
                    constraints: const BoxConstraints(maxWidth: 840),
                    child: SafeArea(
                      child: AnimatedBuilder(
                        animation: widget.controller,
                        builder: (context, _) {
                          return Column(
                            children: [
                              if (widget.controller.downloadProgress != null)
                                Padding(
                                  padding: const EdgeInsets.all(12),
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(
                                        'Downloading on-device model — ${widget.controller.downloadProgress}% (first use only)',
                                        style: Theme.of(context)
                                            .textTheme
                                            .bodySmall,
                                      ),
                                      const SizedBox(height: 6),
                                      LinearProgressIndicator(
                                        value:
                                            widget
                                                .controller
                                                .downloadProgress! /
                                            100,
                                      ),
                                    ],
                                  ),
                                ),
                              ValueListenableBuilder<int?>(
                                valueListenable:
                                    ImageGenService.installProgress,
                                builder: (context, progress, _) =>
                                    progress == null
                                    ? const SizedBox.shrink()
                                    : Padding(
                                        padding: const EdgeInsets.all(12),
                                        child: Column(
                                          crossAxisAlignment:
                                              CrossAxisAlignment.start,
                                          children: [
                                            Row(
                                              children: [
                                                Expanded(
                                                  child: Text(
                                                    'Downloading image model — $progress% (first use only)',
                                                    style: Theme.of(context)
                                                        .textTheme
                                                        .bodySmall,
                                                  ),
                                                ),
                                                TextButton(
                                                  onPressed:
                                                      ImageGenService.cancel,
                                                  child: const Text('Cancel'),
                                                ),
                                              ],
                                            ),
                                            LinearProgressIndicator(
                                              value: progress / 100,
                                            ),
                                          ],
                                        ),
                                      ),
                              ),
                              ValueListenableBuilder<bool>(
                                valueListenable: ImageGenService.busy,
                                builder: (context, busy, _) => !busy
                                    ? const SizedBox.shrink()
                                    : Padding(
                                        padding: const EdgeInsets.all(12),
                                        child: Row(
                                          children: [
                                            const SizedBox(
                                              width: 16,
                                              height: 16,
                                              child: CircularProgressIndicator(
                                                strokeWidth: 2,
                                              ),
                                            ),
                                            const SizedBox(width: 10),
                                            const Expanded(
                                              child: Text('Generating image…'),
                                            ),
                                            TextButton(
                                              onPressed: ImageGenService.cancel,
                                              child: const Text('Cancel'),
                                            ),
                                          ],
                                        ),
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
                                    ? Center(
                                        child: Column(
                                          mainAxisSize: MainAxisSize.min,
                                          children: [
                                            Icon(
                                              Icons.auto_awesome,
                                              size: 56,
                                              color: Theme.of(context)
                                                  .colorScheme
                                                  .primary
                                                  .withValues(alpha: 0.6),
                                            ),
                                            const SizedBox(height: 12),
                                            const Text(
                                              'Ask anything — runs on-device.\n'
                                              'Private, offline, free.',
                                              textAlign: TextAlign.center,
                                            ),
                                          ],
                                        ),
                                      )
                                    : ListView.builder(
                                        controller: _scroll,
                                        padding: const EdgeInsets.all(12),
                                        itemCount:
                                            widget.controller.messages.length,
                                        itemBuilder: (context, i) =>
                                            _MessageBubble(
                                              widget.controller.messages[i],
                                              controller: widget.controller,
                                              isLastAssistant:
                                                  i ==
                                                      widget
                                                              .controller
                                                              .messages
                                                              .length -
                                                          1 &&
                                                  widget
                                                          .controller
                                                          .messages[i]
                                                          .role ==
                                                      MessageRole.assistant,
                                              onEdit: (text) {
                                                _input.text = text;
                                                _input.selection =
                                                    TextSelection.collapsed(
                                                      offset: text.length,
                                                    );
                                              },
                                            ),
                                      ),
                              ),
                              _Composer(
                                controller: _input,
                                chatController: widget.controller,
                                enabled: !widget.controller.generating,
                                speakReplies: widget.speakReplies,
                                onSend: _send,
                                pendingImage: _pendingImage,
                                onPickImage: _pickImage,
                                onClearImage: () =>
                                    setState(() => _pendingImage = null),
                              ),
                            ],
                          );
                        },
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _MessageBubble extends StatelessWidget {
  const _MessageBubble(
    this.message, {
    this.controller,
    this.isLastAssistant = false,
    this.onEdit,
  });

  final ChatMessage message;
  final ChatController? controller;
  final bool isLastAssistant;

  /// Receives the text when the user picks "edit and resend".
  final ValueChanged<String>? onEdit;

  void _showActions(BuildContext context) {
    final c = controller;
    showModalBottomSheet<void>(
      context: context,
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.copy_outlined),
              title: const Text('Copy'),
              onTap: () {
                Clipboard.setData(ClipboardData(text: message.text));
                Navigator.pop(sheetContext);
              },
            ),
            ListTile(
              leading: const Icon(Icons.share_outlined),
              title: const Text('Share'),
              onTap: () {
                SharePlus.instance.share(ShareParams(text: message.text));
                Navigator.pop(sheetContext);
              },
            ),
            if (message.role == MessageRole.user && c != null)
              ListTile(
                leading: const Icon(Icons.edit_outlined),
                title: const Text('Edit and resend'),
                subtitle: const Text('Replies after this point are removed'),
                onTap: () async {
                  Navigator.pop(sheetContext);
                  final text = await c.editFrom(message.id);
                  if (text != null) onEdit?.call(text);
                },
              ),
            if (message.role == MessageRole.user && c != null)
              ListTile(
                leading: const Icon(Icons.fork_right),
                title: const Text('Fork from here'),
                subtitle: const Text(
                  'Branch into a new conversation — the original is kept',
                ),
                onTap: () {
                  Navigator.pop(sheetContext);
                  c.forkFrom(message.id);
                },
              ),
            if (message.role == MessageRole.assistant &&
                isLastAssistant &&
                c != null)
              ListTile(
                leading: const Icon(Icons.refresh),
                title: const Text('Regenerate'),
                onTap: () {
                  Navigator.pop(sheetContext);
                  c.regenerate();
                },
              ),
          ],
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final isUser = message.role == MessageRole.user;
    final colors = Theme.of(context).colorScheme;
    // Entrance animation: fade + slight rise. The tween is constant, so
    // streaming rebuilds never restart it — only the first build animates.
    final bubble = TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOut,
      builder: (context, t, child) => Opacity(
        opacity: t,
        child: Transform.translate(
          offset: Offset(0, 8 * (1 - t)),
          child: child,
        ),
      ),
      child: Container(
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
                message.isStreaming && message.text.isEmpty
                    ? '…'
                    : message.text,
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
      ),
    );
    if (isUser || message.isStreaming || message.text.isEmpty) {
      return Align(
        alignment: isUser ? Alignment.centerRight : Alignment.centerLeft,
        child: GestureDetector(
          onLongPress: () => _showActions(context),
          child: bubble,
        ),
      );
    }
    return Align(
      alignment: Alignment.centerLeft,
      child: GestureDetector(
        onTap: () => TtsService.instance.speak(message.text),
        onLongPress: () => _showActions(context),
        child: bubble,
      ),
    );
  }
}

class _Composer extends StatefulWidget {
  const _Composer({
    required this.controller,
    this.chatController,
    required this.enabled,
    required this.onSend,
    this.speakReplies = true,
    this.pendingImage,
    this.onPickImage,
    this.onClearImage,
  });

  final TextEditingController controller;
  final ChatController? chatController;
  final bool enabled;
  final VoidCallback onSend;
  final bool speakReplies;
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
  bool _wakeWordRequired = false;
  List<String> _quickReplies = [];

  static const wakeWordPrefKey = 'voice_wake_word';

  @override
  void initState() {
    super.initState();
    widget.chatController?.voiceAutostartHandler = _toggleListening;
    if (widget.chatController?.voiceAutostartPending ?? false) {
      widget.chatController?.voiceAutostartPending = false;
      WidgetsBinding.instance.addPostFrameCallback((_) => _toggleListening());
    }
    SharedPreferences.getInstance().then((prefs) {
      if (!mounted) return;
      setState(
        () => _wakeWordRequired = prefs.getBool(wakeWordPrefKey) ?? false,
      );
    });
    QuickReplies.all().then((items) {
      if (!mounted) return;
      setState(() => _quickReplies = items);
    });
  }

  /// Continuous voice mode: once started, each finished utterance sends
  /// itself, the reply is spoken, and the microphone re-opens when the
  /// reply finishes — hands-free back-and-forth until the mic is tapped
  /// again. When replies are muted, the mic re-opens as soon as the reply
  /// finishes generating instead.
  bool _voiceMode = false;
  bool _awaitingReply = false;

  void _onReplySpoken() {
    _awaitingReply = false;
    if (_voiceMode && mounted && !_listening) _startListening();
  }

  Future<void> _toggleListening() async {
    if (_voiceMode) {
      _voiceMode = false;
      _awaitingReply = false;
      TtsService.instance.removeCompletionListener(_onReplySpoken);
      await _speech.stop();
      setState(() => _listening = false);
      return;
    }
    _speechAvailable = await _speech.initialize();
    if (!_speechAvailable) return;
    _voiceMode = true;
    TtsService.instance.addCompletionListener(_onReplySpoken);
    _startListening();
  }

  Future<void> _startListening() async {
    if (!_voiceMode || !mounted) return;
    setState(() => _listening = true);
    _speech.statusListener = (status) {
      // Silence without speech ends the session's recognizer; reopen it
      // unless we are waiting for Nova's reply.
      if (status == 'notListening' && _voiceMode && !_awaitingReply) {
        _listening = false;
        _startListening();
      }
    };
    await _speech.listen(
      onResult: (result) {
        if (result.recognizedWords.isNotEmpty) {
          widget.controller.text = result.recognizedWords;
          widget.controller.selection = TextSelection.collapsed(
            offset: widget.controller.text.length,
          );
        }
        if (result.finalResult) {
          _listening = false;
          var words = result.recognizedWords.trim();
          if (_wakeWordRequired && words.isNotEmpty) {
            // Poor-man's wake word through the same recognizer: only
            // utterances addressed to Nova become messages; everything
            // else is ignored and the mic stays open.
            final lower = words.toLowerCase();
            final addressed = RegExp(r'^(hey|ok|okay)?\s*nova\b')
                .firstMatch(lower);
            if (addressed == null) words = '';
            if (addressed != null) {
              words = words.substring(addressed.end).trim();
              if (words.startsWith(',')) words = words.substring(1).trim();
              widget.controller.text = words;
              widget.controller.selection = TextSelection.collapsed(
                offset: words.length,
              );
            }
          }
          if (words.isNotEmpty) {
            _awaitingReply = true;
            widget.onSend();
            // Muted replies never fire the TTS completion handler — reopen
            // the mic when generation ends instead (enabled flips true).
            if (!widget.speakReplies) {
              _awaitingReply = false;
              Future.delayed(const Duration(seconds: 1), () {
                if (_voiceMode && mounted && !_listening) _startListening();
              });
            }
          }
        }
      },
    );
  }

  @override
  void dispose() {
    if (widget.chatController?.voiceAutostartHandler == _toggleListening) {
      widget.chatController?.voiceAutostartHandler = null;
    }
    _voiceMode = false;
    TtsService.instance.removeCompletionListener(_onReplySpoken);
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
          if (_voiceMode)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(
                children: [
                  Expanded(
                    child: GestureDetector(
                      onTap: () async {
                        // Barge-in: interrupt the spoken reply and reopen
                        // the mic immediately.
                        if (_awaitingReply) {
                          await TtsService.instance.stop();
                          _awaitingReply = false;
                          if (!_listening) _startListening();
                        }
                      },
                      child: Chip(
                        avatar: Icon(
                          _listening
                              ? Icons.mic
                              : _awaitingReply
                              ? Icons.volume_up
                              : Icons.more_horiz,
                          size: 18,
                        ),
                        label: Text(
                          _listening
                              ? 'Listening…'
                              : _awaitingReply
                              ? 'Nova is speaking — tap to interrupt'
                              : 'Voice mode on',
                        ),
                      ),
                    ),
                  ),
                  IconButton(
                    icon: const Icon(Icons.close),
                    tooltip: 'Stop voice mode',
                    onPressed: _toggleListening,
                  ),
                ],
              ),
            ),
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
          if (_quickReplies.isNotEmpty && widget.enabled)
            Align(
              alignment: Alignment.centerLeft,
              child: SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.only(bottom: 6),
                child: Row(
                  children: [
                    for (final q in _quickReplies)
                      Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ActionChip(
                          label: Text(
                            q.length > 28 ? '${q.substring(0, 28)}…' : q,
                          ),
                          onPressed: () {
                            widget.controller.text = q;
                            widget.onSend();
                          },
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
                icon: Icon(
                  _voiceMode
                      ? (_listening ? Icons.mic : Icons.more_horiz)
                      : Icons.mic_none,
                ),
                color: _voiceMode
                    ? (_listening
                          ? Theme.of(context).colorScheme.error
                          : Theme.of(context).colorScheme.primary)
                    : null,
                tooltip: _voiceMode
                    ? 'Stop voice conversation'
                    : 'Start voice conversation',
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
