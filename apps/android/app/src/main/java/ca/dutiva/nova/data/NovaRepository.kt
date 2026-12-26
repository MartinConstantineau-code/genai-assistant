package ca.dutiva.nova.data

import android.content.Context
import ca.dutiva.nova.BuildConfig
import ca.dutiva.nova.data.db.AnnotationEntity
import ca.dutiva.nova.data.db.ConversationEntity
import ca.dutiva.nova.data.db.DocumentEntity
import ca.dutiva.nova.data.db.LegacyMessageEntity
import ca.dutiva.nova.data.db.MemoryEntity
import ca.dutiva.nova.data.db.MessageEntity
import ca.dutiva.nova.data.db.MoodEntity
import ca.dutiva.nova.data.db.NovaDatabase
import ca.dutiva.nova.data.db.StorageMeta
import ca.dutiva.nova.data.db.TombstoneEntity
import ca.dutiva.nova.data.db.TombstoneKind
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import android.util.Base64
import android.util.Xml
import org.xmlpull.v1.XmlPullParser
import java.io.ByteArrayInputStream
import java.util.TimeZone
import java.util.zip.ZipInputStream

data class NovaMessage(
    val id: String,
    val role: String, // "user" | "assistant"
    val text: String,
    val sources: List<String> = emptyList(),
    val isError: Boolean = false,
    val createdAt: Long = 0L,
    val imageDataUrl: String? = null,
)

data class NovaConversation(
    val id: String,
    val title: String,
    val createdAt: Long,
    val updatedAt: Long,
    val pinned: Boolean = false,
    val instructions: String? = null,
    val messages: List<NovaMessage> = emptyList(),
)

data class NovaAnnotation(
    val id: String,
    val kind: String = "note", // "highlight" | "note" | "text"
    val color: String = "amber", // "amber" | "teal" | "rose" | "sky"
    val page: Int? = null,
    val x: Float? = null,
    val y: Float? = null,
    val width: Float? = null,
    val height: Float? = null,
    val quote: String? = null,
    val note: String = "",
    val createdAt: Long = System.currentTimeMillis(),
)

data class NovaDocument(
    val name: String,
    val content: String,
    val annotations: List<NovaAnnotation> = emptyList(),
)

data class NovaMood(
    val at: Long,
    val mood: Int,
    val note: String,
)

data class NovaChatResult(
    val text: String,
    val rememberedFacts: List<String>,
    val forgottenQueries: List<String>,
    val loggedMoods: List<Pair<Int, String>>,
    val openUrls: List<String> = emptyList(),
    val generatedImages: List<String> = emptyList(),
)

data class NovaReminder(
    val id: String,
    val text: String,
    val dueAt: Long,
    val createdAt: Long,
    val done: Boolean,
    val fired: Boolean,
)

data class NovaRoutine(
    val id: String,
    val prompt: String,
    val timeHHMM: String,
    val repeat: String,
    val nextRunAt: Long,
    val createdAt: Long,
    val enabled: Boolean,
)

data class NovaNotificationItem(
    val id: String,
    val kind: String,
    val title: String,
    val body: String,
    val at: Long,
    val delivered: Boolean,
)

data class AgentOverview(
    val reminders: List<NovaReminder>,
    val routines: List<NovaRoutine>,
    val notifications: List<NovaNotificationItem>,
    val locationName: String?,
)

data class SyncAllResult(
    val conversations: List<NovaConversation>,
    val memories: List<String>,
    val moods: List<NovaMood>,
    val documents: List<NovaDocument>,
)

class NovaRepository(
    context: Context,
    database: NovaDatabase = NovaDatabase.get(context.applicationContext),
) {
    private val appContext = context.applicationContext
    private val prefs = context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE)
    private val db = database
    private val dao = db.dao()
    private val legacyPlaintextKeys = listOf(
        "conversations",
        "messages",
        "memories",
        "moods",
        "documents",
        "deleted_conv_ids",
        "deleted_doc_names",
        "deleted_memories",
    )

    internal val backupDatabase: NovaDatabase
        get() = db

    init {
        migrateLegacyStorageIfNeeded()
    }

    private fun sourcesToJson(sources: List<String>): String {
        val arr = JSONArray()
        sources.forEach { arr.put(it) }
        return arr.toString()
    }

    private fun sourcesFromJson(raw: String): List<String> = runCatching {
        val arr = JSONArray(raw)
        List(arr.length()) { arr.getString(it) }
    }.getOrDefault(emptyList())

    private fun cappedConversations(list: List<NovaConversation>): List<NovaConversation> = list.take(100)

    private fun conversationEntities(list: List<NovaConversation>): List<ConversationEntity> =
        cappedConversations(list).mapIndexed { index, c ->
            ConversationEntity(
                id = c.id,
                position = index,
                title = c.title,
                createdAt = c.createdAt,
                updatedAt = c.updatedAt,
                pinned = c.pinned,
                instructions = c.instructions,
            )
        }

    private fun messageEntities(list: List<NovaConversation>): List<MessageEntity> =
        cappedConversations(list).flatMap { c ->
            c.messages.takeLast(200).mapIndexed { index, m ->
                MessageEntity(
                    id = m.id,
                    conversationId = c.id,
                    position = index,
                    role = m.role,
                    text = m.text,
                    sourcesJson = sourcesToJson(m.sources),
                    isError = m.isError,
                    createdAt = if (m.createdAt > 0) m.createdAt else System.currentTimeMillis(),
                    imageDataUrl = m.imageDataUrl,
                )
            }
        }

    private fun legacyMessageEntities(list: List<NovaMessage>): List<LegacyMessageEntity> =
        list.takeLast(300).mapIndexed { index, m ->
            LegacyMessageEntity(
                id = m.id,
                position = index,
                role = m.role,
                text = m.text,
                sourcesJson = sourcesToJson(m.sources),
                isError = m.isError,
            )
        }

    private fun memoryEntities(list: List<String>): List<MemoryEntity> =
        list.take(50).mapIndexed { index, fact -> MemoryEntity(fact = fact, position = index) }

    private fun moodEntities(list: List<NovaMood>): List<MoodEntity> =
        list.takeLast(400).mapIndexed { index, m ->
            MoodEntity(position = index, at = m.at, mood = m.mood, note = m.note)
        }

    private fun documentEntities(list: List<NovaDocument>): List<DocumentEntity> =
        list.mapIndexed { index, d -> DocumentEntity(name = d.name, position = index, content = d.content) }

    private fun annotationEntities(list: List<NovaDocument>): List<AnnotationEntity> =
        list.flatMap { d ->
            d.annotations.mapIndexed { index, a ->
                AnnotationEntity(
                    documentName = d.name,
                    id = a.id,
                    position = index,
                    kind = a.kind,
                    color = a.color,
                    page = a.page,
                    x = a.x,
                    y = a.y,
                    width = a.width,
                    height = a.height,
                    quote = a.quote,
                    note = a.note,
                    createdAt = a.createdAt,
                )
            }
        }

    private fun tombstoneEntities(kind: String, list: List<String>): List<TombstoneEntity> =
        list.distinct().takeLast(500).mapIndexed { index, value ->
            TombstoneEntity(kind = kind, value = value, position = index)
        }

    private fun legacyLoadStringList(key: String): List<String> {
        val raw = prefs.getString(key, "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) { arr.getString(it) }
        }.getOrDefault(emptyList())
    }

    private fun legacyLoadMemories(): List<String> = legacyLoadStringList("memories")

    private fun legacyLoadMoods(): List<NovaMood> {
        val raw = prefs.getString("moods", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                NovaMood(obj.getLong("at"), obj.getInt("mood"), obj.optString("note", ""))
            }
        }.getOrDefault(emptyList())
    }

    private fun legacyLoadDocuments(): List<NovaDocument> {
        val raw = prefs.getString("documents", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                NovaDocument(
                    name = obj.getString("name"),
                    content = obj.getString("content"),
                    annotations = parseAnnotations(obj.optJSONArray("annotations")),
                )
            }
        }.getOrDefault(emptyList())
    }

    private fun legacyLoadMessages(): List<NovaMessage> {
        val raw = prefs.getString("messages", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                NovaMessage(
                    id = obj.getString("id"),
                    role = obj.getString("role"),
                    text = obj.getString("text"),
                    sources = runCatching {
                        val src = obj.optJSONArray("sources") ?: JSONArray()
                        List(src.length()) { s -> src.getString(s) }
                    }.getOrDefault(emptyList()),
                    isError = obj.optBoolean("isError", false),
                )
            }
        }.getOrDefault(emptyList())
    }

    private fun legacyLoadConversations(): List<NovaConversation> {
        val raw = prefs.getString("conversations", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                val msgsArr = obj.optJSONArray("messages") ?: JSONArray()
                val msgs = List(msgsArr.length()) { mi ->
                    val m = msgsArr.getJSONObject(mi)
                    NovaMessage(
                        id = m.getString("id"),
                        role = m.getString("role"),
                        text = m.getString("text"),
                        isError = m.optBoolean("error", m.optBoolean("isError", false)),
                        createdAt = m.optLong("createdAt", 0L),
                        imageDataUrl = m.optString("imageDataUrl").takeIf { s -> s.isNotBlank() },
                    )
                }
                NovaConversation(
                    id = obj.getString("id"),
                    title = obj.getString("title"),
                    createdAt = obj.getLong("createdAt"),
                    updatedAt = obj.getLong("updatedAt"),
                    pinned = obj.optBoolean("pinned", false),
                    instructions = obj.optString("instructions").takeIf { s -> s.isNotBlank() },
                    messages = msgs,
                )
            }
        }.getOrDefault(emptyList())
    }

    private fun legacyImportComplete(): Boolean = runBlocking {
        dao.storageMeta(StorageMeta.LEGACY_IMPORT_COMPLETE) == "true"
    }

    private fun hasLegacyPlaintextKeys(): Boolean = legacyPlaintextKeys.any { prefs.contains(it) }

    private fun removeLegacyPlaintextKeys() {
        val editor = prefs.edit()
        legacyPlaintextKeys.forEach { editor.remove(it) }
        if (!editor.commit()) {
            val retry = prefs.edit()
            legacyPlaintextKeys.forEach { retry.remove(it) }
            retry.apply()
        }
    }

    private fun migrateLegacyStorageIfNeeded() {
        if (legacyImportComplete()) {
            if (hasLegacyPlaintextKeys()) removeLegacyPlaintextKeys()
            return
        }
        synchronized(NovaDatabase::class.java) {
            if (legacyImportComplete()) {
                if (hasLegacyPlaintextKeys()) removeLegacyPlaintextKeys()
                return
            }
            val conversations = legacyLoadConversations()
            val documents = legacyLoadDocuments()
            runBlocking {
                dao.importLegacy(
                    conversations = conversationEntities(conversations),
                    messages = messageEntities(conversations),
                    legacyMessages = legacyMessageEntities(legacyLoadMessages()),
                    memories = memoryEntities(legacyLoadMemories()),
                    moods = moodEntities(legacyLoadMoods()),
                    documents = documentEntities(documents),
                    annotations = annotationEntities(documents),
                    tombstones = tombstoneEntities(TombstoneKind.CONVERSATION, legacyLoadStringList("deleted_conv_ids")) +
                        tombstoneEntities(TombstoneKind.DOCUMENT, legacyLoadStringList("deleted_doc_names")) +
                        tombstoneEntities(TombstoneKind.MEMORY, legacyLoadStringList("deleted_memories")),
                )
            }
            removeLegacyPlaintextKeys()
        }
    }

    private fun pdfDir(): java.io.File = java.io.File(appContext.filesDir, "nova_pdfs").apply { mkdirs() }

    private fun pdfFileKey(docName: String): String {
        val md = java.security.MessageDigest.getInstance("SHA-256")
        val hash = md.digest(docName.toByteArray()).joinToString("") { "%02x".format(it) }.take(24)
        return "$hash.pdf"
    }

    fun savePdfFile(docName: String, bytes: ByteArray) {
        runCatching {
            java.io.File(pdfDir(), pdfFileKey(docName)).writeBytes(bytes)
        }
    }

    fun getPdfFile(docName: String): java.io.File? {
        val f = java.io.File(pdfDir(), pdfFileKey(docName))
        return if (f.exists() && f.length() > 0) f else null
    }

    fun deletePdfFile(docName: String) {
        runCatching {
            java.io.File(pdfDir(), pdfFileKey(docName)).delete()
        }
    }

    var serverUrl: String
        get() = prefs.getString("server_url", BuildConfig.NOVA_SERVER_URL) ?: BuildConfig.NOVA_SERVER_URL
        set(value) = prefs.edit().putString("server_url", value.trimEnd('/')).apply()

    var assistantName: String
        get() = prefs.getString("assistant_name", "Nova") ?: "Nova"
        set(value) = prefs.edit().putString("assistant_name", value.ifBlank { "Nova" }).apply()

    var offlineMode: Boolean
        get() = prefs.getBoolean("offline_mode", true)
        set(value) = prefs.edit().putBoolean("offline_mode", value).apply()

    /** Opt-in cross-device cloud sync. Off means personal data remains only on this device. */
    var cloudSyncEnabled: Boolean
        get() = prefs.getBoolean("cloud_sync_enabled", false)
        set(value) = prefs.edit().putBoolean("cloud_sync_enabled", value).apply()

    var selectedModel: String
        get() = prefs.getString("selected_model", "qwen2vl2b") ?: "qwen2vl2b"
        set(value) = prefs.edit().putString("selected_model", value).apply()

    var pinHash: String?
        get() = prefs.getString("pin_hash", null)
        set(value) {
            if (value == null) prefs.edit().remove("pin_hash").apply()
            else prefs.edit().putString("pin_hash", value).apply()
        }

    var tone: String
        get() = prefs.getString("tone", "friendly") ?: "friendly"
        set(value) = prefs.edit().putString("tone", value).apply()

    var focusMode: String
        get() = prefs.getString("focus_mode", "none") ?: "none"
        set(value) = prefs.edit().putString("focus_mode", value).apply()

    var speakReplies: Boolean
        get() = prefs.getBoolean("speak_replies", false)
        set(value) = prefs.edit().putBoolean("speak_replies", value).apply()

    var webSearch: Boolean
        get() = prefs.getBoolean("web_search", false)
        set(value) = prefs.edit().putBoolean("web_search", value).apply()

    var thinkingMode: String
        get() = prefs.getString("thinking_mode", "fast") ?: "fast"
        set(value) = prefs.edit().putString("thinking_mode", if (value == "deep") "deep" else "fast").apply()

    var voiceEngine: String
        get() = prefs.getString("voice_engine", "auto") ?: "auto"
        set(value) = prefs.edit().putString("voice_engine", if (value == "local") "local" else "auto").apply()

    var voiceName: String
        get() = prefs.getString("voice_name", "Zephyr") ?: "Zephyr"
        set(value) = prefs.edit().putString("voice_name", value.ifBlank { "Zephyr" }).apply()

    var localServerUrl: String
        get() = prefs.getString("local_server_url", "") ?: ""
        set(value) = prefs.edit().putString("local_server_url", value.trim().trimEnd('/')).apply()

    var localServerModel: String
        get() = prefs.getString("local_server_model", "llama3.2") ?: "llama3.2"
        set(value) = prefs.edit().putString("local_server_model", value.trim().ifBlank { "llama3.2" }).apply()

    var autoFallbackToLocal: Boolean
        get() = prefs.getBoolean("auto_fallback_to_local", true)
        set(value) = prefs.edit().putBoolean("auto_fallback_to_local", value).apply()

    var chatBubbleRadius: Int
        get() = prefs.getInt("chat_bubble_radius", 18).coerceIn(4, 28)
        set(value) = prefs.edit().putInt("chat_bubble_radius", value.coerceIn(4, 28)).apply()

    var accentTint: String
        get() = prefs.getString("accent_tint", "teal") ?: "teal"
        set(value) = prefs.edit().putString("accent_tint", value.ifBlank { "teal" }).apply()

    var bubbleTintStyle: String
        get() = prefs.getString("bubble_tint_style", "soft") ?: "soft"
        set(value) = prefs.edit().putString("bubble_tint_style", value.ifBlank { "soft" }).apply()

    var fontFamily: String
        get() = prefs.getString("font_family", "system") ?: "system"
        set(value) = prefs.edit().putString("font_family", value.ifBlank { "system" }).apply()

    internal fun collectBackupSettings() = NovaBackupSettings(
        serverUrl = serverUrl,
        assistantName = assistantName,
        offlineMode = offlineMode,
        cloudSyncEnabled = cloudSyncEnabled,
        selectedModel = selectedModel,
        tone = tone,
        focusMode = focusMode,
        speakReplies = speakReplies,
        webSearch = webSearch,
        thinkingMode = thinkingMode,
        voiceEngine = voiceEngine,
        voiceName = voiceName,
        localServerUrl = localServerUrl,
        localServerModel = localServerModel,
        autoFallbackToLocal = autoFallbackToLocal,
        chatBubbleRadius = chatBubbleRadius,
        accentTint = accentTint,
        bubbleTintStyle = bubbleTintStyle,
        fontFamily = fontFamily,
    )

    internal fun restoreBackupSettings(settings: NovaBackupSettings) {
        serverUrl = settings.serverUrl
        assistantName = settings.assistantName
        offlineMode = settings.offlineMode
        // Sync credentials are never portable backup contents. Re-enabling cloud sync is an
        // explicit post-restore user action rather than a silent network opt-in.
        cloudSyncEnabled = false
        selectedModel = settings.selectedModel
        tone = settings.tone
        focusMode = settings.focusMode
        speakReplies = settings.speakReplies
        webSearch = settings.webSearch
        thinkingMode = settings.thinkingMode
        voiceEngine = settings.voiceEngine
        voiceName = settings.voiceName
        localServerUrl = settings.localServerUrl
        localServerModel = settings.localServerModel
        autoFallbackToLocal = settings.autoFallbackToLocal
        chatBubbleRadius = settings.chatBubbleRadius
        accentTint = settings.accentTint
        bubbleTintStyle = settings.bubbleTintStyle
        fontFamily = settings.fontFamily
    }

    fun liveWebSocketUrl(): String {
        val base = serverUrl.trimEnd('/')
        val wsBase = when {
            base.startsWith("https://") -> "wss://" + base.removePrefix("https://")
            base.startsWith("http://") -> "ws://" + base.removePrefix("http://")
            else -> "wss://$base"
        }
        return "$wsBase/ws/live"
    }

    /** Synthesizes natural Gemini neural speech (WAV bytes). Returns null offline or on error for local TTS fallback. */
    suspend fun synthesizeSpeech(text: String, voice: String = voiceName): ByteArray? = withContext(Dispatchers.IO) {
        runCatching {
            val cleaned = text.trim().take(1800)
            if (cleaned.isEmpty()) return@runCatching null
            val conn = (URL("${serverUrl.trimEnd('/')}/api/tts").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 25_000
                doOutput = true
            }
            val payload = JSONObject().put("text", cleaned).put("voice", voice)
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val b64 = JSONObject(body).optString("audioBase64")
            if (b64.isBlank()) null else Base64.decode(b64, Base64.DEFAULT)
        }.getOrNull()
    }

    /** Transcribes a recorded voice note via Gemini 3.5 Transcribe. Returns null if offline/unavailable. */
    suspend fun transcribeAudio(audioBytes: ByteArray, mimeType: String = "audio/mp4"): String? = withContext(Dispatchers.IO) {
        runCatching {
            if (audioBytes.isEmpty()) return@runCatching null
            val b64 = Base64.encodeToString(audioBytes, Base64.NO_WRAP)
            val conn = (URL("${serverUrl.trimEnd('/')}/api/transcribe").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 15_000
                readTimeout = 35_000
                doOutput = true
            }
            val payload = JSONObject()
                .put("audioBase64", b64)
                .put("mimeType", mimeType)
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            JSONObject(body).optString("text").trim().takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    fun loadMemories(): List<String> = runBlocking {
        dao.memories().map { it.fact }
    }

    fun saveMemories(list: List<String>) {
        runBlocking { dao.replaceMemories(memoryEntities(list)) }
    }

    private fun parseAnnotations(arr: JSONArray?): List<NovaAnnotation> {
        if (arr == null) return emptyList()
        return List(arr.length()) { idx ->
            val o = arr.getJSONObject(idx)
            NovaAnnotation(
                id = o.optString("id", "ann_$idx"),
                kind = o.optString("kind", "note"),
                color = o.optString("color", "amber"),
                page = if (o.has("page") && !o.isNull("page")) o.optInt("page") else null,
                x = if (o.has("x") && !o.isNull("x")) o.optDouble("x").toFloat() else null,
                y = if (o.has("y") && !o.isNull("y")) o.optDouble("y").toFloat() else null,
                width = if (o.has("width") && !o.isNull("width")) o.optDouble("width").toFloat() else null,
                height = if (o.has("height") && !o.isNull("height")) o.optDouble("height").toFloat() else null,
                quote = o.optString("quote").takeIf { it.isNotBlank() },
                note = o.optString("note", ""),
                createdAt = o.optLong("createdAt", System.currentTimeMillis()),
            )
        }
    }

    private fun serializeAnnotations(list: List<NovaAnnotation>): JSONArray {
        val arr = JSONArray()
        list.forEach { a ->
            val obj = JSONObject()
                .put("id", a.id)
                .put("kind", a.kind)
                .put("color", a.color)
                .put("note", a.note)
                .put("createdAt", a.createdAt)
            a.page?.let { obj.put("page", it) }
            a.x?.let { obj.put("x", it.toDouble()) }
            a.y?.let { obj.put("y", it.toDouble()) }
            a.width?.let { obj.put("width", it.toDouble()) }
            a.height?.let { obj.put("height", it.toDouble()) }
            a.quote?.let { obj.put("quote", it) }
            arr.put(obj)
        }
        return arr
    }

    fun loadDocuments(): List<NovaDocument> = runBlocking {
        dao.documents().map { d ->
            NovaDocument(
                name = d.name,
                content = d.content,
                annotations = dao.annotations(d.name).map { a ->
                    NovaAnnotation(
                        id = a.id,
                        kind = a.kind,
                        color = a.color,
                        page = a.page,
                        x = a.x,
                        y = a.y,
                        width = a.width,
                        height = a.height,
                        quote = a.quote,
                        note = a.note,
                        createdAt = a.createdAt,
                    )
                },
            )
        }
    }

    fun saveDocuments(docs: List<NovaDocument>) {
        runBlocking { dao.replaceDocuments(documentEntities(docs), annotationEntities(docs)) }
    }

    fun loadMoods(): List<NovaMood> = runBlocking {
        dao.moods().map { NovaMood(at = it.at, mood = it.mood, note = it.note) }
    }

    fun saveMoods(moods: List<NovaMood>) {
        runBlocking { dao.replaceMoods(moodEntities(moods)) }
    }

    fun retrieveRelevantDocs(query: String, docs: List<NovaDocument>): Pair<String, List<String>> {
        if (docs.isEmpty()) return "" to emptyList()
        val terms = query.lowercase()
            .split(Regex("[^a-z0-9]+"))
            .filter { it.length >= 3 }
            .toSet()
        if (terms.isEmpty()) return "" to emptyList()

        val matches = docs.mapNotNull { doc ->
            val annText = doc.annotations.joinToString("\n") { ann ->
                val pageTag = ann.page?.let { "p.$it " } ?: ""
                val q = ann.quote?.let { "\"$it\" — " } ?: ""
                "$pageTag$q${ann.note}".trim()
            }
            val combined = if (annText.isNotBlank()) "${doc.content}\n$annText" else doc.content
            val lower = combined.lowercase()
            val hits = terms.count { lower.contains(it) || doc.name.lowercase().contains(it) }
            if (hits > 0) Triple(doc, annText, hits) else null
        }.sortedByDescending { it.third }.take(3)

        if (matches.isEmpty()) return "" to emptyList()
        val excerpts = matches.mapIndexed { idx, (doc, annText, _) ->
            val noteSection = if (annText.isNotBlank()) "\nUser notes & highlights:\n${annText.take(600)}" else ""
            "[Excerpt ${idx + 1} — ${doc.name}]\n${doc.content.take(1200)}$noteSection"
        }.joinToString("\n\n")

        val block = "Relevant excerpts from the user's imported documents:\n$excerpts\n\nAnswer using these excerpts when relevant."
        return block to matches.map { it.first.name }
    }

    fun buildSystemInstruction(memories: List<String>): String {
        val toneLine = when (tone) {
            "concise" -> "Answer in as few words as possible. No pleasantries."
            "formal" -> "Answer with precise, complete sentences. Use a professional, formal register."
            else -> "Answer briefly in plain sentences unless asked for detail. Be warm and conversational."
        }
        val focusLine = when (focusMode) {
            "work" -> "\n\nFocus mode (Work): Be efficient and professional. Keep answers factual and short."
            "study" -> "\n\nFocus mode (Study): Explain concepts step by step with simple analogies."
            "driving" -> "\n\nFocus mode (Driving): One or two short spoken sentences maximum, no lists."
            "personal" -> "\n\nFocus mode (Personal): Be relaxed and warm."
            else -> ""
        }
        val memBlock = if (memories.isEmpty()) "" else {
            "\n\nKnown facts about the user:\n" + memories.joinToString("\n") { "- $it" }
        }
        return "You are $assistantName, a private personal assistant. $toneLine " +
            "When a tool can answer — time, math, remembering or forgetting user facts, logging mood — call it.$focusLine$memBlock"
    }

    // ---- Message persistence ------------------------------------------------

    fun loadMessages(): List<NovaMessage> = runBlocking {
        dao.legacyMessages().map {
            NovaMessage(
                id = it.id,
                role = it.role,
                text = it.text,
                sources = sourcesFromJson(it.sourcesJson),
                isError = it.isError,
            )
        }
    }

    fun saveMessages(list: List<NovaMessage>) {
        runBlocking { dao.replaceLegacyMessages(legacyMessageEntities(list)) }
    }

    // ---- Conversations (sync-compatible with the web client) -------------------

    fun loadConversations(): List<NovaConversation> = runBlocking {
        dao.conversations().map { c ->
            NovaConversation(
                id = c.id,
                title = c.title,
                createdAt = c.createdAt,
                updatedAt = c.updatedAt,
                pinned = c.pinned,
                instructions = c.instructions,
                messages = dao.messages(c.id).map { m ->
                    NovaMessage(
                        id = m.id,
                        role = m.role,
                        text = m.text,
                        sources = sourcesFromJson(m.sourcesJson),
                        isError = m.isError,
                        createdAt = m.createdAt,
                        imageDataUrl = m.imageDataUrl,
                    )
                },
            )
        }
    }

    fun saveConversations(list: List<NovaConversation>) {
        runBlocking { dao.replaceConversations(conversationEntities(list), messageEntities(list)) }
    }

    // ---- Deletion Tombstones & Unified Sync ----------------------------------

    private fun tombstoneKind(key: String): String = when (key) {
        "deleted_conv_ids" -> TombstoneKind.CONVERSATION
        "deleted_doc_names" -> TombstoneKind.DOCUMENT
        "deleted_memories" -> TombstoneKind.MEMORY
        else -> key
    }

    private fun loadStringList(key: String): List<String> = runBlocking {
        dao.tombstones(tombstoneKind(key)).map { it.value }
    }

    private fun saveStringList(key: String, list: List<String>) {
        val kind = tombstoneKind(key)
        runBlocking { dao.replaceTombstones(kind, tombstoneEntities(kind, list)) }
    }

    fun loadDeletedConversationIds(): List<String> = loadStringList("deleted_conv_ids")
    fun recordDeletedConversation(id: String) {
        runBlocking { dao.addTombstone(TombstoneKind.CONVERSATION, id) }
    }

    fun loadDeletedDocumentNames(): List<String> = loadStringList("deleted_doc_names")
    fun recordDeletedDocument(name: String) {
        runBlocking { dao.addTombstone(TombstoneKind.DOCUMENT, name) }
    }

    fun clearDeletedDocument(name: String) {
        runBlocking { dao.deleteTombstone(TombstoneKind.DOCUMENT, name) }
    }

    fun loadDeletedMemories(): List<String> = loadStringList("deleted_memories")
    fun recordDeletedMemory(fact: String) {
        val key = fact.trim().lowercase()
        if (key.isEmpty()) return
        runBlocking { dao.addTombstone(TombstoneKind.MEMORY, key) }
    }

    fun clearDeletedMemory(fact: String) {
        val key = fact.trim().lowercase()
        runBlocking { dao.deleteTombstone(TombstoneKind.MEMORY, key) }
    }

    /** Full unified sync across conversations, memories, moods, documents, and deletion tombstones. */
    suspend fun syncAll(
        conversations: List<NovaConversation>,
        memories: List<String>,
        moods: List<NovaMood>,
        documents: List<NovaDocument>,
    ): SyncAllResult? = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
            val convArr = JSONArray()
            conversations.forEach { c ->
                val msgs = JSONArray()
                c.messages.takeLast(200).forEach { m ->
                    msgs.put(
                        JSONObject()
                            .put("id", m.id)
                            .put("role", m.role)
                            .put("text", m.text)
                            .put("createdAt", if (m.createdAt > 0) m.createdAt else System.currentTimeMillis())
                            .put("error", m.isError)
                            .apply { m.imageDataUrl?.let { put("imageDataUrl", it) } }
                    )
                }
                convArr.put(
                    JSONObject()
                        .put("id", c.id)
                        .put("title", c.title)
                        .put("createdAt", c.createdAt)
                        .put("updatedAt", c.updatedAt)
                        .put("pinned", c.pinned)
                        .apply { c.instructions?.let { put("instructions", it) } }
                        .put("messages", msgs)
                )
            }
            payload.put("conversations", convArr)

            val memArr = JSONArray()
            memories.forEach { memArr.put(it) }
            payload.put("memories", memArr)

            val moodArr = JSONArray()
            moods.forEach { m ->
                moodArr.put(
                    JSONObject()
                        .put("id", "m_${m.at}")
                        .put("at", m.at)
                        .put("mood", m.mood)
                        .put("note", m.note)
                )
            }
            payload.put("moods", moodArr)

            val docArr = JSONArray()
            documents.forEach { d ->
                val chunks = JSONArray()
                chunks.put(
                    JSONObject()
                        .put("id", "c0")
                        .put("docName", d.name)
                        .put("chunkIndex", 0)
                        .put("content", d.content)
                )
                docArr.put(
                    JSONObject()
                        .put("name", d.name)
                        .put("addedAt", System.currentTimeMillis())
                        .put("sizeBytes", d.content.length)
                        .put("chunks", chunks)
                        .put("annotations", serializeAnnotations(d.annotations))
                )
            }
            payload.put("documents", docArr)

            payload.put("deletedConversationIds", JSONArray(loadDeletedConversationIds()))
            payload.put("deletedDocumentNames", JSONArray(loadDeletedDocumentNames()))
            payload.put("deletedMemories", JSONArray(loadDeletedMemories()))

            val conn = (URL("${serverUrl.trimEnd('/')}/api/sync/push").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 15_000
                readTimeout = 25_000
                doOutput = true
            }
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val state = JSONObject(body).getJSONObject("state")

            // Persist merged tombstones returned by server
            state.optJSONArray("deletedConversationIds")?.let { arr ->
                saveStringList("deleted_conv_ids", List(arr.length()) { arr.getString(it) })
            }
            state.optJSONArray("deletedDocumentNames")?.let { arr ->
                saveStringList("deleted_doc_names", List(arr.length()) { arr.getString(it) })
            }
            state.optJSONArray("deletedMemories")?.let { arr ->
                saveStringList("deleted_memories", List(arr.length()) { arr.getString(it) })
            }

            val mergedConvs = runCatching {
                val arr = state.optJSONArray("conversations") ?: JSONArray()
                List(arr.length()) {
                    val obj = arr.getJSONObject(it)
                    val msgsArr = obj.optJSONArray("messages") ?: JSONArray()
                    val msgs = List(msgsArr.length()) { mi ->
                        val m = msgsArr.getJSONObject(mi)
                        NovaMessage(
                            id = m.getString("id"),
                            role = m.getString("role"),
                            text = m.getString("text"),
                            isError = m.optBoolean("error", false),
                            createdAt = m.optLong("createdAt", 0L),
                            imageDataUrl = m.optString("imageDataUrl").takeIf { s -> s.isNotBlank() },
                        )
                    }
                    NovaConversation(
                        id = obj.getString("id"),
                        title = obj.getString("title"),
                        createdAt = obj.getLong("createdAt"),
                        updatedAt = obj.getLong("updatedAt"),
                        pinned = obj.optBoolean("pinned", false),
                        instructions = obj.optString("instructions").takeIf { s -> s.isNotBlank() },
                        messages = msgs,
                    )
                }.sortedByDescending { it.updatedAt }
            }.getOrDefault(conversations)

            val mergedMems = runCatching {
                val arr = state.optJSONArray("memories") ?: JSONArray()
                List(arr.length()) { arr.getString(it) }
            }.getOrDefault(memories)

            val mergedMoods = runCatching {
                val arr = state.optJSONArray("moods") ?: JSONArray()
                List(arr.length()) {
                    val o = arr.getJSONObject(it)
                    NovaMood(o.getLong("at"), o.getInt("mood"), o.optString("note", ""))
                }
            }.getOrDefault(moods)

            val mergedDocs = runCatching {
                val arr = state.optJSONArray("documents") ?: JSONArray()
                List(arr.length()) {
                    val o = arr.getJSONObject(it)
                    val chunks = o.optJSONArray("chunks")
                    val content = if (chunks != null && chunks.length() > 0) {
                        (0 until chunks.length()).joinToString("\n") { ci ->
                            chunks.getJSONObject(ci).optString("content", "")
                        }
                    } else ""
                    NovaDocument(
                        name = o.getString("name"),
                        content = content,
                        annotations = parseAnnotations(o.optJSONArray("annotations")),
                    )
                }
            }.getOrDefault(documents)

            SyncAllResult(mergedConvs, mergedMems, mergedMoods, mergedDocs)
        }.getOrNull()
    }

    /** Polls due notifications; server marks them delivered. */
    suspend fun pollNotifications(): List<Pair<String, String>> = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/notifications").openConnection() as HttpURLConnection).apply {
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 10_000
                readTimeout = 15_000
            }
            if (conn.responseCode !in 200..299) return@runCatching emptyList()
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val arr = JSONObject(body).optJSONArray("notifications") ?: JSONArray()
            List(arr.length()) {
                val n = arr.getJSONObject(it)
                n.optString("title", "Nova") to n.optString("body", "")
            }
        }.getOrDefault(emptyList())
    }

    // ---- Agent Automation: Reminders, Routines, Briefing, Document Extraction ----

    private fun parseReminder(o: JSONObject): NovaReminder = NovaReminder(
        id = o.optString("id"),
        text = o.optString("text"),
        dueAt = o.optLong("dueAt", 0L),
        createdAt = o.optLong("createdAt", 0L),
        done = o.optBoolean("done", false),
        fired = o.optBoolean("fired", false),
    )

    private fun parseRoutine(o: JSONObject): NovaRoutine = NovaRoutine(
        id = o.optString("id"),
        prompt = o.optString("prompt"),
        timeHHMM = o.optString("timeHHMM", "08:00"),
        repeat = o.optString("repeat", "daily"),
        nextRunAt = o.optLong("nextRunAt", 0L),
        createdAt = o.optLong("createdAt", 0L),
        enabled = o.optBoolean("enabled", true),
    )

    private fun parseNotification(o: JSONObject): NovaNotificationItem = NovaNotificationItem(
        id = o.optString("id"),
        kind = o.optString("kind", "reminder"),
        title = o.optString("title", "Nova"),
        body = o.optString("body", ""),
        at = o.optLong("at", 0L),
        delivered = o.optBoolean("delivered", true),
    )

    fun saveCachedOverview(overview: AgentOverview) {
        val obj = JSONObject()
        val remArr = JSONArray()
        overview.reminders.forEach { r ->
            remArr.put(
                JSONObject()
                    .put("id", r.id).put("text", r.text).put("dueAt", r.dueAt)
                    .put("createdAt", r.createdAt).put("done", r.done).put("fired", r.fired)
            )
        }
        val rtnArr = JSONArray()
        overview.routines.forEach { r ->
            rtnArr.put(
                JSONObject()
                    .put("id", r.id).put("prompt", r.prompt).put("timeHHMM", r.timeHHMM)
                    .put("repeat", r.repeat).put("nextRunAt", r.nextRunAt)
                    .put("createdAt", r.createdAt).put("enabled", r.enabled)
            )
        }
        val ntfArr = JSONArray()
        overview.notifications.forEach { n ->
            ntfArr.put(
                JSONObject()
                    .put("id", n.id).put("kind", n.kind).put("title", n.title)
                    .put("body", n.body).put("at", n.at).put("delivered", n.delivered)
            )
        }
        obj.put("reminders", remArr)
        obj.put("routines", rtnArr)
        obj.put("notifications", ntfArr)
        if (overview.locationName != null) obj.put("locationName", overview.locationName)
        prefs.edit().putString("agent_overview_cache", obj.toString()).apply()
    }

    fun loadCachedOverview(): AgentOverview? {
        val raw = prefs.getString("agent_overview_cache", null) ?: return null
        return runCatching {
            val json = JSONObject(raw)
            val remArr = json.optJSONArray("reminders") ?: JSONArray()
            val rtnArr = json.optJSONArray("routines") ?: JSONArray()
            val ntfArr = json.optJSONArray("notifications") ?: JSONArray()
            AgentOverview(
                reminders = List(remArr.length()) { parseReminder(remArr.getJSONObject(it)) },
                routines = List(rtnArr.length()) { parseRoutine(rtnArr.getJSONObject(it)) },
                notifications = List(ntfArr.length()) { parseNotification(ntfArr.getJSONObject(it)) },
                locationName = json.optString("locationName").takeIf { it.isNotBlank() && it != "null" },
            )
        }.getOrNull()
    }

    /** True only after the user has active cloud-backed reminders/routines; keeps fresh installs offline. */
    fun hasActiveCloudAutomation(): Boolean {
        val cached = loadCachedOverview() ?: return false
        return cached.reminders.any { !it.done && !it.fired } || cached.routines.any { it.enabled }
    }

    suspend fun fetchAgentOverview(): AgentOverview? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/agent/overview").openConnection() as HttpURLConnection).apply {
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 20_000
            }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val remArr = json.optJSONArray("reminders") ?: JSONArray()
            val rtnArr = json.optJSONArray("routines") ?: JSONArray()
            val ntfArr = json.optJSONArray("notifications") ?: JSONArray()
            AgentOverview(
                reminders = List(remArr.length()) { parseReminder(remArr.getJSONObject(it)) },
                routines = List(rtnArr.length()) { parseRoutine(rtnArr.getJSONObject(it)) },
                notifications = List(ntfArr.length()) { parseNotification(ntfArr.getJSONObject(it)) },
                locationName = json.optString("locationName").takeIf { it.isNotBlank() && it != "null" },
            ).also { saveCachedOverview(it) }
        }.getOrNull()
    }

    suspend fun setLocation(location: String): String? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/agent/location").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
            }
            OutputStreamWriter(conn.outputStream).use { it.write(JSONObject().put("location", location).toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            JSONObject(body).optString("locationName").takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    suspend fun createReminder(text: String, dueAt: Long): NovaReminder? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/reminders").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
            }
            val payload = JSONObject().put("text", text).put("dueAt", dueAt)
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            parseReminder(JSONObject(body).getJSONObject("reminder"))
        }.getOrNull()
    }

    suspend fun toggleReminder(id: String, done: Boolean): NovaReminder? =
        updateReminder(id, done = done)

    suspend fun updateReminder(
        id: String,
        done: Boolean? = null,
        text: String? = null,
        dueAt: Long? = null,
    ): NovaReminder? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/reminders/$id").openConnection() as HttpURLConnection).apply {
                requestMethod = "PATCH"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
            }
            val patch = JSONObject()
            if (done != null) patch.put("done", done)
            if (text != null) patch.put("text", text)
            if (dueAt != null) patch.put("dueAt", dueAt)
            OutputStreamWriter(conn.outputStream).use { it.write(patch.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            parseReminder(JSONObject(body).getJSONObject("reminder"))
        }.getOrNull()
    }

    suspend fun deleteReminder(id: String): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/reminders/$id").openConnection() as HttpURLConnection).apply {
                requestMethod = "DELETE"
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
            }
            conn.responseCode in 200..299
        }.getOrDefault(false)
    }

    suspend fun createRoutine(prompt: String, timeHHMM: String, repeat: String): NovaRoutine? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/routines").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
            }
            val payload = JSONObject()
                .put("prompt", prompt)
                .put("timeHHMM", timeHHMM)
                .put("repeat", repeat)
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            parseRoutine(JSONObject(body).getJSONObject("routine"))
        }.getOrNull()
    }

    suspend fun toggleRoutine(id: String, enabled: Boolean): NovaRoutine? =
        updateRoutine(id, enabled = enabled)

    suspend fun updateRoutine(
        id: String,
        enabled: Boolean? = null,
        prompt: String? = null,
        timeHHMM: String? = null,
        repeat: String? = null,
    ): NovaRoutine? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/routines/$id").openConnection() as HttpURLConnection).apply {
                requestMethod = "PATCH"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
                doOutput = true
            }
            val patch = JSONObject()
            if (enabled != null) patch.put("enabled", enabled)
            if (prompt != null) patch.put("prompt", prompt)
            if (timeHHMM != null) patch.put("timeHHMM", timeHHMM)
            if (repeat != null) patch.put("repeat", repeat)
            OutputStreamWriter(conn.outputStream).use { it.write(patch.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            parseRoutine(JSONObject(body).getJSONObject("routine"))
        }.getOrNull()
    }

    suspend fun deleteRoutine(id: String): Boolean = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/routines/$id").openConnection() as HttpURLConnection).apply {
                requestMethod = "DELETE"
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 12_000
                readTimeout = 15_000
            }
            conn.responseCode in 200..299
        }.getOrDefault(false)
    }

    suspend fun runMorningBriefing(): Pair<String, NovaNotificationItem>? = withContext(Dispatchers.IO) {
        runCatching {
            val conn = (URL("${serverUrl.trimEnd('/')}/api/briefing/run").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 15_000
                readTimeout = 45_000
                doOutput = true
            }
            OutputStreamWriter(conn.outputStream).use { it.write("{}") }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val json = JSONObject(body)
            val text = json.optString("text", "")
            val notif = parseNotification(json.getJSONObject("notification"))
            text to notif
        }.getOrNull()
    }

    /** 100% offline client-side extraction for DOCX, EPUB, HTML, and plain text. */
    suspend fun extractDocumentLocally(filename: String, bytes: ByteArray): String? = withContext(Dispatchers.IO) {
        val ext = filename.lowercase().substringAfterLast('.', "")
        runCatching {
            when (ext) {
                "docx" -> extractDocxXml(bytes)
                "epub" -> extractEpubChapters(bytes)
                "html", "htm" -> stripHtmlTags(bytes.toString(Charsets.UTF_8))
                "pdf" -> null
                else -> bytes.toString(Charsets.UTF_8).trim().takeIf { it.isNotBlank() }
            }
        }.getOrNull()
    }

    private fun extractDocxXml(bytes: ByteArray): String? {
        var xmlBytes: ByteArray? = null
        ZipInputStream(ByteArrayInputStream(bytes)).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                if (entry.name.equals("word/document.xml", ignoreCase = true)) {
                    xmlBytes = zis.readBytes()
                    break
                }
                entry = zis.nextEntry
            }
        }
        val docBytes = xmlBytes ?: return null
        val parser = Xml.newPullParser()
        parser.setInput(ByteArrayInputStream(docBytes), "UTF-8")
        val sb = StringBuilder()
        var event = parser.eventType
        while (event != XmlPullParser.END_DOCUMENT) {
            when (event) {
                XmlPullParser.START_TAG -> {
                    when (parser.name) {
                        "t", "w:t" -> {
                            val txt = parser.nextText()
                            if (txt.isNotEmpty()) sb.append(txt)
                        }
                        "tab", "w:tab" -> sb.append('\t')
                        "br", "w:br" -> sb.append('\n')
                    }
                }
                XmlPullParser.END_TAG -> {
                    if (parser.name == "p" || parser.name == "w:p") {
                        if (sb.isNotEmpty() && sb.last() != '\n') sb.append('\n')
                    }
                }
            }
            event = parser.next()
        }
        return sb.toString().replace(Regex("\n{3,}"), "\n\n").trim().takeIf { it.isNotBlank() }
    }

    private fun extractEpubChapters(bytes: ByteArray): String? {
        val entries = mutableListOf<Pair<String, String>>()
        ZipInputStream(ByteArrayInputStream(bytes)).use { zis ->
            var entry = zis.nextEntry
            while (entry != null) {
                val lower = entry.name.lowercase()
                if (!entry.isDirectory && (lower.endsWith(".xhtml") || lower.endsWith(".html") || lower.endsWith(".htm"))) {
                    val raw = zis.readBytes().toString(Charsets.UTF_8)
                    val clean = stripHtmlTags(raw)
                    if (clean.isNotBlank()) entries.add(entry.name to clean)
                }
                entry = zis.nextEntry
            }
        }
        if (entries.isEmpty()) return null
        return entries.sortedBy { it.first }.joinToString("\n\n") { it.second }.trim().takeIf { it.isNotBlank() }
    }

    private fun stripHtmlTags(raw: String): String {
        val noScripts = raw
            .replace(Regex("<(script|style)[^>]*>[\\s\\S]*?</\\1>", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("</?(p|div|br|h[1-6]|li|tr|blockquote)[^>]*>", RegexOption.IGNORE_CASE), "\n")
            .replace(Regex("<[^>]+>"), " ")
        return noScripts
            .replace("&nbsp;", " ")
            .replace("&amp;", "&")
            .replace("&lt;", "<")
            .replace("&gt;", ">")
            .replace("&quot;", "\"")
            .replace("&#39;", "'")
            .replace(Regex("[ \\t]+"), " ")
            .replace(Regex("\n{3,}"), "\n\n")
            .trim()
    }

    suspend fun extractDocument(filename: String, bytes: ByteArray): String? = withContext(Dispatchers.IO) {
        runCatching {
            val b64 = Base64.encodeToString(bytes, Base64.NO_WRAP)
            val conn = (URL("${serverUrl.trimEnd('/')}/api/documents/extract").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 20_000
                readTimeout = 45_000
                doOutput = true
            }
            val payload = JSONObject().put("filename", filename).put("dataBase64", b64)
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            JSONObject(body).optString("text").takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    // ---- Sync ----------------------------------------------------------------

    var userId: String
        get() {
            var id = prefs.getString("user_id", null)
            if (id == null) {
                id = "u_" + java.util.UUID.randomUUID().toString().replace("-", "").take(14)
                prefs.edit().putString("user_id", id).apply()
            }
            return id
        }
        set(value) = prefs.edit().putString("user_id", value.trim()).apply()

    /** Pushes memories/moods/documents to the server union-merge store and
     *  adopts the merged result. Best-effort: silently no-ops offline. */
    suspend fun syncPersonalData(
        memories: List<String>,
        moods: List<NovaMood>,
        documents: List<NovaDocument>,
    ): Triple<List<String>, List<NovaMood>, List<NovaDocument>>? = withContext(Dispatchers.IO) {
        runCatching {
            val payload = JSONObject()
            val memArr = JSONArray()
            memories.forEach { memArr.put(it) }
            payload.put("memories", memArr)

            val moodArr = JSONArray()
            moods.forEach { m ->
                moodArr.put(
                    JSONObject()
                        .put("id", "m_${m.at}")
                        .put("at", m.at)
                        .put("mood", m.mood)
                        .put("note", m.note)
                )
            }
            payload.put("moods", moodArr)

            val docArr = JSONArray()
            documents.forEach { d ->
                val chunks = JSONArray()
                chunks.put(
                    JSONObject()
                        .put("id", "c0")
                        .put("docName", d.name)
                        .put("chunkIndex", 0)
                        .put("content", d.content)
                )
                docArr.put(
                    JSONObject()
                        .put("name", d.name)
                        .put("addedAt", System.currentTimeMillis())
                        .put("sizeBytes", d.content.length)
                        .put("chunks", chunks)
                        .put("annotations", serializeAnnotations(d.annotations))
                )
            }
            payload.put("documents", docArr)

            val conn = (URL("${serverUrl.trimEnd('/')}/api/sync/push").openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                setRequestProperty("Content-Type", "application/json")
                setRequestProperty("x-nova-user", userId)
                connectTimeout = 15_000
                readTimeout = 20_000
                doOutput = true
            }
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            if (conn.responseCode !in 200..299) return@runCatching null
            val body = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
            val state = JSONObject(body).getJSONObject("state")

            val mergedMemories = runCatching {
                val arr = state.optJSONArray("memories") ?: JSONArray()
                List(arr.length()) { arr.getString(it) }
            }.getOrDefault(memories)

            val mergedMoods = runCatching {
                val arr = state.optJSONArray("moods") ?: JSONArray()
                List(arr.length()) {
                    val o = arr.getJSONObject(it)
                    NovaMood(o.getLong("at"), o.getInt("mood"), o.optString("note", ""))
                }
            }.getOrDefault(moods)

            val mergedDocs = runCatching {
                val arr = state.optJSONArray("documents") ?: JSONArray()
                List(arr.length()) {
                    val o = arr.getJSONObject(it)
                    val chunks = o.optJSONArray("chunks")
                    val content = if (chunks != null && chunks.length() > 0) {
                        (0 until chunks.length()).joinToString("\n") { ci ->
                            chunks.getJSONObject(ci).optString("content", "")
                        }
                    } else ""
                    NovaDocument(
                        name = o.getString("name"),
                        content = content,
                        annotations = parseAnnotations(o.optJSONArray("annotations")),
                    )
                }
            }.getOrDefault(documents)

            Triple(mergedMemories, mergedMoods, mergedDocs)
        }.getOrNull()
    }

    /** Streaming chat: invokes [onToken] per streamed fragment and [onTool] when a tool executes.
     *  Falls back to the one-shot endpoint if the stream endpoint is unavailable. */
    suspend fun sendChatStreaming(
        message: String,
        history: List<NovaMessage>,
        memories: List<String>,
        ragContext: String,
        imageDataUrl: String? = null,
        onTool: (String) -> Unit = {},
        onToken: (String) -> Unit,
    ): NovaChatResult = withContext(Dispatchers.IO) {
        val endpoint = URL("${serverUrl.trimEnd('/')}/api/chat/stream")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("x-nova-user", userId)
            connectTimeout = 20_000
            readTimeout = 120_000
            doOutput = true
        }

        val historyJson = JSONArray()
        history.takeLast(14).forEach { msg ->
            if (!msg.isError) {
                historyJson.put(JSONObject().put("role", msg.role).put("text", msg.text))
            }
        }

        val payload = JSONObject()
            .put("message", message)
            .put("history", historyJson)
            .put("systemInstruction", buildSystemInstruction(memories))
            .put("ragContext", ragContext)
            .put("webSearch", webSearch)
            .put("thinkingMode", thinkingMode)
            .put("clientTimezone", TimeZone.getDefault().id)
            .apply { if (!imageDataUrl.isNullOrBlank()) put("imageDataUrl", imageDataUrl) }

        try {
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }

            val code = conn.responseCode
            val contentType = conn.getHeaderField("Content-Type") ?: ""
            if (code !in 200..299 || !contentType.contains("text/event-stream")) {
                return@withContext sendChat(message, history, memories, ragContext, imageDataUrl)
            }

            val reader = BufferedReader(InputStreamReader(conn.inputStream))
            val text = StringBuilder()
            val remembered = mutableListOf<String>()
            val forgotten = mutableListOf<String>()
            val loggedMoods = mutableListOf<Pair<Int, String>>()
            val openUrls = mutableListOf<String>()
            val generatedImages = mutableListOf<String>()
            var dataLine = StringBuilder()

            fun dispatch(jsonText: String) {
                val ev = runCatching { JSONObject(jsonText) }.getOrNull() ?: return
                when (ev.optString("type")) {
                    "tool" -> {
                        val toolName = ev.optString("name")
                        if (toolName.isNotBlank()) onTool(toolName)
                    }
                    "token" -> {
                        val t = ev.optString("text")
                        text.append(t)
                        onToken(t)
                    }
                    "done" -> {
                        val actions = ev.optJSONArray("actions") ?: JSONArray()
                        for (i in 0 until actions.length()) {
                            val act = actions.getJSONObject(i)
                            when (act.optString("type")) {
                                "remember" -> act.optString("fact").takeIf { it.isNotBlank() }?.let { remembered.add(it) }
                                "forget" -> act.optString("query").takeIf { it.isNotBlank() }?.let { forgotten.add(it) }
                                "log_mood" -> loggedMoods.add(act.optInt("mood", 3) to act.optString("note", ""))
                                "open_url" -> act.optString("url").takeIf { it.isNotBlank() }?.let { openUrls.add(it) }
                                "generated_image", "image" -> act.optString("dataUrl").takeIf { it.isNotBlank() }?.let { generatedImages.add(it) }
                            }
                        }
                    }
                    "error" -> throw IllegalStateException(ev.optString("error", "Stream error"))
                }
            }

            while (true) {
                coroutineContext.ensureActive()
                val line = reader.readLine() ?: break
                if (line.isEmpty()) {
                    if (dataLine.isNotEmpty()) {
                        dispatch(dataLine.toString())
                        dataLine = StringBuilder()
                    }
                } else if (line.startsWith("data:")) {
                    dataLine.append(line.removePrefix("data:").trim())
                }
            }
            if (dataLine.isNotEmpty()) dispatch(dataLine.toString())

            NovaChatResult(
                text = text.toString().ifBlank { "Done." },
                rememberedFacts = remembered,
                forgottenQueries = forgotten,
                loggedMoods = loggedMoods,
                openUrls = openUrls,
                generatedImages = generatedImages,
            )
        } finally {
            runCatching { conn.disconnect() }
        }
    }

    suspend fun sendChat(
        message: String,
        history: List<NovaMessage>,
        memories: List<String>,
        ragContext: String,
        imageDataUrl: String? = null,
    ): NovaChatResult = withContext(Dispatchers.IO) {
        val endpoint = URL("${serverUrl.trimEnd('/')}/api/chat")
        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            setRequestProperty("Content-Type", "application/json")
            setRequestProperty("x-nova-user", userId)
            connectTimeout = 20_000
            readTimeout = 45_000
            doOutput = true
        }

        val historyJson = JSONArray()
        history.takeLast(14).forEach { msg ->
            if (!msg.isError) {
                historyJson.put(JSONObject().put("role", msg.role).put("text", msg.text))
            }
        }

        val payload = JSONObject()
            .put("message", message)
            .put("history", historyJson)
            .put("systemInstruction", buildSystemInstruction(memories))
            .put("ragContext", ragContext)
            .put("webSearch", webSearch)
            .put("thinkingMode", thinkingMode)
            .put("clientTimezone", TimeZone.getDefault().id)
            .apply { if (!imageDataUrl.isNullOrBlank()) put("imageDataUrl", imageDataUrl) }

        OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }

        val code = conn.responseCode
        val stream = if (code in 200..299) conn.inputStream else conn.errorStream
        val body = BufferedReader(InputStreamReader(stream)).use { it.readText() }
        val json = JSONObject(body)

        if (code !in 200..299) {
            throw IllegalStateException(json.optString("error", "Request failed ($code)"))
        }

        val remembered = mutableListOf<String>()
        val forgotten = mutableListOf<String>()
        val loggedMoods = mutableListOf<Pair<Int, String>>()
        val openUrls = mutableListOf<String>()
        val generatedImages = mutableListOf<String>()

        val actions = json.optJSONArray("actions") ?: JSONArray()
        for (i in 0 until actions.length()) {
            val act = actions.getJSONObject(i)
            when (act.optString("type")) {
                "remember" -> act.optString("fact").takeIf { it.isNotBlank() }?.let { remembered.add(it) }
                "forget" -> act.optString("query").takeIf { it.isNotBlank() }?.let { forgotten.add(it) }
                "log_mood" -> loggedMoods.add(act.optInt("mood", 3) to act.optString("note", ""))
                "open_url" -> act.optString("url").takeIf { it.isNotBlank() }?.let { openUrls.add(it) }
                "generated_image", "image" -> act.optString("dataUrl").takeIf { it.isNotBlank() }?.let { generatedImages.add(it) }
            }
        }

        NovaChatResult(
            text = json.optString("text", "Done."),
            rememberedFacts = remembered,
            forgottenQueries = forgotten,
            loggedMoods = loggedMoods,
            openUrls = openUrls,
            generatedImages = generatedImages,
        )
    }

    /** Streams directly from a local LAN Ollama (/api/chat) or OpenAI-compatible LM Studio (/v1/chat/completions) server. */
    suspend fun streamLocalServerChat(
        message: String,
        history: List<NovaMessage>,
        systemInstruction: String,
        ragContext: String = "",
        onToken: (String) -> Unit,
    ): String = withContext(Dispatchers.IO) {
        val base = localServerUrl.trim().trimEnd('/')
        if (base.isBlank()) throw IllegalStateException("Local server URL not configured.")
        val model = localServerModel.trim().ifBlank { "llama3.2" }
        val isOpenAiCompat = base.endsWith("/v1") || base.contains("/v1/")
        val endpoint = URL(if (isOpenAiCompat) "$base/chat/completions" else "$base/api/chat")

        val msgs = JSONArray()
        val sys = buildString {
            append(systemInstruction)
            if (ragContext.isNotBlank()) {
                append("\n\n")
                append(ragContext)
            }
        }
        msgs.put(JSONObject().put("role", "system").put("content", sys))
        history.takeLast(12).forEach { m ->
            if (!m.isError && m.text.isNotBlank()) {
                msgs.put(JSONObject().put("role", if (m.role == "assistant") "assistant" else "user").put("content", m.text))
            }
        }
        msgs.put(JSONObject().put("role", "user").put("content", message))

        val payload = JSONObject()
            .put("model", model)
            .put("messages", msgs)
            .put("stream", true)

        val conn = (endpoint.openConnection() as HttpURLConnection).apply {
            requestMethod = "POST"
            setRequestProperty("Content-Type", "application/json")
            connectTimeout = 10_000
            readTimeout = 120_000
            doOutput = true
        }
        try {
            OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }
            val code = conn.responseCode
            if (code !in 200..299) {
                val errBody = runCatching { BufferedReader(InputStreamReader(conn.errorStream)).use { it.readText() } }.getOrDefault("")
                throw IllegalStateException("Local server HTTP $code ${errBody.take(120)}")
            }
            val reader = BufferedReader(InputStreamReader(conn.inputStream))
            val out = StringBuilder()
            while (true) {
                coroutineContext.ensureActive()
                val rawLine = reader.readLine() ?: break
                val trimmed = rawLine.trim()
                if (trimmed.isEmpty()) continue
                if (isOpenAiCompat) {
                    if (!trimmed.startsWith("data:")) continue
                    val data = trimmed.removePrefix("data:").trim()
                    if (data == "[DONE]") break
                    val obj = runCatching { JSONObject(data) }.getOrNull() ?: continue
                    val token = obj.optJSONArray("choices")?.optJSONObject(0)
                        ?.optJSONObject("delta")?.optString("content").orEmpty()
                    if (token.isNotEmpty()) {
                        out.append(token)
                        onToken(token)
                    }
                } else {
                    val obj = runCatching { JSONObject(trimmed) }.getOrNull() ?: continue
                    val token = obj.optJSONObject("message")?.optString("content").orEmpty()
                    if (token.isNotEmpty()) {
                        out.append(token)
                        onToken(token)
                    }
                    if (obj.optBoolean("done", false)) break
                }
            }
            out.toString()
        } finally {
            runCatching { conn.disconnect() }
        }
    }
}
