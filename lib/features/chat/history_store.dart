import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import '../models/message.dart';

/// SQLite-backed conversation history. Everything stays on-device;
/// clearing the conversation deletes the rows.
class HistoryStore {
  HistoryStore._();

  static const _table = 'messages';
  Database? _db;
  bool _unavailable = false;

  static final instance = HistoryStore._();

  /// Null when SQLite isn't available (tests, unsupported platforms) —
  /// history becomes a no-op rather than crashing the chat.
  Future<Database?> _open() async {
    if (_unavailable) return null;
    if (_db != null) return _db;
    try {
      return _db = await openDatabase(
        p.join(await getDatabasesPath(), 'chat_history.db'),
        version: 2,
        onUpgrade: (db, oldV, newV) async {
          if (oldV < 2) {
            await db.execute('ALTER TABLE $_table ADD COLUMN image_path TEXT');
          }
        },
        onCreate: (db, _) => db.execute(
          'CREATE TABLE $_table('
          'id TEXT PRIMARY KEY, role TEXT, text TEXT, '
          'created_at INTEGER, seq INTEGER, image_path TEXT)',
        ),
      );
    } catch (_) {
      _unavailable = true;
      return null;
    }
  }

  Future<List<ChatMessage>> load() async {
    final db = await _open();
    if (db == null) return [];
    final rows = await db.query(_table, orderBy: 'seq');
    return [
      for (final r in rows)
        ChatMessage(
          id: r['id'] as String,
          role: MessageRole.values.byName(r['role'] as String),
          text: r['text'] as String,
          createdAt: DateTime.fromMillisecondsSinceEpoch(
            r['created_at'] as int,
          ),
        ),
    ];
  }

  Future<void> upsert(ChatMessage m, int seq) async {
    final db = await _open();
    if (db == null) return;
    await db.insert(_table, {
      'id': m.id,
      'role': m.role.name,
      'text': m.text,
      'created_at': m.createdAt.millisecondsSinceEpoch,
      'seq': seq,
    }, conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> delete(String id) async {
    final db = await _open();
    if (db == null) return;
    await db.delete(_table, where: 'id = ?', whereArgs: [id]);
  }

  Future<void> clear() async {
    final db = await _open();
    if (db == null) return;
    await db.delete(_table);
  }
}
