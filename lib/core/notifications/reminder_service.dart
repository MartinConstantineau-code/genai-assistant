import 'dart:async';

import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest_all.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

import '../briefing/briefing_data.dart';
import '../tts/tts_service.dart';

/// Schedules local reminder notifications. Initialized lazily on first use —
/// no startup cost, no permission prompt until the user actually asks for a
/// reminder. Uses inexact scheduling so no special alarm permission is
/// needed; Android may batch short delays by a few minutes under doze.
class ReminderService {
  ReminderService._();

  static final instance = ReminderService._();

  final _plugin = FlutterLocalNotificationsPlugin();
  bool _initialized = false;
  int _nextId = 1;

  /// Plugin init without any permission prompt — safe at app startup.
  Future<bool> _initCore() async {
    if (_initialized) return true;
    tz_data.initializeTimeZones();
    const settings = InitializationSettings(
      android: AndroidInitializationSettings('@mipmap/ic_launcher'),
    );
    final ok = await _plugin.initialize(
      settings: settings,
      onDidReceiveNotificationResponse: _responseController.add,
    );
    if (ok == false) return false;
    _initialized = true;
    return true;
  }

  /// Full init including the permission prompt — only on paths where the
  /// user actually asked for something notification-backed.
  Future<bool> initialize() async {
    if (!await _initCore()) return false;
    final android = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
    return true;
  }

  /// Warm taps on notifications (cold taps are read once by main via
  /// getNotificationAppLaunchDetails). Payload 'nova_morning' means the
  /// morning briefing. Created eagerly: subscribers attach before the
  /// plugin initializes, and a lazy controller would hand them a dead
  /// stream.
  final _responseController = StreamController<NotificationResponse>.broadcast();

  Stream<NotificationResponse> get responses => _responseController.stream;

  static const briefingPayload = 'nova_morning';
  static const _briefingId = 4242;

  /// Schedule [text] to fire [minutes] from now. Returns the tool-facing
  /// result map.
  Future<Map<String, dynamic>> schedule(String text, double minutes) async {
    if (!await initialize()) {
      return {'error': 'notifications unavailable on this device'};
    }
    final when = tz.TZDateTime.from(
      DateTime.now().add(Duration(milliseconds: (minutes * 60000).round())),
      tz.local,
    );
    await _plugin.zonedSchedule(
      id: _nextId++,
      title: 'Nova reminder',
      body: text,
      scheduledDate: when,
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'nova_reminders',
          'Reminders',
          channelDescription: 'Reminders you asked Nova to schedule',
          importance: Importance.high,
          priority: Priority.high,
        ),
      ),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
    );
    // Reminders speak up: while the process is alive the in-app timer
    // beats the notification to it and says the reminder aloud. The
    // notification stays as the visible + killed-app fallback.
    Timer(Duration(milliseconds: (minutes * 60000).round()), () {
      TtsService.instance.speak('Reminder: $text');
    });
    BriefingData.trackReminder(text, when.toLocal());
    return {
      'status': 'reminder scheduled',
      'text': text,
      'fires_at': when.toLocal().toIso8601String(),
    };
  }

  /// Daily repeating notification at [hour]:[minute] whose tap makes Nova
  /// generate and speak the morning briefing. Exact-alarm permission is
  /// deliberately not required — a few minutes of doze drift is fine for
  /// a briefing.
  Future<void> scheduleBriefing(int hour, int minute) async {
    if (!await initialize()) return;
    final now = tz.TZDateTime.now(tz.local);
    var first = tz.TZDateTime(tz.local, now.year, now.month, now.day, hour, minute);
    if (first.isBefore(now)) {
      first = first.add(const Duration(days: 1));
    }
    await _plugin.zonedSchedule(
      id: _briefingId,
      title: 'Good morning',
      body: 'Tap for your Nova briefing',
      scheduledDate: first,
      payload: briefingPayload,
      notificationDetails: const NotificationDetails(
        android: AndroidNotificationDetails(
          'nova_briefing',
          'Morning briefing',
          channelDescription: 'Your daily Nova morning briefing',
          importance: Importance.high,
          priority: Priority.high,
        ),
      ),
      androidScheduleMode: AndroidScheduleMode.inexactAllowWhileIdle,
      matchDateTimeComponents: DateTimeComponents.time,
    );
  }

  Future<void> cancelBriefing() async {
    if (!await initialize()) return;
    await _plugin.cancel(id: _briefingId);
  }

  /// Cold-start payload when a notification tap launched the app.
  /// Permission-free: safe to call at every startup.
  Future<String?> launchPayload() async {
    if (!await _initCore()) return null;
    final details = await _plugin.getNotificationAppLaunchDetails();
    if (details?.didNotificationLaunchApp ?? false) {
      return details?.notificationResponse?.payload;
    }
    return null;
  }
}
