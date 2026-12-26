package ca.dutiva.nova.data.backup

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ca.dutiva.nova.data.NovaAnnotation
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaDocument
import ca.dutiva.nova.data.NovaMessage
import ca.dutiva.nova.data.NovaMood
import ca.dutiva.nova.data.NovaRepository
import ca.dutiva.nova.data.db.MemoryEntity
import ca.dutiva.nova.data.db.NovaDatabase
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NovaBackupRepositoryTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val databases = mutableListOf<NovaDatabase>()

    @After
    fun cleanup() {
        databases.forEach { it.close() }
        context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE).edit().clear().commit()
    }

    @Test
    fun encryptedBackupRestoresRowsAndNonSecretSettingsIntoFreshStore() = runBlocking<Unit> {
        val (_, sourceBackup) = populatedSource()
        val backup = sourceBackup.collect()
        val passphrase = "correct horse battery staple".toCharArray()
        val encrypted = NovaLocalBackupCodec.encrypt(backup, passphrase)

        assertFalse(encrypted.contains("private backup text"))
        assertFalse(encrypted.contains("remember this fact"))
        assertTrue(NovaBackupCrypto.isEncryptedBackup(encrypted))

        context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE).edit().clear().commit()
        val targetDb = inMemoryDatabase()
        val targetRepo = NovaRepository(context, targetDb)
        val targetBackup = NovaBackupRepository(targetRepo)
        val decoded = NovaLocalBackupCodec.decrypt(encrypted, passphrase)
        val summary = targetBackup.restore(decoded)

        assertTrue(summary.restoredRows > 0)
        assertEquals(listOf("remember this fact"), targetRepo.loadMemories())
        assertEquals(listOf("doc.txt"), targetRepo.loadDocuments().map { it.name })
        assertEquals("document body", targetRepo.loadDocuments().single().content)
        assertEquals(listOf("c1"), targetRepo.loadConversations().map { it.id })
        assertEquals("private backup text", targetRepo.loadConversations().single().messages.single().text)
        assertEquals(listOf(NovaMood(1000, 4, "calm")), targetRepo.loadMoods())
        assertEquals(listOf("deleted-c"), targetRepo.loadDeletedConversationIds())
        assertEquals("Restored Assistant", targetRepo.assistantName)
        assertEquals("ocean", targetRepo.accentTint)
        assertTrue(targetRepo.webSearch)
        assertFalse(targetRepo.cloudSyncEnabled)

        val second = targetBackup.restore(decoded)
        assertEquals(0, second.restoredRows)
        assertTrue(second.existingRowsKept > 0)
    }

    @Test
    fun wrongPassphraseTamperingAndPlaintextBackupsFailClosed() = runBlocking<Unit> {
        val (_, sourceBackup) = populatedSource()
        val backup = sourceBackup.collect()
        val encrypted = NovaLocalBackupCodec.encrypt(backup, "correct horse battery staple".toCharArray())

        assertThrows(BackupAuthenticationException::class.java) {
            NovaLocalBackupCodec.decrypt(encrypted, "wrong passphrase".toCharArray())
        }
        val tampered = encrypted.dropLast(8) + "AAAAAAA="
        assertThrows(BackupAuthenticationException::class.java) {
            NovaLocalBackupCodec.decrypt(tampered, "correct horse battery staple".toCharArray())
        }
        assertThrows(BackupValidationException::class.java) {
            NovaLocalBackupCodec.decrypt("{\"format\":\"nova-android-local-backup\"}", "correct horse battery staple".toCharArray())
        }
    }

    @Test
    fun conflictingExistingRowRollsBackEntireDatabaseRestore() = runBlocking<Unit> {
        val (_, sourceBackup) = populatedSource()
        val backup = sourceBackup.collect()

        context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE).edit().clear().commit()
        val targetDb = inMemoryDatabase()
        val targetRepo = NovaRepository(context, targetDb)
        val targetBackup = NovaBackupRepository(targetRepo)
        targetBackup.restore(backup)

        targetRepo.saveConversations(
            listOf(
                NovaConversation(
                    id = "c1",
                    title = "changed locally",
                    createdAt = 1000,
                    updatedAt = 1200,
                    messages = listOf(NovaMessage(id = "m1", role = "user", text = "private backup text", createdAt = 1100)),
                ),
            ),
        )
        val conflicting = backup.copy(
            memories = backup.memories + MemoryEntity("must not appear", 99),
        )

        assertThrows(NovaBackupRestoreConflictException::class.java) {
            runBlocking { targetBackup.restore(conflicting) }
        }
        assertFalse(targetRepo.loadMemories().contains("must not appear"))
        assertEquals("changed locally", targetRepo.loadConversations().single().title)
    }

    @Test
    fun malformedOrphanedRowsAndUnknownCollectionsAreRejected() = runBlocking<Unit> {
        val (_, sourceBackup) = populatedSource()
        val backup = sourceBackup.collect()
        val orphan = backup.copy(messages = backup.messages.map { it.copy(conversationId = "missing-conversation") })

        assertThrows(IllegalArgumentException::class.java) {
            orphan.validate()
        }
        assertThrows(IllegalArgumentException::class.java) {
            NovaLocalBackupCodec.encrypt(orphan, "correct horse battery staple".toCharArray())
        }
    }

    private fun populatedSource(): Pair<NovaRepository, NovaBackupRepository> {
        context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE).edit().clear().commit()
        val sourceDb = inMemoryDatabase()
        val sourceRepo = NovaRepository(context, sourceDb)
        sourceRepo.assistantName = "Restored Assistant"
        sourceRepo.accentTint = "ocean"
        sourceRepo.webSearch = true
        sourceRepo.cloudSyncEnabled = true
        sourceRepo.saveConversations(
            listOf(
                NovaConversation(
                    id = "c1",
                    title = "Backup chat",
                    createdAt = 1000,
                    updatedAt = 1200,
                    pinned = true,
                    instructions = "Be brief",
                    messages = listOf(
                        NovaMessage(id = "m1", role = "user", text = "private backup text", createdAt = 1100),
                    ),
                ),
            ),
        )
        sourceRepo.saveMemories(listOf("remember this fact"))
        sourceRepo.saveMoods(listOf(NovaMood(1000, 4, "calm")))
        sourceRepo.saveDocuments(
            listOf(
                NovaDocument(
                    "doc.txt",
                    "document body",
                    annotations = listOf(
                        NovaAnnotation(
                            id = "a1",
                            kind = "highlight",
                            color = "teal",
                            page = 2,
                            x = 0.1f,
                            y = 0.2f,
                            width = 0.3f,
                            height = 0.4f,
                            quote = "quoted",
                            note = "note",
                            createdAt = 1500,
                        ),
                    ),
                ),
            ),
        )
        sourceRepo.recordDeletedConversation("deleted-c")
        return sourceRepo to NovaBackupRepository(sourceRepo)
    }

    private fun inMemoryDatabase(): NovaDatabase =
        Room.inMemoryDatabaseBuilder(context, NovaDatabase::class.java)
            .allowMainThreadQueries()
            .build()
            .also(databases::add)
}
