import 'dart:convert';

import 'package:device_calendar/device_calendar.dart';
import 'package:http/http.dart' as http;
import 'package:shared_preferences/shared_preferences.dart';

/// Gathers the factual ingredients for the morning briefing: weather for
/// the user's chosen city, today's calendar events, and pending reminders.
/// Every source is optional and fails silent — the briefing must never
/// be blocked by a missing permission or a flaky network.
class BriefingData {
  static const cityKey = 'nova_briefing_city';

  /// Facts ready to paste into the briefing prompt, or empty when
  /// nothing is available.
  static const _weekdays = [
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday',
    'Sunday',
  ];
  static const _months = [
    'January', 'February', 'March', 'April', 'May', 'June', 'July',
    'August', 'September', 'October', 'November', 'December',
  ];

  static Future<String> collect() async {
    final parts = <String>[];
    // The model cannot know today's date — state it as a fact or it
    // hallucinates the weekday.
    final now = DateTime.now();
    parts.add('Today is ${_weekdays[now.weekday - 1]}, '
        '${_months[now.month - 1]} ${now.day}, ${now.year}.');
    final weather = await _weather();
    if (weather != null) parts.add('Weather: $weather.');
    final events = await _todayEvents();
    if (events.isNotEmpty) {
      parts.add("Today's calendar events: ${events.join('; ')}.");
    }
    final reminders = await pendingReminders();
    if (reminders.isNotEmpty) {
      parts.add('Pending reminders: ${reminders.join('; ')}.');
    }
    return parts.join('\n');
  }

  /// Read pending reminders as a JSON string — string lists are unsafe
  /// in shared_preferences (legacy encoding roundtrip bug), see
  /// MemoryService.
  static Future<List<String>> _readReminderEntries(
      SharedPreferences prefs) async {
    final raw = prefs.getString('nova_pending_reminders');
    if (raw != null) {
      try {
        return (jsonDecode(raw) as List).map((e) => e.toString()).toList();
      } catch (_) {
        return [];
      }
    }
    try {
      return prefs.getStringList('nova_pending_reminders') ?? [];
    } catch (_) {
      return [];
    }
  }

  static Future<void> _writeReminderEntries(
      SharedPreferences prefs, List<String> entries) async {
    await prefs.setString('nova_pending_reminders', jsonEncode(entries));
  }

  /// Pending reminders persisted when scheduled, pruned once past.
  static Future<List<String>> pendingReminders() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = await _readReminderEntries(prefs);
      final now = DateTime.now().millisecondsSinceEpoch;
      final pending = <String>[];
      final keep = <String>[];
      for (final r in raw) {
        final at = int.tryParse(r.split('|').first) ?? 0;
        if (at > now) {
          keep.add(r);
          pending.add(r.split('|').skip(1).join('|'));
        }
      }
      if (keep.length != raw.length) {
        await _writeReminderEntries(prefs, keep);
      }
      return pending;
    } catch (_) {
      return [];
    }
  }

  static Future<void> trackReminder(String text, DateTime firesAt) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final raw = await _readReminderEntries(prefs);
      raw.add('${firesAt.millisecondsSinceEpoch}|$text');
      await _writeReminderEntries(prefs, raw);
    } catch (_) {}
  }

  /// Open-Meteo, free and keyless. The city is geocoded once and cached;
  /// the user types it in Settings — no GPS permission needed.
  static Future<String?> _weather() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final city = prefs.getString(cityKey)?.trim() ?? '';
      if (city.isEmpty) return null;
      double? lat = prefs.getDouble('${cityKey}_lat');
      double? lon = prefs.getDouble('${cityKey}_lon');
      if (lat == null || lon == null) {
        final geo = await http.get(Uri.parse(
          'https://geocoding-api.open-meteo.com/v1/search'
          '?name=${Uri.encodeComponent(city)}&count=1',
        ));
        final results = jsonDecode(geo.body)['results'];
        if (results is! List || results.isEmpty) return null;
        lat = (results.first['latitude'] as num).toDouble();
        lon = (results.first['longitude'] as num).toDouble();
        await prefs.setDouble('${cityKey}_lat', lat);
        await prefs.setDouble('${cityKey}_lon', lon);
      }
      final wx = await http.get(Uri.parse(
        'https://api.open-meteo.com/v1/forecast?latitude=$lat&longitude=$lon'
        '&current=temperature_2m,weathercode'
        '&daily=temperature_2m_max,temperature_2m_min&timezone=auto',
      ));
      final body = jsonDecode(wx.body);
      final cur = body['current'];
      final daily = body['daily'];
      final temp = (cur['temperature_2m'] as num).round();
      final code = cur['weathercode'] as int;
      final hi = (daily['temperature_2m_max'] as List).first as num;
      final lo = (daily['temperature_2m_min'] as List).first as num;
      return '${_describe(code)} in $city, $temp°C now, '
          'high ${hi.round()}° low ${lo.round()}°';
    } catch (_) {
      return null;
    }
  }

  /// WMO weather codes to plain words.
  static String _describe(int code) {
    if (code == 0) return 'clear sky';
    if (code <= 2) return 'partly cloudy';
    if (code == 3) return 'overcast';
    if (code <= 48) return 'foggy';
    if (code <= 57) return 'drizzle';
    if (code <= 67) return 'rain';
    if (code <= 77) return 'snow';
    if (code <= 82) return 'rain showers';
    if (code <= 86) return 'snow showers';
    if (code >= 95) return 'thunderstorm';
    return 'mixed conditions';
  }

  static Future<List<String>> _todayEvents() async {
    try {
      final plugin = DeviceCalendarPlugin();
      final perm = await plugin.hasPermissions();
      var granted = perm.isSuccess && (perm.data ?? false);
      if (!granted) {
        final req = await plugin.requestPermissions();
        granted = req.isSuccess && (req.data ?? false);
      }
      if (!granted) return [];
      final calendars = await plugin.retrieveCalendars();
      final now = DateTime.now();
      final start = DateTime(now.year, now.month, now.day);
      final end = start.add(const Duration(days: 1));
      final events = <String>[];
      for (final cal in calendars.data ?? []) {
        final result = await plugin.retrieveEvents(
          cal.id,
          RetrieveEventsParams(startDate: start, endDate: end),
        );
        for (final e in result.data ?? []) {
          final title = e.title;
          if (title == null || title.isEmpty) continue;
          final t = e.start;
          final time = t != null
              ? '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}'
              : 'all day';
          events.add('$time $title');
        }
      }
      events.sort();
      return events.take(6).toList();
    } catch (_) {
      return [];
    }
  }
}
