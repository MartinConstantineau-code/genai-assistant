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
)

class NovaRepository(context: Context) {
    private val prefs = context.getSharedPreferences("nova_native_prefs", Context.MODE_PRIVATE)

    var serverUrl: String
        get() = prefs.getString("server_url", BuildConfig.NOVA_SERVER_URL) ?: BuildConfig.NOVA_SERVER_URL
        set(value) = prefs.edit().putString("server_url", value.trimEnd('/')).apply()

    var assistantName: String
        get() = prefs.getString("assistant_name", "Nova") ?: "Nova"
        set(value) = prefs.edit().putString("assistant_name", value.ifBlank { "Nova" }).apply()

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
