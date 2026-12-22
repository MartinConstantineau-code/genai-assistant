import 'package:flutter_edge_ai/flutter_edge_ai.dart';
import 'package:flutter_edge_ai_litertlm/flutter_edge_ai_litertlm.dart';
import 'package:flutter_edge_ai_llama/flutter_edge_ai_llama.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'features/chat/chat_controller.dart';
import 'features/chat/chat_screen.dart';
import 'core/rag/rag_service.dart';
import 'core/tts/tts_service.dart';
import 'features/onboarding/onboarding_screen.dart';
import 'features/settings/settings_controller.dart';
import 'features/settings/settings_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final settings = await SettingsController.load();
  await FlutterEdgeAi.initialize(
    inferenceEngines: const [LiteRtLmEngine(), LlamaEngineProvider()],
    embeddingBackends: const [LlamaEmbeddingBackend()],
    // ignore: experimental_member_use
    imageGenerators: const [LlamaImageGeneratorProvider()],
    huggingFaceToken: settings.huggingFaceToken.isEmpty
        ? null
        : settings.huggingFaceToken,
  );
  final prefs = await SharedPreferences.getInstance();
  final onboardingDone = prefs.getBool(OnboardingScreen.prefKey) ?? false;
  runApp(GenAiApp(settings: settings, showOnboarding: !onboardingDone));
}

class GenAiApp extends StatefulWidget {
  const GenAiApp({
    super.key,
    required this.settings,
    this.showOnboarding = false,
  });

  final SettingsController settings;
  final bool showOnboarding;

  @override
  State<GenAiApp> createState() => _GenAiAppState();
}

class _GenAiAppState extends State<GenAiApp> {
  late ChatController _chat;
  late bool _showOnboarding = widget.showOnboarding;

  @override
  void initState() {
    super.initState();
    _chat = _buildChat();
    _chat.loadHistory();
    // Warm up retrieval only when the user has indexed documents before —
    // the embedding model download is triggered by imports, never at startup.
    RagService.instance.initializeIfIndexed();
    widget.settings.addListener(_onSettingsChanged);
  }

  ChatController _buildChat() {
    final c = ChatController(widget.settings.buildService());
    c.onReplyComplete = (text) {
      if (widget.settings.speakReplies) TtsService.instance.speak(text);
    };
    return c;
  }

  void _onSettingsChanged() {
    _chat.disposeService();
    if (!widget.settings.speakReplies) TtsService.instance.stop();
    setState(() {
      _chat = _buildChat()..loadHistory();
    });
  }

  @override
  void dispose() {
    widget.settings.removeListener(_onSettingsChanged);
    _chat.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Nova',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: Colors.teal),
      ),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: Colors.teal,
          brightness: Brightness.dark,
        ),
      ),
      localizationsDelegates: const [
        DefaultMaterialLocalizations.delegate,
        DefaultWidgetsLocalizations.delegate,
      ],
      home: _showOnboarding
          ? OnboardingScreen(
              settings: widget.settings,
              onDone: () => setState(() => _showOnboarding = false),
            )
          : ChatScreen(
              controller: _chat,
              speakReplies: widget.settings.speakReplies,
              onToggleSpeak: (v) => widget.settings.update(speakReplies: v),
              onOpenSettings: (context) {
                Navigator.of(context).push(
                  MaterialPageRoute<void>(
                    builder: (_) => SettingsScreen(settings: widget.settings),
                  ),
                );
              },
            ),
    );
  }
}
