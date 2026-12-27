package ca.dutiva.nova.data.db

import android.database.sqlite.SQLiteDatabase
import androidx.room.Room
import androidx.sqlite.db.SupportSQLiteOpenHelper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class NovaDatabaseEncryptionMigrationTest {
  private val context = InstrumentationRegistry.getInstrumentation().targetContext
  private val databaseName = "nova-migration-test.db"
  private val database = context.getDatabasePath(databaseName)

  @After
  fun cleanup() {
    deleteWithSidecars(database)
    deleteWithSidecars(retiredFile())
    deleteWithSidecars(encryptingFile())
    context.getSharedPreferences("nova-security-instrumented-test", 0).edit().clear().commit()
  }

  @Test
  fun plaintextRoomDatabaseMigratesToVerifiableEncryptedSqlCipherStore() {
    cleanup()
    createPlaintextRoomDatabase()

    val factory = prepareFactory()

    assertMigratedFiles()
    assertMigratedRoomReadable(factory)
  }

  @Test
  fun interruptedMigrationDiscardsIncompleteCandidateAndRetriesFromPlaintext() {
    cleanup()
    createPlaintextRoomDatabase()
    assertTrue(database.renameTo(retiredFile()))
    encryptingFile().writeBytes(byteArrayOf(1, 2, 3, 4))

    val factory = prepareFactory()

    assertMigratedFiles()
    assertMigratedRoomReadable(factory)
  }

  private fun createPlaintextRoomDatabase() {
    database.parentFile?.mkdirs()
    SQLiteDatabase.openDatabase(
      database.absolutePath,
      null as SQLiteDatabase.CursorFactory?,
      SQLiteDatabase.CREATE_IF_NECESSARY,
    ).use { plaintext ->
      plaintext.enableWriteAheadLogging()
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `conversations` (`id` TEXT NOT NULL, `position` INTEGER NOT NULL, `title` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, `updatedAt` INTEGER NOT NULL, `pinned` INTEGER NOT NULL, `instructions` TEXT, PRIMARY KEY(`id`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `messages` (`conversationId` TEXT NOT NULL, `id` TEXT NOT NULL, `position` INTEGER NOT NULL, `role` TEXT NOT NULL, `text` TEXT NOT NULL, `sourcesJson` TEXT NOT NULL, `isError` INTEGER NOT NULL, `createdAt` INTEGER NOT NULL, `imageDataUrl` TEXT, PRIMARY KEY(`conversationId`, `id`), FOREIGN KEY(`conversationId`) REFERENCES `conversations`(`id`) ON UPDATE NO ACTION ON DELETE CASCADE );")
      plaintext.execSQL("CREATE INDEX IF NOT EXISTS `index_messages_conversationId_position` ON `messages` (`conversationId`, `position`);")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `legacy_messages` (`id` TEXT NOT NULL, `position` INTEGER NOT NULL, `role` TEXT NOT NULL, `text` TEXT NOT NULL, `sourcesJson` TEXT NOT NULL, `isError` INTEGER NOT NULL, PRIMARY KEY(`id`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `memories` (`fact` TEXT NOT NULL, `position` INTEGER NOT NULL, PRIMARY KEY(`fact`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `moods` (`rowId` INTEGER PRIMARY KEY AUTOINCREMENT NOT NULL, `position` INTEGER NOT NULL, `at` INTEGER NOT NULL, `mood` INTEGER NOT NULL, `note` TEXT NOT NULL);")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `documents` (`name` TEXT NOT NULL, `position` INTEGER NOT NULL, `content` TEXT NOT NULL, PRIMARY KEY(`name`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `annotations` (`documentName` TEXT NOT NULL, `id` TEXT NOT NULL, `position` INTEGER NOT NULL, `kind` TEXT NOT NULL, `color` TEXT NOT NULL, `page` INTEGER, `x` REAL, `y` REAL, `width` REAL, `height` REAL, `quote` TEXT, `note` TEXT NOT NULL, `createdAt` INTEGER NOT NULL, PRIMARY KEY(`documentName`, `id`), FOREIGN KEY(`documentName`) REFERENCES `documents`(`name`) ON UPDATE NO ACTION ON DELETE CASCADE );")
      plaintext.execSQL("CREATE INDEX IF NOT EXISTS `index_annotations_documentName_position` ON `annotations` (`documentName`, `position`);")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `tombstones` (`kind` TEXT NOT NULL, `value` TEXT NOT NULL, `position` INTEGER NOT NULL, PRIMARY KEY(`kind`, `value`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS `storage_meta` (`key` TEXT NOT NULL, `value` TEXT NOT NULL, PRIMARY KEY(`key`));")
      plaintext.execSQL("CREATE TABLE IF NOT EXISTS room_master_table (id INTEGER PRIMARY KEY,identity_hash TEXT);")
      plaintext.execSQL("INSERT OR REPLACE INTO room_master_table (id,identity_hash) VALUES(42,'af417672088dcf14639ec0d6f1c673cd');")
      plaintext.execSQL("INSERT INTO conversations(id, position, title, createdAt, updatedAt, pinned, instructions) VALUES('conversation1',0,'Migrated chat',1,2,1,'Be brief');")
      plaintext.execSQL("INSERT INTO messages(conversationId, id, position, role, text, sourcesJson, isError, createdAt, imageDataUrl) VALUES('conversation1','message1',0,'user','encrypted migration','[]',0,3,NULL);")
      plaintext.execSQL("INSERT INTO legacy_messages(id, position, role, text, sourcesJson, isError) VALUES('legacy1',0,'assistant','legacy response','[]',0);")
      plaintext.execSQL("INSERT INTO memories(fact, position) VALUES('remembered fact',0);")
      plaintext.execSQL("INSERT INTO moods(position, at, mood, note) VALUES(0,4,5,'calm');")
      plaintext.execSQL("INSERT INTO documents(name, position, content) VALUES('document.txt',0,'document body');")
      plaintext.execSQL("INSERT INTO annotations(documentName, id, position, kind, color, page, x, y, width, height, quote, note, createdAt) VALUES('document.txt','annotation1',0,'highlight','teal',2,1.0,2.0,3.0,4.0,'quoted','note',5);")
      plaintext.execSQL("INSERT INTO tombstones(kind, value, position) VALUES('conversation','deleted-conversation',0);")
      plaintext.execSQL("INSERT INTO storage_meta(key, value) VALUES('legacy_import_complete','true');")
      plaintext.execSQL("PRAGMA user_version = 1;")
    }
    assertTrue(NovaDatabaseEncryption.isPlaintextSqliteFile(database))
  }

  private fun prepareFactory(): SupportSQLiteOpenHelper.Factory =
    NovaDatabaseEncryption.prepareAndCreateFactory(
      context,
      databaseName = databaseName,
      prefsName = "nova-security-instrumented-test",
      wrappingKeyAlias = "nova-db-wrap-instrumented-test",
    )

  private fun assertMigratedFiles() {
    assertTrue(database.exists())
    assertFalse(NovaDatabaseEncryption.isPlaintextSqliteFile(database))
    assertFalse(retiredFile().exists())
    assertFalse(encryptingFile().exists())
  }

  private fun assertMigratedRoomReadable(factory: SupportSQLiteOpenHelper.Factory) {
    val encryptedRoom = Room.databaseBuilder(context, NovaDatabase::class.java, databaseName)
      .openHelperFactory(factory)
      .allowMainThreadQueries()
      .build()
    try {
      runBlocking {
        val dao = encryptedRoom.dao()
        val conversation = dao.conversations().single()
        assertEquals("conversation1", conversation.id)
        assertEquals("Migrated chat", conversation.title)
        assertTrue(conversation.pinned)
        assertEquals("encrypted migration", dao.messages("conversation1").single().text)
        assertEquals("legacy response", dao.legacyMessages().single().text)
        assertEquals("remembered fact", dao.memories().single().fact)
        assertEquals("calm", dao.moods().single().note)
        assertEquals("document body", dao.documents().single().content)
        assertEquals("quoted", dao.annotations("document.txt").single().quote)
        assertEquals("deleted-conversation", dao.tombstones(TombstoneKind.CONVERSATION).single().value)
        assertEquals("true", dao.storageMeta(StorageMeta.LEGACY_IMPORT_COMPLETE))
      }
    } finally {
      encryptedRoom.close()
    }
  }

  private fun retiredFile() = File(database.absolutePath + ".pre-encryption")
  private fun encryptingFile() = File(database.absolutePath + ".encrypting")

  private fun deleteWithSidecars(file: File) {
    listOf(
      File(file.absolutePath + "-wal"),
      File(file.absolutePath + "-shm"),
      File(file.absolutePath + "-journal"),
      file,
    ).forEach { it.delete() }
  }
}
