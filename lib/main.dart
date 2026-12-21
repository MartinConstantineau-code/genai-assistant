import 'package:flutter_gemma/flutter_gemma.dart';
import 'package:material_ui/material_ui.dart';

import 'features/chat/chat_controller.dart';
import 'features/chat/chat_screen.dart';
import 'features/settings/settings_controller.dart';
import 'features/settings/settings_screen.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final settings = await SettingsController.load();
  await FlutterGemma.initialize(
    huggingFaceToken: settings.huggingFaceToken.isEmpty
        ? null
        : settings.huggingFaceToken,
  );
  runApp(GenAiApp(settings: settings));
}

class GenAiApp extends StatefulWidget {
  const GenAiApp({super.key, required this.settings});

  final SettingsController settings;

  @override
  State<GenAiApp> createState() => _GenAiAppState();
}

class _GenAiAppState extends State<GenAiApp> {
  late ChatController _chat;

  @override
  void initState() {
    super.initState();
    _chat = ChatController(widget.settings.buildService());
    _chat.loadHistory();
    widget.settings.addListener(_onSettingsChanged);
  }

  void _onSettingsChanged() {
    _chat.disposeService();
    setState(() {
      _chat = ChatController(widget.settings.buildService())..loadHistory();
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
      title: 'GenAI Assistant',
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(seedColor: Colors.teal),
      ),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: Colors.teal,
          brightness: Brightness.dark,
        ),
      ),
      home: ChatScreen(
        controller: _chat,
        onOpenSettings: () {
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
