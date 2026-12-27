package ca.dutiva.nova.data

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import ca.dutiva.nova.data.db.NovaDatabase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class NovaRepositoryStorageTest {
    @Test
    fun migratesLegacyPreferencesAndPersistsRelationalData() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val prefs = context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE)
        prefs.edit()
            .putString("memories", """["fact one","fact two"]""")
            .putString("moods", """[{"at":1000,"mood":4,"note":"calm"}]""")
            .putString("messages", """[{"id":"legacy-1","role":"user","text":"legacy hello","sources":["doc.txt"],"isError":false}]""")
            .putString(
                "conversations",
                """[{"id":"c1","title":"Chat","createdAt":1000,"updatedAt":2000,"pinned":true,"instructions":"Be brief","messages":[{"id":"m1","role":"user","text":"hello","createdAt":1100},{"id":"m2","role":"assistant","text":"hi","createdAt":1200,"error":false,"imageDataUrl":"data:image/png;base64,aa"}]}]""",
            )
            .putString(
                "documents",
                """[{"name":"doc.txt","content":"document body","annotations":[{"id":"a1","kind":"highlight","color":"teal","page":2,"x":1.5,"y":2.5,"width":3.5,"height":4.5,"quote":"quoted","note":"note","createdAt":1500}]}]""",
            )
            .putString("deleted_conv_ids", """["deleted-c"]""")
            .putString("deleted_doc_names", """["deleted-doc"]""")
            .putString("deleted_memories", """["deleted memory"]""")
            .commit()

        val database = Room.inMemoryDatabaseBuilder(context, NovaDatabase::class.java).build()
        val repo = NovaRepository(context, database)

        assertEquals(listOf("fact one", "fact two"), repo.loadMemories())
        assertEquals(listOf(NovaMood(1000, 4, "calm")), repo.loadMoods())
        assertEquals(listOf("deleted-c"), repo.loadDeletedConversationIds())
        assertEquals(listOf("deleted-doc"), repo.loadDeletedDocumentNames())
        assertEquals(listOf("deleted memory"), repo.loadDeletedMemories())

        val legacy = repo.loadMessages()
        assertEquals(1, legacy.size)
        assertEquals("legacy hello", legacy[0].text)
        assertEquals(listOf("doc.txt"), legacy[0].sources)

        val conversations = repo.loadConversations()
        assertEquals(1, conversations.size)
        assertEquals("c1", conversations[0].id)
        assertTrue(conversations[0].pinned)
        assertEquals("Be brief", conversations[0].instructions)
        assertEquals(2, conversations[0].messages.size)
        assertEquals("data:image/png;base64,aa", conversations[0].messages[1].imageDataUrl)

        val documents = repo.loadDocuments()
        assertEquals(1, documents.size)
        assertEquals("doc.txt", documents[0].name)
        assertEquals(1, documents[0].annotations.size)
        assertEquals("quoted", documents[0].annotations[0].quote)
        assertEquals(2, documents[0].annotations[0].page)
        listOf(
            "conversations",
            "messages",
            "memories",
            "moods",
            "documents",
            "deleted_conv_ids",
            "deleted_doc_names",
            "deleted_memories",
        ).forEach { assertFalse(prefs.contains(it)) }

        repo.saveMemories(listOf("new fact"))
        repo.saveMoods(listOf(NovaMood(3000, 5, "better")))
        repo.saveDocuments(listOf(NovaDocument("new.txt", "new body")))
        repo.saveConversations(
            listOf(
                NovaConversation(
                    id = "c2",
                    title = "New chat",
                    createdAt = 3000,
                    updatedAt = 3100,
                    messages = listOf(NovaMessage(id = "n1", role = "user", text = "new", createdAt = 3050)),
                ),
            ),
        )
        repo.recordDeletedConversation("c2")
        repo.clearDeletedDocument("deleted-doc")

        val reread = NovaRepository(context, database)
        assertEquals(listOf("new fact"), reread.loadMemories())
        assertEquals(listOf(NovaMood(3000, 5, "better")), reread.loadMoods())
        assertEquals(listOf("new.txt"), reread.loadDocuments().map { it.name })
        assertEquals(listOf("c2"), reread.loadConversations().map { it.id })
        assertEquals(listOf("n1"), reread.loadConversations()[0].messages.map { it.id })
        assertEquals(listOf("deleted-c", "c2"), reread.loadDeletedConversationIds())
        assertFalse(reread.loadDeletedDocumentNames().contains("deleted-doc"))

        prefs.edit().putString("memories", """["leftover plaintext"]""").commit()
        NovaRepository(context, database)
        assertFalse(prefs.contains("memories"))
        database.close()
    }
}
