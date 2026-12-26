package ca.dutiva.nova.data.backup

import androidx.room.withTransaction
import ca.dutiva.nova.data.NovaRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

internal data class NovaBackupRestoreSummary(
    val restoredRows: Int,
    val existingRowsKept: Int,
)

internal class NovaBackupRestoreConflictException(message: String) : IllegalStateException(message)

internal class NovaBackupRepository(
    private val repository: NovaRepository,
) {
    private val database = repository.backupDatabase
    private val dao = database.dao()

    suspend fun collect(): NovaLocalBackup = withContext(Dispatchers.IO) {
        database.withTransaction {
            val conversations = dao.conversations()
            NovaLocalBackup(
                createdAtMillis = System.currentTimeMillis(),
                settings = repository.collectBackupSettings(),
                conversations = conversations,
                messages = conversations.flatMap { dao.messages(it.id) },
                legacyMessages = dao.legacyMessages(),
                memories = dao.memories(),
                moods = dao.moods(),
                documents = dao.documents(),
                annotations = dao.allAnnotations(),
                tombstones = dao.allTombstones(),
                storageMeta = dao.allStorageMeta(),
            ).also { it.validate() }
        }
    }

    /**
     * Non-destructive atomic restore: missing rows are inserted, identical rows are kept,
     * and any conflicting row refuses the whole database restore before settings are applied.
     */
    suspend fun restore(backup: NovaLocalBackup): NovaBackupRestoreSummary = withContext(Dispatchers.IO) {
        backup.validate()
        var restored = 0
        var existing = 0
        database.withTransaction {
            for (row in backup.conversations) {
                when (val current = dao.conversation(row.id)) {
                    null -> {
                        dao.insertConversations(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("conversation", row.id, current, row)
                }
            }
            for (row in backup.messages) {
                when (val current = dao.message(row.conversationId, row.id)) {
                    null -> {
                        dao.insertMessages(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("message", "${row.conversationId}/${row.id}", current, row)
                }
            }
            for (row in backup.legacyMessages) {
                when (val current = dao.legacyMessage(row.id)) {
                    null -> {
                        dao.insertLegacyMessages(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("legacy message", row.id, current, row)
                }
            }
            for (row in backup.memories) {
                when (val current = dao.memory(row.fact)) {
                    null -> {
                        dao.insertMemories(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("memory", row.fact, current, row)
                }
            }
            for (row in backup.moods) {
                when (val current = dao.mood(row.rowId)) {
                    null -> {
                        dao.insertMoods(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("mood", row.rowId.toString(), current, row)
                }
            }
            for (row in backup.documents) {
                when (val current = dao.document(row.name)) {
                    null -> {
                        dao.insertDocuments(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("document", row.name, current, row)
                }
            }
            for (row in backup.annotations) {
                when (val current = dao.annotation(row.documentName, row.id)) {
                    null -> {
                        dao.insertAnnotations(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("annotation", "${row.documentName}/${row.id}", current, row)
                }
            }
            for (row in backup.tombstones) {
                when (val current = dao.tombstone(row.kind, row.value)) {
                    null -> {
                        dao.insertTombstones(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("tombstone", "${row.kind}/${row.value}", current, row)
                }
            }
            for (row in backup.storageMeta) {
                when (val current = dao.storageMetaRow(row.key)) {
                    null -> {
                        dao.insertStorageMeta(listOf(row))
                        restored++
                    }
                    row -> existing++
                    else -> conflict("storage metadata", row.key, current, row)
                }
            }
        }
        repository.restoreBackupSettings(backup.settings)
        NovaBackupRestoreSummary(restoredRows = restored, existingRowsKept = existing)
    }

    private fun conflict(label: String, id: String, current: Any, restored: Any): Nothing {
        throw NovaBackupRestoreConflictException(
            "The backup conflicts with an existing $label ($id). Nothing was restored.",
        )
    }
}
