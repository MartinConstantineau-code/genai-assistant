import 'package:path/path.dart' as p;
import 'package:sqflite/sqflite.dart';

import '../models/message.dart';

/// SQLite-backed conversation history. Everything stays on-device;
/// deleting a conversation removes its rows.
class HistoryStore {
  HistoryStore._();

  static const _messages = 'messages';
  static const _conversations = 'conversations';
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
        version: 4,
        onCreate: (db, _) async {
          await db.execute(
            'CREATE TABLE $_conversations('
            'id TEXT PRIMARY KEY, title TEXT, '
            'created_at INTEGER, updated_at INTEGER)',
          );
          await db.execute(
            'CREATE TABLE $_messages('
            'id TEXT PRIMARY KEY, conversation_id TEXT, role TEXT, text TEXT, '
            'created_at INTEGER, seq INTEGER, image_path TEXT, sources TEXT)',
          );
        },
        onUpgrade: (db, oldV, newV) async {
          if (oldV < 2) {
            await db.execute(
              'ALTER TABLE $_messages ADD COLUMN image_path TEXT',
            );
          }
          if (oldV < 3) {
            await db.execute(
              'CREATE TABLE $_conversations('
              'id TEXT PRIMARY KEY, title TEXT, '
              'created_at INTEGER, updated_at INTEGER)',
            );
            await db.execute(
              'ALTER TABLE $_messages ADD COLUMN conversation_id TEXT',
            );
            // Legacy rows all belong to one migrated conversation —
            // but only create it when there actually are any.
            final count =
                Sqflite.firstIntValue(
                  await db.rawQuery('SELECT COUNT(*) FROM $_messages'),
                ) ??
                0;
            if (count == 0) return;
            const legacyId = 'conv_legacy';
            final now = DateTime.now().millisecondsSinceEpoch;
            await db.insert(_conversations, {
              'id': legacyId,
              'title': 'Conversation',
              'created_at': now,
              'updated_at': now,
            });
            await db.update(_messages, {'conversation_id': legacyId});
          }
          if (oldV < 4) {
            await db.execute(
              'ALTER TABLE $_messages ADD COLUMN sources TEXT',
            );
          }
        },
      );
    } catch (_) {
      _unavailable = true;
      return null;
    }
  }

  Future<List<ConversationMeta>> loadConversations() async {
    final db = await _open();
    if (db == null) return [];
    final rows = await db.query(_conversations, orderBy: 'updated_at DESC');
    return [
      for (final r in rows)
        ConversationMeta(
          id: r['id'] as String,
          title: r['title'] as String,
          updatedAt: DateTime.fromMillisecondsSinceEpoch(
            r['updated_at'] as int,
          ),
        ),
    ];
  }

  Future<void> upsertConversation(String id, String title) async {
    final db = await _open();
    if (db == null) return;
    final now = DateTime.now().millisecondsSinceEpoch;
    await db.insert(_conversations, {
      'id': id,
      'title': title,
      'created_at': now,
      'updated_at': now,
    }, conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> touchConversation(String id) async {
    final db = await _open();
    if (db == null) return;
    await db.update(
      _conversations,
      {'updated_at': DateTime.now().millisecondsSinceEpoch},
      where: 'id = ?',
      whereArgs: [id],
    );
  }

  Future<void> deleteConversation(String id) async {
    final db = await _open();
    if (db == null) return;
    await db.delete(_messages, where: 'conversation_id = ?', whereArgs: [id]);
    await db.delete(_conversations, where: 'id = ?', whereArgs: [id]);
  }

  Future<List<ChatMessage>> load(String conversationId) async {
    final db = await _open();
    if (db == null) return [];
    final rows = await db.query(
      _messages,
      where: 'conversation_id = ?',
      whereArgs: [conversationId],
      orderBy: 'seq',
    );
    return [
      for (final r in rows)
        ChatMessage(
          id: r['id'] as String,
          role: MessageRole.values.byName(r['role'] as String),
          text: r['text'] as String,
          createdAt: DateTime.fromMillisecondsSinceEpoch(
            r['created_at'] as int,
          ),
          imagePath: r['image_path'] as String?,
          sources: (r['sources'] as String? ?? '')
              .split('\n')
              .where((s) => s.isNotEmpty)
              .toList(),
        ),
    ];
  }

  Future<void> upsert(ChatMessage m, String conversationId, int seq) async {
    final db = await _open();
    if (db == null) return;
    await db.insert(_messages, {
      'id': m.id,
      'conversation_id': conversationId,
      'role': m.role.name,
      'text': m.text,
      'created_at': m.createdAt.millisecondsSinceEpoch,
      'seq': seq,
      'image_path': m.imagePath,
      'sources': m.sources.join('\n'),
    }, conflictAlgorithm: ConflictAlgorithm.replace);
  }

  Future<void> delete(String id) async {
    final db = await _open();
    if (db == null) return;
    await db.delete(_messages, where: 'id = ?', whereArgs: [id]);
  }
}

class ConversationMeta {
  ConversationMeta({
    required this.id,
    required this.title,
    required this.updatedAt,
  });

  final String id;
  final String title;
  final DateTime updatedAt;
}
