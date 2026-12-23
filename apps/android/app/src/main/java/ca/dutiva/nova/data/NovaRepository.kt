package ca.dutiva.nova.data

import android.content.Context
import ca.dutiva.nova.BuildConfig
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.util.TimeZone

data class NovaMessage(
    val id: String,
    val role: String, // "user" | "assistant"
    val text: String,
    val sources: List<String> = emptyList(),
    val isError: Boolean = false,
    val createdAt: Long = 0L,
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

data class NovaDocument(
    val name: String,
    val content: String,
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
)

class NovaRepository(context: Context) {
    private val prefs = context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", BuildConfig.NOVA_SERVER_URL) ?: BuildConfig.NOVA_SERVER_URL
        set(value) = prefs.edit().putString("server_url", value.trimEnd('/')).apply()

    var assistantName: String
        get() = prefs.getString("assistant_name", "Nova") ?: "Nova"
        set(value) = prefs.edit().putString("assistant_name", value.ifBlank { "Nova" }).apply()

    var offlineMode: Boolean
        get() = prefs.getBoolean("offline_mode", false)
        set(value) = prefs.edit().putBoolean("offline_mode", value).apply()

    var selectedModel: String
        get() = prefs.getString("selected_model", "gemma3n2b") ?: "gemma3n2b"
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

    fun loadMemories(): List<String> {
        val raw = prefs.getString("memories", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) { arr.getString(it) }
        }.getOrDefault(emptyList())
    }

    fun saveMemories(list: List<String>) {
        val arr = JSONArray()
        list.take(50).forEach { arr.put(it) }
        prefs.edit().putString("memories", arr.toString()).apply()
    }

    fun loadDocuments(): List<NovaDocument> {
        val raw = prefs.getString("documents", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                NovaDocument(obj.getString("name"), obj.getString("content"))
            }
        }.getOrDefault(emptyList())
    }

    fun saveDocuments(docs: List<NovaDocument>) {
        val arr = JSONArray()
        docs.forEach { d ->
            arr.put(JSONObject().put("name", d.name).put("content", d.content))
        }
        prefs.edit().putString("documents", arr.toString()).apply()
    }

    fun loadMoods(): List<NovaMood> {
        val raw = prefs.getString("moods", "[]") ?: "[]"
        return runCatching {
            val arr = JSONArray(raw)
            List(arr.length()) {
                val obj = arr.getJSONObject(it)
                NovaMood(obj.getLong("at"), obj.getInt("mood"), obj.optString("note", ""))
            }
        }.getOrDefault(emptyList())
    }

    fun saveMoods(moods: List<NovaMood>) {
        val arr = JSONArray()
        moods.takeLast(400).forEach { m ->
            arr.put(JSONObject().put("at", m.at).put("mood", m.mood).put("note", m.note))
        }
        prefs.edit().putString("moods", arr.toString()).apply()
    }

    fun retrieveRelevantDocs(query: String, docs: List<NovaDocument>): Pair<String, List<String>> {
        if (docs.isEmpty()) return "" to emptyList()
        val terms = query.lowercase()
            .split(Regex("[^a-z0-9]+"))
            .filter { it.length >= 3 }
            .toSet()
        if (terms.isEmpty()) return "" to emptyList()

        val matches = docs.mapNotNull { doc ->
            val lower = doc.content.lowercase()
            val hits = terms.count { lower.contains(it) || doc.name.lowercase().contains(it) }
            if (hits > 0) doc to hits else null
        }.sortedByDescending { it.second }.take(3)

        if (matches.isEmpty()) return "" to emptyList()
        val excerpts = matches.mapIndexed { idx, (doc, _) ->
            "[Excerpt ${idx + 1} — ${doc.name}]\n${doc.content.take(1200)}"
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

    fun loadMessages(): List<NovaMessage> {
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

    fun saveMessages(list: List<NovaMessage>) {
        val arr = JSONArray()
        list.takeLast(300).forEach { m ->
            val src = JSONArray()
            m.sources.forEach { src.put(it) }
            arr.put(
                JSONObject()
                    .put("id", m.id)
                    .put("role", m.role)
                    .put("text", m.text)
                    .put("sources", src)
                    .put("isError", m.isError)
            )
        }
        prefs.edit().putString("messages", arr.toString()).apply()
    }

    // ---- Conversations (sync-compatible with the web client) -------------------

    fun loadConversations(): List<NovaConversation> {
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

    fun saveConversations(list: List<NovaConversation>) {
        val arr = JSONArray()
        list.take(100).forEach { c ->
            val msgs = JSONArray()
            c.messages.takeLast(200).forEach { m ->
                msgs.put(
                    JSONObject()
                        .put("id", m.id)
                        .put("role", m.role)
                        .put("text", m.text)
                        .put("createdAt", if (m.createdAt > 0) m.createdAt else System.currentTimeMillis())
                        .put("error", m.isError)
                )
            }
            arr.put(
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
        prefs.edit().putString("conversations", arr.toString()).apply()
    }

    /** Full sync push including conversations; adopts the merged state.
     *  Returns merged conversations, or null when offline. */
    suspend fun syncConversations(
        conversations: List<NovaConversation>,
        memories: List<String>,
    ): Pair<List<NovaConversation>, List<String>>? = withContext(Dispatchers.IO) {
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

            Pair(mergedConvs, mergedMems)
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
                    NovaDocument(o.getString("name"), content)
                }
            }.getOrDefault(documents)

            Triple(mergedMemories, mergedMoods, mergedDocs)
        }.getOrNull()
    }

    /** Streaming chat: invokes [onToken] per streamed fragment. Falls back to
     *  the one-shot endpoint if the stream endpoint is unavailable. */
    suspend fun sendChatStreaming(
        message: String,
        history: List<NovaMessage>,
        memories: List<String>,
        ragContext: String,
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
            .put("clientTimezone", TimeZone.getDefault().id)

        OutputStreamWriter(conn.outputStream).use { it.write(payload.toString()) }

        val code = conn.responseCode
        val contentType = conn.getHeaderField("Content-Type") ?: ""
        if (code !in 200..299 || !contentType.contains("text/event-stream")) {
            // Fall back to one-shot
            return@withContext sendChat(message, history, memories, ragContext)
        }

        val reader = BufferedReader(InputStreamReader(conn.inputStream))
        val text = StringBuilder()
        val remembered = mutableListOf<String>()
        val forgotten = mutableListOf<String>()
        val loggedMoods = mutableListOf<Pair<Int, String>>()
        val openUrls = mutableListOf<String>()
        var dataLine = StringBuilder()

        fun dispatch(jsonText: String) {
            val ev = runCatching { JSONObject(jsonText) }.getOrNull() ?: return
            when (ev.optString("type")) {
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
                        }
                    }
                }
                "error" -> throw IllegalStateException(ev.optString("error", "Stream error"))
            }
        }

        while (true) {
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
        )
    }

    suspend fun sendChat(
        message: String,
        history: List<NovaMessage>,
        memories: List<String>,
        ragContext: String,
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
            .put("clientTimezone", TimeZone.getDefault().id)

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

        val actions = json.optJSONArray("actions") ?: JSONArray()
        for (i in 0 until actions.length()) {
            val act = actions.getJSONObject(i)
            when (act.optString("type")) {
                "remember" -> act.optString("fact").takeIf { it.isNotBlank() }?.let { remembered.add(it) }
                "forget" -> act.optString("query").takeIf { it.isNotBlank() }?.let { forgotten.add(it) }
                "log_mood" -> loggedMoods.add(act.optInt("mood", 3) to act.optString("note", ""))
            }
        }

        NovaChatResult(
            text = json.optString("text", "Done."),
            rememberedFacts = remembered,
            forgottenQueries = forgotten,
            loggedMoods = loggedMoods,
        )
    }
}
