import 'dart:math' as math;

import 'package:battery_plus/battery_plus.dart';
import 'package:flutter_edge_ai/flutter_edge_ai.dart';
import 'package:http/http.dart' as http;

import '../notifications/reminder_service.dart';

/// Built-in tools Nova exposes to the on-device model. datetime, calculate
/// and battery run locally and offline; web_search needs connectivity;
/// reminders fire even after the app closes.
class NovaTools {
  static final definitions = <Tool>[
    const Tool(
      name: 'get_current_datetime',
      description:
          'Get the current local date, time and weekday. Call this whenever '
          'the user asks about the time, date, day of week, or anything '
          'relative like "today", "tomorrow" or "in 3 days".',
      parameters: {
        'type': 'object',
        'properties': <String, dynamic>{},
      },
    ),
    const Tool(
      name: 'calculate',
      description:
          'Evaluate a math expression precisely. Supports + - * / % ^ and '
          'parentheses. Call this for any arithmetic instead of computing '
          'in your head.',
      parameters: {
        'type': 'object',
        'properties': {
          'expression': {
            'type': 'string',
            'description': 'The math expression, e.g. "(42 + 17) * 3.5"',
          },
        },
        'required': ['expression'],
      },
    ),
    const Tool(
      name: 'web_search',
      description:
          'Search the web for current information. Use this when the user '
          'asks about news, facts, or anything you do not know. Returns '
          'result titles, snippets and links.',
      parameters: {
        'type': 'object',
        'properties': {
          'query': {
            'type': 'string',
            'description': 'The search query',
          },
        },
        'required': ['query'],
      },
    ),
    const Tool(
      name: 'create_reminder',
      description:
          'Schedule a reminder notification. Use when the user asks to be '
          'reminded about something. Convert the requested delay to minutes.',
      parameters: {
        'type': 'object',
        'properties': {
          'text': {
            'type': 'string',
            'description': 'What to remind the user about',
          },
          'in_minutes': {
            'type': 'number',
            'description': 'Minutes from now when the reminder should fire',
          },
        },
        'required': ['text', 'in_minutes'],
      },
    ),
    const Tool(
      name: 'get_battery_level',
      description:
          'Get the device battery level as a percentage and whether it is '
          'charging. Use when the user asks about battery or charge state.',
      parameters: {
        'type': 'object',
        'properties': <String, dynamic>{},
      },
    ),
  ];

  /// Execute one tool call by name with decoded JSON arguments.
  static Future<Map<String, dynamic>> execute(
    String name,
    Map<String, dynamic> args,
  ) async {
    switch (name) {
      case 'get_current_datetime':
        final now = DateTime.now();
        const weekdays = [
          'Monday', 'Tuesday', 'Wednesday', 'Thursday',
          'Friday', 'Saturday', 'Sunday',
        ];
        return {
          'date': now.toIso8601String().split('T').first,
          'time':
              '${now.hour.toString().padLeft(2, '0')}:${now.minute.toString().padLeft(2, '0')}',
          'weekday': weekdays[now.weekday - 1],
          'timezone': now.timeZoneName,
        };
      case 'calculate':
        final expr = (args['expression'] ?? '').toString();
        try {
          final value = _eval(expr);
          return {'expression': expr, 'result': value};
        } catch (e) {
          return {'error': 'invalid expression: $expr'};
        }
      case 'web_search':
        return _webSearch((args['query'] ?? '').toString());
      case 'create_reminder':
        final text = (args['text'] ?? '').toString().trim();
        final minutes = (args['in_minutes'] as num?)?.toDouble() ?? 0;
        if (text.isEmpty || minutes <= 0) {
          return {'error': 'need non-empty text and positive in_minutes'};
        }
        return ReminderService.instance.schedule(text, minutes);
      case 'get_battery_level':
        final battery = Battery();
        final level = await battery.batteryLevel;
        final state = await battery.batteryState;
        return {
          'battery_percent': level,
          'charging': state == BatteryState.charging,
        };
      default:
        return {'error': 'unknown tool: $name'};
    }
  }

  /// DuckDuckGo Lite endpoint — no API key, no account, free. Parsed with
  /// regex because the response is stable server-rendered HTML; a failure
  /// degrades to an error result rather than crashing the tool loop.
  static Future<Map<String, dynamic>> _webSearch(String query) async {
    if (query.trim().isEmpty) return {'error': 'empty query'};
    try {
      final uri = Uri.https('lite.duckduckgo.com', '/lite/', {'q': query});
      final response = await http
          .get(uri, headers: {'User-Agent': 'Mozilla/5.0 (Linux; Android 14)'})
          .timeout(const Duration(seconds: 15));
      if (response.statusCode != 200) {
        return {'error': 'search failed (HTTP ${response.statusCode})'};
      }
      return parseDuckDuckGoLite(response.body);
    } catch (e) {
      return {'error': 'search unavailable: $e'};
    }
  }

  /// Parser split out for unit testing against captured HTML.
  static Map<String, dynamic> parseDuckDuckGoLite(String body) {
    final links = RegExp(
      'href="([^"]*uddg=([^&"]+)[^"]*)"\\s+class=\'result-link\'>(.*?)</a>',
      dotAll: true,
    ).allMatches(body).toList();
    final snippets = RegExp(
      "class='result-snippet'>(.*?)</td>",
      dotAll: true,
    ).allMatches(body).toList();
    if (links.isEmpty) return {'error': 'no results found'};
    final results = <Map<String, String>>[];
    for (var i = 0; i < links.length && i < 4; i++) {
      results.add({
        'title': _stripHtml(links[i].group(3)!),
        'snippet':
            i < snippets.length ? _stripHtml(snippets[i].group(1)!) : '',
        'url': Uri.decodeFull(links[i].group(2)!),
      });
    }
    return {'results': results};
  }

  static String _stripHtml(String html) => html
      .replaceAll(RegExp('<[^>]+>'), '')
      .replaceAll('&amp;', '&')
      .replaceAll('&#x27;', "'")
      .replaceAll('&quot;', '"')
      .replaceAll(RegExp('\\s+'), ' ')
      .trim();

  /// Recursive-descent evaluator for + - * / % ^ ( ) and numeric literals.
  static double _eval(String input) => _Parser(_tokenize(input)).parse();

  static double _pow(double base, double exp) => math.pow(base, exp).toDouble();

  static List<String> _tokenize(String input) {
    final tokens = <String>[];
    final buf = StringBuffer();
    void flush() {
      if (buf.isNotEmpty) {
        tokens.add(buf.toString());
        buf.clear();
      }
    }

    for (final ch in input.split('')) {
      if (ch.trim().isEmpty) {
        flush();
      } else if ('+-*/%^()'.contains(ch)) {
        flush();
        tokens.add(ch);
      } else {
        buf.write(ch);
      }
    }
    flush();
    return tokens;
  }
}

class _Parser {
  _Parser(this.tokens);

  final List<String> tokens;
  int pos = 0;

  double parse() {
    final result = _expr();
    if (pos != tokens.length) throw const FormatException('trailing input');
    return result;
  }

  double _expr() {
    var value = _term();
    while (pos < tokens.length && (tokens[pos] == '+' || tokens[pos] == '-')) {
      final op = tokens[pos++];
      final rhs = _term();
      value = op == '+' ? value + rhs : value - rhs;
    }
    return value;
  }

  double _term() {
    var value = _factor();
    while (pos < tokens.length &&
        (tokens[pos] == '*' || tokens[pos] == '/' || tokens[pos] == '%')) {
      final op = tokens[pos++];
      final rhs = _factor();
      value = op == '*'
          ? value * rhs
          : op == '/'
              ? value / rhs
              : value % rhs;
    }
    return value;
  }

  double _factor() {
    final base = _unary();
    if (pos < tokens.length && tokens[pos] == '^') {
      pos++;
      return NovaTools._pow(base, _factor());
    }
    return base;
  }

  double _unary() {
    if (pos < tokens.length && tokens[pos] == '-') {
      pos++;
      return -_unary();
    }
    if (pos < tokens.length && tokens[pos] == '+') {
      pos++;
      return _unary();
    }
    if (pos >= tokens.length) throw const FormatException('unexpected end');
    final t = tokens[pos++];
    if (t == '(') {
      final v = _expr();
      if (pos >= tokens.length || tokens[pos] != ')') {
        throw const FormatException('missing )');
      }
      pos++;
      return v;
    }
    final v = double.tryParse(t);
    if (v == null) throw FormatException('bad token: $t');
    return v;
  }
}
