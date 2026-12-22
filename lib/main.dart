import 'package:flutter/services.dart';
import 'package:flutter_edge_ai/flutter_edge_ai.dart';
import 'package:flutter_edge_ai_litertlm/flutter_edge_ai_litertlm.dart';
import 'package:flutter_edge_ai_llama/flutter_edge_ai_llama.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'core/backup/auto_backup_service.dart';
import 'core/security/security_service.dart';
import 'core/briefing/briefing_data.dart';
import 'core/notifications/notification_log.dart';
import 'core/notifications/reminder_service.dart';
import 'core/routines/routine_service.dart';
import 'features/chat/chat_controller.dart';
import 'features/chat/chat_screen.dart';
import 'core/rag/rag_service.dart';
import 'core/tts/tts_service.dart';
import 'features/lock/lock_screen.dart';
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

class _GenAiAppState extends State<GenAiApp> with WidgetsBindingObserver {
  late ChatController _chat;
  late bool _showOnboarding = widget.showOnboarding;
  bool _locked = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    SecurityService.isEnabled().then((enabled) {
      if (enabled && mounted) setState(() => _locked = true);
    });
    // A backup older than a day means the app died before pausing once —
    // refresh it now; after that, going to background keeps it current.
    AutoBackupService.backupIfStale();
    _chat = _buildChat();
    _chat.loadHistory();
    // Warm up retrieval only when the user has indexed documents before —
    // the embedding model download is triggered by imports, never at startup.
    RagService.instance.initializeIfIndexed();
    widget.settings.addListener(_onSettingsChanged);
    _wireVoiceAutostart();
    _wireMorningBriefing();
  }

  /// Morning briefing: a tap on the daily notification — cold or warm —
  /// makes Nova generate a short spoken briefing as an assistant message
  /// (spoken automatically when speak-replies is on).
  late final Future<String> Function() _briefingPrompt = () async {
    final facts = await BriefingData.collect();
    final factsBlock = facts.isEmpty
        ? ''
        : '\n\nFacts for today:\n$facts\nUse them naturally — do not '
              'invent weather or events beyond these facts.';
    return 'It is morning. Give the user their morning briefing: '
        'greet them, say the date and day of the week, then cover each '
        'section that appears in the facts — weather, calendar events, '
        'pending reminders, headlines, markets — weaving in anything you '
        'remember about them, and close with one sentence of '
        'encouragement. Under 150 words, spoken style, no markdown.'
        '$factsBlock';
  };

  void _wireMorningBriefing() {
    Future<String> buildPrompt() => _briefingPrompt();

    ReminderService.instance.responses.listen((r) async {
      if (r.payload == ReminderService.briefingPayload) {
        // A briefing in the middle of an unrelated chat inherits that
        // chat's topics through the context — start a clean one instead.
        NotificationLog.add('briefing', 'Morning briefing opened');
        await _chat.newConversation();
        _chat.generateSystem(await buildPrompt());
      } else if ((r.payload ?? '').startsWith(RoutineService.payloadPrefix)) {
        final prompt = r.payload!.substring(
          RoutineService.payloadPrefix.length,
        );
        NotificationLog.add('routine', prompt);
        await _chat.newConversation();
        _chat.send(prompt);
      } else if ((r.payload ?? '').startsWith(RoutineService.schedPrefix)) {
        final prompt = r.payload!.substring(RoutineService.schedPrefix.length);
        NotificationLog.add('routine', 'Scheduled: $prompt');
        await _chat.newConversation();
        _chat.send(prompt);
      }
    });
    // Re-arm the daily notification on every startup: force-stops and
    // crashes cancel the app's alarms, and the boot receiver alone
    // doesn't cover those. zonedSchedule with the same id is a replace,
    // so this is cheap and idempotent.
    SharedPreferences.getInstance().then((prefs) {
      if (prefs.getBool('nova_briefing_enabled') ?? false) {
        ReminderService.instance.scheduleBriefing(
          prefs.getInt('nova_briefing_hour') ?? 8,
          prefs.getInt('nova_briefing_minute') ?? 0,
        );
      }
      if (prefs.getBool('nova_event_alerts') ?? true) {
        ReminderService.instance.scheduleEventAlerts();
      }
      RoutineService.instance.scheduleAll();
    });
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      final payload = await ReminderService.instance.launchPayload();
      if (payload == ReminderService.briefingPayload) {
        NotificationLog.add('briefing', 'Morning briefing opened');
        await _chat.newConversation();
        _chat.generateSystem(await buildPrompt());
      } else if ((payload ?? '').startsWith(RoutineService.payloadPrefix)) {
        final prompt = payload!.substring(RoutineService.payloadPrefix.length);
        NotificationLog.add('routine', prompt);
        await _chat.newConversation();
        _chat.send(prompt);
      } else if ((payload ?? '').startsWith(RoutineService.schedPrefix)) {
        final prompt = payload!.substring(RoutineService.schedPrefix.length);
        NotificationLog.add('routine', 'Scheduled: $prompt');
        await _chat.newConversation();
        _chat.send(prompt);
      }
    });
  }

  /// Voice-first entry from the home widget: cold starts are consumed once
  /// the engine is up; warm taps arrive as channel calls while running.
  static const _widgetChannel = MethodChannel('nova/widget');

  void _wireVoiceAutostart() {
    Future<void> runBriefing() async {
      NotificationLog.add('briefing', 'Briefing from widget');
      await _chat.newConversation();
      _chat.generateSystem(await _briefingPrompt());
    }

    _widgetChannel.setMethodCallHandler((call) async {
      if (call.method == 'voiceStart') _chat.triggerVoiceAutostart();
      if (call.method == 'voiceNoteStart') _chat.triggerVoiceNote();
      if (call.method == 'newChatStart') _chat.newConversation();
      if (call.method == 'briefingStart') runBriefing();
      if (call.method == 'sharedContent' && call.arguments is Map) {
        _handleShare(call.arguments as Map<dynamic, dynamic>);
      }
    });
    WidgetsBinding.instance.addPostFrameCallback((_) async {
      try {
        final voice = await _widgetChannel.invokeMethod<bool>(
          'consumeVoiceAutostart',
        );
        if (voice ?? false) _chat.triggerVoiceAutostart();
        final briefing = await _widgetChannel.invokeMethod<bool>(
          'consumeBriefing',
        );
        if (briefing ?? false) runBriefing();
        final note = await _widgetChannel.invokeMethod<bool>(
          'consumeVoiceNote',
        );
        if (note ?? false) _chat.triggerVoiceNote();
        final nc = await _widgetChannel.invokeMethod<bool>('consumeNewChat');
        if (nc ?? false) _chat.newConversation();
        final share = await _widgetChannel
            .invokeMethod<Map<dynamic, dynamic>>('consumeShare');
        if (share != null) _handleShare(share);
      } catch (_) {} // no channel off-Android
    });
  }

  void _handleShare(Map<dynamic, dynamic> share) {
    final text = share['text'] as String?;
    final files = ((share['files'] as List?) ?? const [])
        .map((e) => e.toString())
        .toList();
    _chat.sendShared(text, files);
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
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.paused) {
      AutoBackupService.backupNow();
      // App-lock re-engages whenever Nova leaves the foreground.
      SecurityService.isEnabled().then((enabled) {
        if (enabled && mounted && !_locked) {
          setState(() => _locked = true);
        }
      });
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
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
      home: _locked
          ? LockScreen(onUnlocked: () => setState(() => _locked = false))
          : _showOnboarding
          ? OnboardingScreen(
              settings: widget.settings,
              onDone: () {
                setState(() => _showOnboarding = false);
                // Onboarding offered a head start: begin the model
                // download now so first-use wait is short or zero.
                _chat.warmUp();
              },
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
