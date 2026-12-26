package ca.dutiva.nova.data.backup

import androidx.room.Room
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaDocument
import ca.dutiva.nova.data.NovaMessage
import ca.dutiva.nova.data.NovaMood
import ca.dutiva.nova.data.NovaRepository
import ca.dutiva.nova.data.db.NovaDatabase
import ca.dutiva.nova.data.db.NovaDatabaseEncryption
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NovaBackupInstrumentedTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val sourceName = "nova-backup-source-test.db"
  private val targetName = "nova-backup-target-test.db"

  @After
  fun cleanup() {
    listOf(sourceName, targetName).forEach { name ->
      val file = context.getDatabasePath(name)
      deleteWithSidecars(file)
    }
    context.getSharedPreferences("nova_native_prefs", 0).edit().clear().commit()
    context.getSharedPreferences("nova-backup-source-security-test", 0).edit().clear().commit()
    context.getSharedPreferences("nova-backup-target-security-test", 0).edit().clear().commit()
  }

  @Test
  fun encryptedSqlCipherBackupRestoresIntoFreshEncryptedSqlCipherStore() {
    cleanup()
    context.getSharedPreferences("nova_native_prefs", 0).edit().clear().commit()
    val source = encryptedDatabase(sourceName, "nova-backup-source-security-test", "nova-backup-source-wrap-test")
    val sourceRepo = NovaRepository(context, source)
    populate(sourceRepo)
    val backupRepo = NovaBackupRepository(sourceRepo)

    val passphrase = "correct horse battery staple".toCharArray()
    val backup = runBlocking { backupRepo.collect() }
    val encryptedBackup = NovaLocalBackupCodec.encrypt(backup, passphrase)
    assertFalse(encryptedBackup.contains("encrypted backup restore"))
    source.close()

    val target = encryptedDatabase(targetName, "nova-backup-target-security-test", "nova-backup-target-wrap-test")
    val targetRepo = NovaRepository(context, target)
    val decoded = NovaLocalBackupCodec.decrypt(encryptedBackup, passphrase)
    val summary = runBlocking { NovaBackupRepository(targetRepo).restore(decoded) }

    assertTrue(summary.restoredRows > 0)
    assertEquals("encrypted backup restore", targetRepo.loadConversations().single().messages.single().text)
    assertEquals(listOf("portable fact"), targetRepo.loadMemories())
    assertEquals(listOf(NovaMood(1000, 5, "well")), targetRepo.loadMoods())
    assertEquals("body", targetRepo.loadDocuments().single().content)
    assertEquals(listOf("deleted-chat"), targetRepo.loadDeletedConversationIds())
    assertEquals("Backup Tester", targetRepo.assistantName)
    target.close()
    passphrase.fill('\u0000')
  }

  private fun encryptedDatabase(name: String, prefsName: String, alias: String): NovaDatabase {
    val factory = NovaDatabaseEncryption.prepareAndCreateFactory(
      context,
      databaseName = name,
      prefsName = prefsName,
      wrappingKeyAlias = alias,
    )
    return Room.databaseBuilder(context, NovaDatabase::class.java, name)
      .openHelperFactory(factory)
      .allowMainThreadQueries()
      .build()
  }

  private fun populate(repo: NovaRepository) {
    repo.assistantName = "Backup Tester"
    repo.saveConversations(
      listOf(
        NovaConversation(
          id = "chat1",
          title = "Portable chat",
          createdAt = 1000,
          updatedAt = 1200,
          messages = listOf(
            NovaMessage(id = "message1", role = "assistant", text = "encrypted backup restore", createdAt = 1100),
          ),
        ),
      ),
    )
    repo.saveMemories(listOf("portable fact"))
    repo.saveMoods(listOf(NovaMood(1000, 5, "well")))
    repo.saveDocuments(listOf(NovaDocument("doc.txt", "body")))
    repo.recordDeletedConversation("deleted-chat")
  }

  private fun deleteWithSidecars(file: File) {
    listOf(file, File(file.path + "-wal"), File(file.path + "-shm"), File(file.path + "-journal")).forEach {
      if (it.exists()) it.delete()
    }
  }
}
