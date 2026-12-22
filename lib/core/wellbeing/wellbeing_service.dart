import 'dart:convert';

import 'package:shared_preferences/shared_preferences.dart';

/// Journaling streaks and mood tracking. A day counts as journaled when
/// the user sends a message in a journal-templated conversation. Moods
/// are logged by the model through the log_mood tool when the user
/// shares feelings — stored locally, never anywhere else.
class WellbeingService {
  WellbeingService._();

  static const _daysKey = 'nova_journal_days';
  static const _moodsKey = 'nova_mood_log';

  /// Mark today as journaled. Idempotent per day.
  static Future<void> markJournaled() async {
    final prefs = await SharedPreferences.getInstance();
    final days = await _days(prefs);
    final today = _dayKey(DateTime.now());
    if (!days.contains(today)) {
      days.add(today);
      await prefs.setString(_daysKey, jsonEncode(days));
    }
  }

  static String _dayKey(DateTime d) => '${d.year}-${d.month}-${d.day}';

  static Future<List<String>> _days(SharedPreferences prefs) async {
    try {
      return (jsonDecode(prefs.getString(_daysKey) ?? '[]') as List)
          .cast<String>();
    } catch (_) {
      return [];
    }
  }

  /// Consecutive days journaled ending today or yesterday — missing
  /// today doesn't break a streak until tomorrow.
  static Future<int> streak() async {
    final prefs = await SharedPreferences.getInstance();
    final days = await _days(prefs);
    if (days.isEmpty) return 0;
    final set = days.toSet();
    var streak = 0;
    var cursor = DateTime.now();
    // Allow the streak to start yesterday when today hasn't happened yet.
    if (!set.contains(_dayKey(cursor))) {
      cursor = cursor.subtract(const Duration(days: 1));
      if (!set.contains(_dayKey(cursor))) return 0;
    }
    while (set.contains(_dayKey(cursor))) {
      streak++;
      cursor = cursor.subtract(const Duration(days: 1));
    }
    return streak;
  }

  static Future<int> totalJournalDays() async {
    final prefs = await SharedPreferences.getInstance();
    return (await _days(prefs)).length;
  }

  /// Log a mood entry — 1 (low) to 5 (great) with a short note.
  static Future<void> logMood(int mood, String note) async {
    final prefs = await SharedPreferences.getInstance();
    List<dynamic> entries;
    try {
      entries = jsonDecode(prefs.getString(_moodsKey) ?? '[]') as List;
    } catch (_) {
      entries = [];
    }
    entries.add({
      'at': DateTime.now().millisecondsSinceEpoch,
      'mood': mood.clamp(1, 5),
      'note': note.length > 140 ? note.substring(0, 140) : note,
    });
    // Cap: a year of daily entries.
    if (entries.length > 400) entries = entries.sublist(entries.length - 400);
    await prefs.setString(_moodsKey, jsonEncode(entries));
  }

  static Future<List<Map<String, dynamic>>> moods({int limit = 30}) async {
    final prefs = await SharedPreferences.getInstance();
    try {
      final entries = (jsonDecode(prefs.getString(_moodsKey) ?? '[]') as List)
          .map((e) => (e as Map).cast<String, dynamic>())
          .toList();
      return entries.reversed.take(limit).toList();
    } catch (_) {
      return [];
    }
  }

  /// Average mood over the entries in the last [days] days, null when
  /// nothing is logged — display distinguishes "no data" from a number.
  static Future<double?> averageMood({int days = 7}) async {
    final cutoff = DateTime.now().subtract(Duration(days: days));
    final all = await moods(limit: 400);
    final recent = all.where((e) {
      final at = e['at'] as int? ?? 0;
      return DateTime.fromMillisecondsSinceEpoch(at).isAfter(cutoff);
    }).toList();
    if (recent.isEmpty) return null;
    final sum = recent.fold<int>(0, (s, e) => s + (e['mood'] as int? ?? 0));
    return sum / recent.length;
  }
}
