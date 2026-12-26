package ca.dutiva.nova.data.db

import android.content.Context
import androidx.room.Dao
import androidx.room.Database
import androidx.room.Entity
import androidx.room.ForeignKey
import androidx.room.Index
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.PrimaryKey
import androidx.room.Query
import androidx.room.Room
import androidx.room.RoomDatabase
import androidx.room.Transaction

object TombstoneKind {
    const val CONVERSATION = "conversation"
    const val DOCUMENT = "document"
    const val MEMORY = "memory"
}

object StorageMeta {
    const val LEGACY_IMPORT_COMPLETE = "legacy_import_complete"
}

@Entity(tableName = "conversations")
data class ConversationEntity(
    @PrimaryKey val id: String,
    val position: Int,
    val title: String,
    val createdAt: Long,
    val updatedAt: Long,
    val pinned: Boolean,
    val instructions: String?,
)

@Entity(
    tableName = "messages",
    primaryKeys = ["conversationId", "id"],
    foreignKeys = [
        ForeignKey(
            entity = ConversationEntity::class,
            parentColumns = ["id"],
            childColumns = ["conversationId"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index(value = ["conversationId", "position"])],
)
data class MessageEntity(
    val conversationId: String,
    val id: String,
    val position: Int,
    val role: String,
    val text: String,
    val sourcesJson: String,
    val isError: Boolean,
    val createdAt: Long,
    val imageDataUrl: String?,
)

@Entity(tableName = "legacy_messages")
data class LegacyMessageEntity(
    @PrimaryKey val id: String,
    val position: Int,
    val role: String,
    val text: String,
    val sourcesJson: String,
    val isError: Boolean,
)

@Entity(tableName = "memories")
data class MemoryEntity(
    @PrimaryKey val fact: String,
    val position: Int,
)

@Entity(tableName = "moods")
data class MoodEntity(
    @PrimaryKey(autoGenerate = true) val rowId: Long = 0,
    val position: Int,
    val at: Long,
    val mood: Int,
    val note: String,
)

@Entity(tableName = "documents")
data class DocumentEntity(
    @PrimaryKey val name: String,
    val position: Int,
    val content: String,
)

@Entity(
    tableName = "annotations",
    primaryKeys = ["documentName", "id"],
    foreignKeys = [
        ForeignKey(
            entity = DocumentEntity::class,
            parentColumns = ["name"],
            childColumns = ["documentName"],
            onDelete = ForeignKey.CASCADE,
        ),
    ],
    indices = [Index(value = ["documentName", "position"])],
)
data class AnnotationEntity(
    val documentName: String,
    val id: String,
    val position: Int,
    val kind: String,
    val color: String,
    val page: Int?,
    val x: Float?,
    val y: Float?,
    val width: Float?,
    val height: Float?,
    val quote: String?,
    val note: String,
    val createdAt: Long,
)

@Entity(tableName = "tombstones", primaryKeys = ["kind", "value"])
data class TombstoneEntity(
    val kind: String,
    val value: String,
    val position: Int,
)

@Entity(tableName = "storage_meta")
data class StorageMetaEntity(
    @PrimaryKey val key: String,
    val value: String,
)

@Dao
interface NovaDao {
    @Query("SELECT * FROM conversations ORDER BY position ASC")
    suspend fun conversations(): List<ConversationEntity>

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId ORDER BY position ASC")
    suspend fun messages(conversationId: String): List<MessageEntity>

    @Query("SELECT * FROM legacy_messages ORDER BY position ASC")
    suspend fun legacyMessages(): List<LegacyMessageEntity>

    @Query("SELECT * FROM memories ORDER BY position ASC")
    suspend fun memories(): List<MemoryEntity>

    @Query("SELECT * FROM moods ORDER BY position ASC")
    suspend fun moods(): List<MoodEntity>

    @Query("SELECT * FROM documents ORDER BY position ASC")
    suspend fun documents(): List<DocumentEntity>

    @Query("SELECT * FROM annotations WHERE documentName = :documentName ORDER BY position ASC")
    suspend fun annotations(documentName: String): List<AnnotationEntity>

    @Query("SELECT * FROM tombstones WHERE kind = :kind ORDER BY position ASC")
    suspend fun tombstones(kind: String): List<TombstoneEntity>

    @Query("SELECT * FROM annotations ORDER BY documentName ASC, position ASC")
    suspend fun allAnnotations(): List<AnnotationEntity>

    @Query("SELECT * FROM tombstones ORDER BY position ASC")
    suspend fun allTombstones(): List<TombstoneEntity>

    @Query("SELECT * FROM storage_meta ORDER BY key ASC")
    suspend fun allStorageMeta(): List<StorageMetaEntity>

    @Query("SELECT value FROM storage_meta WHERE key = :key")
    suspend fun storageMeta(key: String): String?

    @Query("SELECT * FROM conversations WHERE id = :id")
    suspend fun conversation(id: String): ConversationEntity?

    @Query("SELECT * FROM messages WHERE conversationId = :conversationId AND id = :id")
    suspend fun message(conversationId: String, id: String): MessageEntity?

    @Query("SELECT * FROM legacy_messages WHERE id = :id")
    suspend fun legacyMessage(id: String): LegacyMessageEntity?

    @Query("SELECT * FROM memories WHERE fact = :fact")
    suspend fun memory(fact: String): MemoryEntity?

    @Query("SELECT * FROM moods WHERE rowId = :rowId")
    suspend fun mood(rowId: Long): MoodEntity?

    @Query("SELECT * FROM documents WHERE name = :name")
    suspend fun document(name: String): DocumentEntity?

    @Query("SELECT * FROM annotations WHERE documentName = :documentName AND id = :id")
    suspend fun annotation(documentName: String, id: String): AnnotationEntity?

    @Query("SELECT * FROM tombstones WHERE kind = :kind AND value = :value")
    suspend fun tombstone(kind: String, value: String): TombstoneEntity?

    @Query("SELECT * FROM storage_meta WHERE key = :key")
    suspend fun storageMetaRow(key: String): StorageMetaEntity?

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertConversations(items: List<ConversationEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMessages(items: List<MessageEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertLegacyMessages(items: List<LegacyMessageEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMemories(items: List<MemoryEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertMoods(items: List<MoodEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertDocuments(items: List<DocumentEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertAnnotations(items: List<AnnotationEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertTombstones(items: List<TombstoneEntity>)

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insertStorageMeta(items: List<StorageMetaEntity>)

    @Insert(onConflict = OnConflictStrategy.IGNORE)
    suspend fun insertTombstone(item: TombstoneEntity): Long

    @Query("SELECT COALESCE(MAX(position), -1) + 1 FROM tombstones")
    suspend fun nextTombstonePosition(): Int

    @Query("DELETE FROM conversations")
    suspend fun deleteConversations()

    @Query("DELETE FROM messages")
    suspend fun deleteMessages()

    @Query("DELETE FROM legacy_messages")
    suspend fun deleteLegacyMessages()

    @Query("DELETE FROM memories")
    suspend fun deleteMemories()

    @Query("DELETE FROM moods")
    suspend fun deleteMoods()

    @Query("DELETE FROM annotations")
    suspend fun deleteAnnotations()

    @Query("DELETE FROM documents")
    suspend fun deleteDocuments()

    @Query("DELETE FROM tombstones WHERE kind = :kind")
    suspend fun deleteTombstones(kind: String)

    @Query("DELETE FROM tombstones WHERE kind = :kind AND value = :value")
    suspend fun deleteTombstone(kind: String, value: String)

    @Transaction
    suspend fun replaceConversations(
        conversations: List<ConversationEntity>,
        messages: List<MessageEntity>,
    ) {
        deleteMessages()
        deleteConversations()
        insertConversations(conversations)
        insertMessages(messages)
    }

    @Transaction
    suspend fun replaceLegacyMessages(items: List<LegacyMessageEntity>) {
        deleteLegacyMessages()
        insertLegacyMessages(items)
    }

    @Transaction
    suspend fun replaceMemories(items: List<MemoryEntity>) {
        deleteMemories()
        insertMemories(items)
    }

    @Transaction
    suspend fun replaceMoods(items: List<MoodEntity>) {
        deleteMoods()
        insertMoods(items)
    }

    @Transaction
    suspend fun replaceDocuments(
        documents: List<DocumentEntity>,
        annotations: List<AnnotationEntity>,
    ) {
        deleteAnnotations()
        deleteDocuments()
        insertDocuments(documents)
        insertAnnotations(annotations)
    }

    @Transaction
    suspend fun replaceTombstones(kind: String, items: List<TombstoneEntity>) {
        deleteTombstones(kind)
        insertTombstones(items)
    }

    @Transaction
    suspend fun addTombstone(kind: String, value: String) {
        insertTombstone(TombstoneEntity(kind, value, nextTombstonePosition()))
    }

    @Transaction
    suspend fun importLegacy(
        conversations: List<ConversationEntity>,
        messages: List<MessageEntity>,
        legacyMessages: List<LegacyMessageEntity>,
        memories: List<MemoryEntity>,
        moods: List<MoodEntity>,
        documents: List<DocumentEntity>,
        annotations: List<AnnotationEntity>,
        tombstones: List<TombstoneEntity>,
    ) {
        deleteMessages()
        deleteConversations()
        deleteLegacyMessages()
        deleteMemories()
        deleteMoods()
        deleteAnnotations()
        deleteDocuments()
        deleteTombstones(TombstoneKind.CONVERSATION)
        deleteTombstones(TombstoneKind.DOCUMENT)
        deleteTombstones(TombstoneKind.MEMORY)
        insertConversations(conversations)
        insertMessages(messages)
        insertLegacyMessages(legacyMessages)
        insertMemories(memories)
        insertMoods(moods)
        insertDocuments(documents)
        insertAnnotations(annotations)
        insertTombstones(tombstones)
        insertStorageMeta(listOf(StorageMetaEntity(StorageMeta.LEGACY_IMPORT_COMPLETE, "true")))
    }
}

@Database(
    entities = [
        ConversationEntity::class,
        MessageEntity::class,
        LegacyMessageEntity::class,
        MemoryEntity::class,
        MoodEntity::class,
        DocumentEntity::class,
        AnnotationEntity::class,
        TombstoneEntity::class,
        StorageMetaEntity::class,
    ],
    version = 1,
    exportSchema = true,
)
abstract class NovaDatabase : RoomDatabase() {
    abstract fun dao(): NovaDao

    companion object {
        @Volatile
        private var instance: NovaDatabase? = null

        fun get(context: Context): NovaDatabase = instance ?: synchronized(this) {
            instance ?: Room.databaseBuilder(
                context.applicationContext,
                NovaDatabase::class.java,
                "nova.db",
            )
                .openHelperFactory(NovaDatabaseEncryption.prepareAndCreateFactory(context.applicationContext))
                .setJournalMode(RoomDatabase.JournalMode.WRITE_AHEAD_LOGGING)
                .build().also { instance = it }
        }
    }
}
