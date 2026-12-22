import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:timezone/data/latest_all.dart' as tz_data;
import 'package:timezone/timezone.dart' as tz;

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

  Future<bool> initialize() async {
    if (_initialized) return true;
    tz_data.initializeTimeZones();
    const settings = InitializationSettings(
      android: AndroidInitializationSettings('@mipmap/ic_launcher'),
    );
    final ok = await _plugin.initialize(settings: settings);
    if (ok == false) return false;
    final android = _plugin.resolvePlatformSpecificImplementation<
        AndroidFlutterLocalNotificationsPlugin>();
    await android?.requestNotificationsPermission();
    _initialized = true;
    return true;
  }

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
    return {
      'status': 'reminder scheduled',
      'text': text,
      'fires_at': when.toLocal().toIso8601String(),
    };
  }
}
