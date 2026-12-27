package ca.dutiva.nova.ui

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.widget.Toast
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import androidx.activity.result.PickVisualMediaRequest
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.Image
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Notifications
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Stop
import androidx.compose.material.icons.filled.UploadFile
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.foundation.clickable
import androidx.compose.material3.FilterChip
import androidx.compose.material3.IconButtonDefaults
import androidx.compose.material3.Slider
import androidx.compose.material3.Surface
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.isActive
import java.io.ByteArrayOutputStream
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.TextButton
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledIconButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.unit.dp
import android.app.NotificationChannel
import android.app.NotificationManager
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.PushPin
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.NavigationDrawerItem
import androidx.compose.material3.rememberDrawerState
import androidx.compose.material3.DrawerValue
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaDocument
import ca.dutiva.nova.data.NovaMessage
import ca.dutiva.nova.data.NovaMood
import ca.dutiva.nova.data.NovaRepository
import kotlinx.coroutines.launch
import java.util.Locale

private enum class NovaTab(val label: String) {
    Chat("Chat"),
    Automation("Tasks"),
    Docs("Docs"),
    Memory("Memory"),
    Media("Media"),
    Mood("Mood"),
    Settings("Settings"),
}

fun smartTitle(text: String): String {
    var t = text.trim().replace(Regex("\\s+"), " ")
    t = t.replace(Regex("^(hey|hi|hello|ok|okay|yo)?\\s*nova[,!?\\s]*", RegexOption.IGNORE_CASE), "")
    t = t.replace(Regex("^(please\\s+)?(can|could|would|will)\\s+you\\s+(please\\s+)?", RegexOption.IGNORE_CASE), "")
    t = t.replace(Regex("^(tell me|explain|describe|show me)\\s+(about\\s+)?", RegexOption.IGNORE_CASE), "")
    t = t.trim()
    if (t.isEmpty()) t = text.trim()
    if (t.length > 40) t = t.take(40).trimEnd() + "…"
    return t.replaceFirstChar { it.uppercase() }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovaApp(startAction: String? = null) {
    val context = LocalContext.current
    val repo = remember { NovaRepository(context) }
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(NovaTab.Chat) }

    // Conversations — sync-compatible with the web client.
    val conversations = remember {
        mutableStateListOf<NovaConversation>().apply {
            val loaded = repo.loadConversations()
            if (loaded.isNotEmpty()) {
                addAll(loaded)
            } else {
                // migrate legacy flat message history, if any
                val legacy = repo.loadMessages()
                val now = System.currentTimeMillis()
                add(
                    NovaConversation(
                        id = "conv_${now}",
                        title = if (legacy.isEmpty()) "New chat" else smartTitle(legacy.first().text),
                        createdAt = now,
                        updatedAt = now,
                        messages = legacy,
                    )
                )
            }
        }
    }
    var activeConvId by remember { mutableStateOf(conversations.firstOrNull()?.id ?: "") }

    val memories = remember { mutableStateListOf<String>().apply { addAll(repo.loadMemories()) } }
    val documents = remember { mutableStateListOf<NovaDocument>().apply { addAll(repo.loadDocuments()) } }
    val moods = remember { mutableStateListOf<NovaMood>().apply { addAll(repo.loadMoods()) } }

    var speakReplies by remember { mutableStateOf(repo.speakReplies) }
    var webSearch by remember { mutableStateOf(repo.webSearch) }
    var thinkingMode by remember { mutableStateOf(repo.thinkingMode) }
    var offlineMode by remember { mutableStateOf(repo.offlineMode) }
    var autoFallbackToLocal by remember { mutableStateOf(repo.autoFallbackToLocal) }
    var localServerUrl by remember { mutableStateOf(repo.localServerUrl) }
    var localServerModel by remember { mutableStateOf(repo.localServerModel) }
    var chatBubbleRadius by remember { mutableIntStateOf(repo.chatBubbleRadius) }
    var accentTint by remember { mutableStateOf(repo.accentTint) }
    var bubbleTintStyle by remember { mutableStateOf(repo.bubbleTintStyle) }
    var fontFamily by remember { mutableStateOf(repo.fontFamily) }
    var voiceEngine by remember { mutableStateOf(repo.voiceEngine) }
    var voiceName by remember { mutableStateOf(repo.voiceName) }
    var assistantName by remember { mutableStateOf(repo.assistantName) }
    var serverUrl by remember { mutableStateOf(repo.serverUrl) }
    var cloudSyncEnabled by remember { mutableStateOf(repo.cloudSyncEnabled) }
    var cloudAutomationActivated by remember { mutableStateOf(false) }
    var syncCode by remember { mutableStateOf(repo.userId) }
    var isSending by remember { mutableStateOf(false) }
    var activeTool by remember { mutableStateOf<String?>(null) }
    var sendJob by remember { mutableStateOf<Job?>(null) }
    var unlocked by remember { mutableStateOf(repo.pinHash == null) }
    var voiceTrigger by remember { mutableStateOf(0) }
    var voiceModeOpen by remember { mutableStateOf(false) }
    var globalSearchOpen by remember { mutableStateOf(false) }
    var readerDoc by remember { mutableStateOf<NovaDocument?>(null) }

    val speechPlayer = remember { NovaSpeechPlayer(context, repo, scope) }
    val onDeviceEngine = remember { ca.dutiva.nova.ondevice.OnDeviceEngine(context) }

    val drawerState = rememberDrawerState(DrawerValue.Closed)

    val activeConv = conversations.firstOrNull { it.id == activeConvId } ?: conversations.firstOrNull()

    if (!unlocked) {
        PinLockScreen(
            expectedHash = repo.pinHash ?: "",
            onUnlock = { unlocked = true },
        )
        return@NovaApp
    }

    fun persistConversations() {
        repo.saveConversations(conversations.toList())
    }

    fun reloadAfterBackupRestore() {
        val restoredConversations = repo.loadConversations()
        conversations.clear()
        if (restoredConversations.isNotEmpty()) {
            conversations.addAll(restoredConversations)
        } else {
            val now = System.currentTimeMillis()
            conversations.add(
                NovaConversation(
                    id = "conv_${now}_empty",
                    title = "New chat",
                    createdAt = now,
                    updatedAt = now,
                ),
            )
        }
        activeConvId = conversations.firstOrNull()?.id ?: ""
        memories.clear(); memories.addAll(repo.loadMemories())
        documents.clear(); documents.addAll(repo.loadDocuments())
        moods.clear(); moods.addAll(repo.loadMoods())
        speakReplies = repo.speakReplies
        webSearch = repo.webSearch
        thinkingMode = repo.thinkingMode
        offlineMode = repo.offlineMode
        autoFallbackToLocal = repo.autoFallbackToLocal
        localServerUrl = repo.localServerUrl
        localServerModel = repo.localServerModel
        chatBubbleRadius = repo.chatBubbleRadius
        accentTint = repo.accentTint
        bubbleTintStyle = repo.bubbleTintStyle
        fontFamily = repo.fontFamily
        voiceEngine = repo.voiceEngine
        voiceName = repo.voiceName
        assistantName = repo.assistantName
        serverUrl = repo.serverUrl
        cloudSyncEnabled = repo.cloudSyncEnabled
        syncCode = repo.userId
    }

// Launcher-shortcut actions
    androidx.compose.runtime.LaunchedEffect(startAction) {
        when (startAction) {
            "ca.dutiva.nova.NEW_CHAT" -> {
                val now = System.currentTimeMillis()
                val conv = NovaConversation(
                    id = "conv_${now}_shortcut",
                    title = "New chat",
                    createdAt = now,
                    updatedAt = now,
                )
                conversations.add(0, conv)
                activeConvId = conv.id
                persistConversations()
            }
            "ca.dutiva.nova.VOICE" -> {
                voiceTrigger++
            }
        }
    }

    fun updateConversation(id: String, transform: (NovaConversation) -> NovaConversation) {
        val idx = conversations.indexOfFirst { it.id == id }
        if (idx >= 0) {
            conversations[idx] = transform(conversations[idx])
            persistConversations()
        }
    }

    fun newConversation() {
        val existingEmpty = conversations.firstOrNull { it.messages.isEmpty() && it.title == "New chat" }
        if (existingEmpty != null) {
            activeConvId = existingEmpty.id
            currentTab = NovaTab.Chat
            return
        }
        val now = System.currentTimeMillis()
        val conv = NovaConversation(
            id = "conv_${now}_${(1000..9999).random()}",
            title = "New chat",
            createdAt = now,
            updatedAt = now,
        )
        conversations.add(0, conv)
        activeConvId = conv.id
        currentTab = NovaTab.Chat
        persistConversations()
    }

    fun pushSync() {
        if (!repo.cloudSyncEnabled) return
        scope.launch {
            val merged = repo.syncAll(
                conversations = conversations.toList(),
                memories = memories.toList(),
                moods = moods.toList(),
                documents = documents.toList(),
            )
            if (merged != null) {
                conversations.clear()
                if (merged.conversations.isNotEmpty()) {
                    conversations.addAll(merged.conversations)
                } else {
                    newConversation()
                }
                memories.clear(); memories.addAll(merged.memories); repo.saveMemories(memories)
                moods.clear(); moods.addAll(merged.moods); repo.saveMoods(moods)
                documents.clear(); documents.addAll(merged.documents); repo.saveDocuments(documents)
                persistConversations()
            }
        }
    }

    // Native Android Text-to-Speech
    var tts by remember { mutableStateOf<TextToSpeech?>(null) }
    DisposableEffect(context) {
        val engine = TextToSpeech(context) { status ->
            if (status == TextToSpeech.SUCCESS) {
                tts?.language = Locale.getDefault()
            }
        }
        tts = engine
        onDispose {
            speechPlayer.stop(engine)
            engine.shutdown()
        }
    }

    // Notification channel + permission. Fresh local-first installs are not
    // prompted until they use cloud-backed automation or already have active items.
    DisposableEffect(context, currentTab, cloudAutomationActivated) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm?.createNotificationChannel(
            NotificationChannel("nova_reminders", "Nova reminders", NotificationManager.IMPORTANCE_DEFAULT)
        )
        val usesCloudAutomation =
            currentTab == NovaTab.Automation || cloudAutomationActivated || repo.hasActiveCloudAutomation()
        if (usesCloudAutomation && android.os.Build.VERSION.SDK_INT >= 33) {
            androidx.core.app.ActivityCompat.requestPermissions(
                context as android.app.Activity,
                arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                42,
            )
        }
        onDispose { }
    }

    // Poll fired reminders/routine results only after cloud automation is in use.
    // Fresh local-first installs do not contact the server in the background.
    androidx.compose.runtime.LaunchedEffect(Unit) {
        while (true) {
            val items = if (cloudAutomationActivated || repo.hasActiveCloudAutomation()) {
                repo.pollNotifications()
            } else {
                emptyList()
            }
            val nm = context.getSystemService(NotificationManager::class.java)
            items.forEachIndexed { i, (title, body) ->
                runCatching {
                    val notif = androidx.core.app.NotificationCompat.Builder(context, "nova_reminders")
                        .setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle(title)
                        .setContentText(body.take(200))
                        .setStyle(androidx.core.app.NotificationCompat.BigTextStyle().bigText(body))
                        .setAutoCancel(true)
                        .build()
                    nm?.notify((System.currentTimeMillis() % 100000).toInt() + i, notif)
                }
            }
            kotlinx.coroutines.delay(60_000)
        }
    }

    // Full unified sync on startup when explicitly enabled (conversations, memories, moods, documents, tombstones).
    androidx.compose.runtime.LaunchedEffect(Unit) {
        if (!repo.cloudSyncEnabled) return@LaunchedEffect
        val merged = repo.syncAll(
            conversations = conversations.toList(),
            memories = memories.toList(),
            moods = moods.toList(),
            documents = documents.toList(),
        )
        if (merged != null) {
            conversations.clear()
            if (merged.conversations.isNotEmpty()) {
                conversations.addAll(merged.conversations)
            } else {
                newConversation()
            }
            memories.clear(); memories.addAll(merged.memories); repo.saveMemories(memories)
            moods.clear(); moods.addAll(merged.moods); repo.saveMoods(moods)
            documents.clear(); documents.addAll(merged.documents); repo.saveDocuments(documents)
            persistConversations()
        }
    }

    fun stopSending() {
        sendJob?.cancel()
        sendJob = null
        activeTool = null
        isSending = false
    }

    fun sendPrompt(prompt: String, imageDataUrl: String? = null) {
        val trimmed = prompt.trim()
        val conv = activeConv ?: return
        if ((trimmed.isEmpty() && imageDataUrl.isNullOrBlank()) || isSending) return
        val convId = conv.id
        val historySnapshot = conv.messages
        val now = System.currentTimeMillis()
        val displayPrompt = trimmed.ifEmpty { "Shared a photo" }
        val userMsg = NovaMessage(
            id = "u_${now}",
            role = "user",
            text = displayPrompt,
            createdAt = now,
            imageDataUrl = imageDataUrl,
        )

        val isFirst = conv.messages.isEmpty()
        updateConversation(convId) { c ->
            c.copy(
                title = if (isFirst && c.title == "New chat") smartTitle(displayPrompt) else c.title,
                updatedAt = now,
                messages = c.messages + userMsg,
            )
        }

        val (ragBlock, sources) = repo.retrieveRelevantDocs(displayPrompt, documents)
        isSending = true
        activeTool = null

        val shellId = "a_${now}"
        updateConversation(convId) { c ->
            c.copy(messages = c.messages + NovaMessage(id = shellId, role = "assistant", text = "", sources = sources, createdAt = System.currentTimeMillis()))
        }

        fun patchShell(fragment: String) {
            val c = conversations.firstOrNull { it.id == convId } ?: return
            val msgIdx = c.messages.indexOfFirst { it.id == shellId }
            if (msgIdx >= 0) {
                val updated = c.messages.toMutableList()
                updated[msgIdx] = updated[msgIdx].copy(text = updated[msgIdx].text + fragment)
                updateConversation(convId) { it.copy(messages = updated) }
            }
        }

        suspend fun runLocalInference() {
            val preset = onDeviceEngine.downloadedPreset()
            val sysPrompt = buildString {
                append("You are ")
                append(assistantName)
                append(", a helpful personal assistant. Be concise and friendly.")
                append(" You have tools: use getCurrentTime for time or date questions,")
                append(" calculate for any arithmetic, remember to store facts the user")
                append(" asks you to remember, and forget to remove them. Always use the")
                append(" tool instead of guessing.")
                if (memories.isNotEmpty()) {
                    append("\nThings you remember about the user: ")
                    append(memories.take(15).joinToString("; "))
                }
                if (ragBlock.isNotBlank()) {
                    append("\n\n")
                    append(ragBlock)
                }
            }
            if (preset != null) {
                val histTurns = historySnapshot.takeLast(10).map {
                    ca.dutiva.nova.ondevice.HistoryTurn(it.role, it.text)
                }
                val modelFile = java.io.File(onDeviceEngine.modelsDir(), preset.fileName)
                var lastLen = 0
                val localTools = ca.dutiva.nova.ondevice.LocalTools(
                    onRemember = { fact ->
                        if (memories.none { it.equals(fact, ignoreCase = true) }) {
                            memories.add(fact)
                            repo.saveMemories(memories)
                        }
                    },
                    onForget = { q ->
                        memories.removeAll { it.contains(q, ignoreCase = true) }
                        repo.saveMemories(memories)
                    },
                )
                val provider = kotlinx.coroutines.withContext(kotlinx.coroutines.Dispatchers.Default) {
                    com.google.ai.edge.litertlm.tool(localTools)
                }
                onDeviceEngine.streamChat(modelFile.absolutePath, sysPrompt, histTurns, displayPrompt, provider)
                    .collect { snapshot ->
                        val delta = snapshot.drop(lastLen)
                        lastLen = snapshot.length
                        if (delta.isNotEmpty()) patchShell(delta)
                    }
            } else if (repo.localServerUrl.isNotBlank()) {
                repo.streamLocalServerChat(
                    message = displayPrompt,
                    history = historySnapshot,
                    systemInstruction = repo.buildSystemInstruction(memories),
                    ragContext = ragBlock,
                    onToken = { token -> patchShell(token) },
                )
            } else {
                throw IllegalStateException("No on-device model downloaded and no local Ollama server configured.")
            }
            persistConversations()
            if (speakReplies) {
                val finalText = conversations.firstOrNull { it.id == convId }
                    ?.messages?.firstOrNull { it.id == shellId }?.text ?: ""
                if (finalText.isNotBlank()) speechPlayer.speak(finalText, tts)
            }
            runCatching { ca.dutiva.nova.widget.NovaWidgetProvider.refreshAll(context) }
        }

        sendJob = scope.launch {
            var attemptedLocal = false
            try {
                val hasAnyLocal = onDeviceEngine.downloadedPreset() != null || repo.localServerUrl.isNotBlank()
                val requiresCloudCapability = !imageDataUrl.isNullOrBlank() || repo.webSearch
                if (repo.offlineMode && hasAnyLocal && !requiresCloudCapability) {
                    attemptedLocal = true
                    val localError = runCatching { runLocalInference() }.exceptionOrNull()
                    if (localError == null) return@launch
                    if (localError is CancellationException) throw localError
                    val shellText = conversations.firstOrNull { it.id == convId }
                        ?.messages?.firstOrNull { it.id == shellId }?.text.orEmpty()
                    if (shellText.isNotBlank()) throw localError
                    updateConversation(convId) { conv ->
                        conv.copy(
                            messages = conv.messages.map { msg ->
                                if (msg.id == shellId) msg.copy(text = "", isError = false) else msg
                            }
                        )
                    }
                }
                var automationToolUsed = false
                val res = repo.sendChatStreaming(
                    message = displayPrompt,
                    history = historySnapshot,
                    memories = memories,
                    ragContext = ragBlock,
                    imageDataUrl = imageDataUrl,
                    onTool = { toolName ->
                        activeTool = toolName
                        if (toolName in setOf("set_reminder", "create_routine", "get_morning_briefing")) {
                            automationToolUsed = true
                        }
                    },
                    onToken = { token ->
                        activeTool = null
                        patchShell(token)
                    },
                )
                if (automationToolUsed) {
                    cloudAutomationActivated = true
                    scope.launch { repo.fetchAgentOverview() }
                }
                res.rememberedFacts.forEach { fact ->
                    repo.clearDeletedMemory(fact)
                    if (memories.none { it.equals(fact, ignoreCase = true) }) {
                        memories.add(fact)
                        repo.saveMemories(memories)
                    }
                }
                res.forgottenQueries.forEach { q ->
                    memories.filter { it.contains(q, ignoreCase = true) }.forEach { repo.recordDeletedMemory(it) }
                    memories.removeAll { it.contains(q, ignoreCase = true) }
                    repo.saveMemories(memories)
                }
                res.loggedMoods.forEach { (m, note) ->
                    moods.add(NovaMood(System.currentTimeMillis(), m, note))
                    repo.saveMoods(moods)
                }

                val c = conversations.firstOrNull { it.id == convId }
                val idx = c?.messages?.indexOfFirst { it.id == shellId } ?: -1
                if (c != null && idx >= 0) {
                    val updated = c.messages.toMutableList()
                    val cur = updated[idx]
                    updated[idx] = cur.copy(
                        text = if (cur.text.isBlank()) res.text else cur.text,
                        imageDataUrl = res.generatedImages.firstOrNull() ?: cur.imageDataUrl,
                    )
                    updateConversation(convId) { it.copy(messages = updated) }
                }
                persistConversations()

                // Deep-link actions (draft SMS, dialer)
                res.openUrls.forEach { url ->
                    runCatching {
                        context.startActivity(Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url)))
                    }
                }

                if (speakReplies) {
                    val finalText = conversations.firstOrNull { it.id == convId }
                        ?.messages?.firstOrNull { it.id == shellId }?.text ?: res.text
                    speechPlayer.speak(finalText, tts)
                }
                pushSync()
                runCatching { ca.dutiva.nova.widget.NovaWidgetProvider.refreshAll(context) }
            } catch (_: CancellationException) {
                // User pressed Stop — keep partial streamed text, or drop empty shell
                val c = conversations.firstOrNull { it.id == convId }
                val shell = c?.messages?.firstOrNull { it.id == shellId }
                if (shell != null && shell.text.isBlank()) {
                    updateConversation(convId) { it.copy(messages = it.messages.filterNot { m -> m.id == shellId }) }
                }
                persistConversations()
            } catch (err: Exception) {
                val canFallback = !attemptedLocal &&
                    repo.autoFallbackToLocal &&
                    imageDataUrl.isNullOrBlank() &&
                    (onDeviceEngine.downloadedPreset() != null || repo.localServerUrl.isNotBlank())
                if (canFallback) {
                    val fallbackErr = runCatching {
                        activeTool = null
                        runLocalInference()
                    }.exceptionOrNull()
                    if (fallbackErr == null) return@launch
                }
                val c = conversations.firstOrNull { it.id == convId }
                val idx = c?.messages?.indexOfFirst { it.id == shellId } ?: -1
                if (c != null && idx >= 0) {
                    val updated = c.messages.toMutableList()
                    updated[idx] = updated[idx].copy(
                        text = err.message ?: "Unable to reach Nova server.",
                        isError = true,
                    )
                    updateConversation(convId) { it.copy(messages = updated) }
                }
                persistConversations()
            } finally {
                activeTool = null
                isSending = false
                sendJob = null
            }
        }
    }

    fun editMessageAndResend(messageId: String, newText: String) {
        val conv = activeConv ?: return
        if (isSending) return
        val idx = conv.messages.indexOfFirst { it.id == messageId }
        if (idx < 0) return
        val original = conv.messages[idx]
        updateConversation(conv.id) { c ->
            c.copy(updatedAt = System.currentTimeMillis(), messages = c.messages.take(idx))
        }
        sendPrompt(newText, original.imageDataUrl)
    }

    fun logLiveTurn(userText: String, assistantText: String) {
        val conv = activeConv ?: return
        val now = System.currentTimeMillis()
        val uMsg = NovaMessage(id = "u_${now}", role = "user", text = userText, createdAt = now)
        val aMsg = NovaMessage(id = "a_${now + 1}", role = "assistant", text = assistantText, createdAt = now + 1)
        updateConversation(conv.id) { c ->
            val isFirst = c.messages.isEmpty()
            c.copy(
                title = if (isFirst && c.title == "New chat") smartTitle(userText) else c.title,
                updatedAt = now + 1,
                messages = c.messages + uMsg + aMsg,
            )
        }
        pushSync()
    }

    MaterialTheme(
        colorScheme = MaterialTheme.colorScheme,
        typography = ca.dutiva.nova.ui.theme.buildNovaTypography(fontFamily),
    ) {
    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(assistantName, style = MaterialTheme.typography.titleMedium)
                    IconButton(onClick = {
                        newConversation()
                        scope.launch { drawerState.close() }
                    }) {
                        Icon(Icons.Default.Add, contentDescription = "New chat")
                    }
                }
                HorizontalDivider()
                LazyColumn(
                    modifier = Modifier.weight(1f),
                    contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    verticalArrangement = Arrangement.spacedBy(2.dp),
                ) {
                    item {
                        Text(
                            "CONVERSATIONS",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                    items(
                        conversations.sortedWith(compareByDescending<NovaConversation> { it.pinned }.thenByDescending { it.updatedAt }),
                        key = { it.id },
                    ) { conv ->
                        NavigationDrawerItem(
                            label = { Text(conv.title, maxLines = 1) },
                            selected = currentTab == NovaTab.Chat && conv.id == activeConvId,
                            onClick = {
                                activeConvId = conv.id
                                currentTab = NovaTab.Chat
                                scope.launch { drawerState.close() }
                            },
                            icon = {
                                Icon(
                                    Icons.Default.ChatBubbleOutline,
                                    contentDescription = null,
                                )
                            },
                            badge = {
                                Row {
                                    IconButton(onClick = {
                                        updateConversation(conv.id) { it.copy(pinned = !it.pinned) }
                                    }) {
                                        Icon(
                                            Icons.Default.PushPin,
                                            contentDescription = "Pin",
                                            tint = if (conv.pinned) MaterialTheme.colorScheme.primary
                                            else MaterialTheme.colorScheme.onSurfaceVariant.copy(alpha = 0.4f),
                                        )
                                    }
                                    if (conversations.size > 1) {
                                        IconButton(onClick = {
                                            repo.recordDeletedConversation(conv.id)
                                            conversations.removeAll { it.id == conv.id }
                                            if (conversations.isEmpty()) newConversation()
                                            if (activeConvId == conv.id) {
                                                activeConvId = conversations.firstOrNull()?.id ?: ""
                                            }
                                            persistConversations()
                                            pushSync()
                                        }) {
                                            Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                                        }
                                    }
                                }
                            },
                        )
                    }
                    item {
                        HorizontalDivider(modifier = Modifier.padding(vertical = 8.dp))
                        Text(
                            "WORKSPACE",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                        )
                    }
                    val workspaceTabs = listOf(
                        Triple(NovaTab.Automation, "Reminders & Inbox", Icons.Default.Notifications),
                        Triple(NovaTab.Docs, "Documents", Icons.Default.Description),
                        Triple(NovaTab.Media, "Media Gallery", Icons.Default.PhotoLibrary),
                        Triple(NovaTab.Memory, "$assistantName's memory", Icons.Default.Psychology),
                        Triple(NovaTab.Mood, "Wellbeing", Icons.Default.FavoriteBorder),
                    )
                    items(workspaceTabs, key = { it.first.name }) { (tab, label, icon) ->
                        NavigationDrawerItem(
                            label = { Text(label) },
                            selected = currentTab == tab,
                            onClick = {
                                currentTab = tab
                                scope.launch { drawerState.close() }
                            },
                            icon = { Icon(icon, contentDescription = null) },
                        )
                    }
                }
                HorizontalDivider()
                NavigationDrawerItem(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 8.dp),
                    label = { Text("Settings") },
                    selected = currentTab == NovaTab.Settings,
                    onClick = {
                        currentTab = NovaTab.Settings
                        scope.launch { drawerState.close() }
                    },
                    icon = { Icon(Icons.Default.Settings, contentDescription = null) },
                )
            }
        },
    ) {
        Scaffold(
            modifier = Modifier.fillMaxSize().imePadding(),
            topBar = {
                TopAppBar(
                    title = {
                        Text(
                            when (currentTab) {
                                NovaTab.Chat -> activeConv?.title ?: assistantName
                                NovaTab.Automation -> "Reminders & Routines"
                                NovaTab.Docs -> "Documents"
                                NovaTab.Memory -> "$assistantName's memory"
                                NovaTab.Media -> "Media Gallery"
                                NovaTab.Mood -> "Wellbeing"
                                NovaTab.Settings -> "Settings"
                            }
                        )
                    },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Default.Menu, contentDescription = "Open menu")
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.surfaceVariant,
                    ),
                    actions = {
                        IconButton(onClick = { globalSearchOpen = true }) {
                            Icon(
                                imageVector = Icons.Default.Search,
                                contentDescription = "Global search",
                            )
                        }
                        if (currentTab == NovaTab.Chat) {
                            IconButton(onClick = {
                                val conv = activeConv ?: return@IconButton
                                scope.launch {
                                    val res = exportConversationToPdf(context, conv, assistantName)
                                    val msg = res.fold(
                                        onSuccess = { "Saved PDF: $it" },
                                        onFailure = { "PDF export failed: ${it.message}" },
                                    )
                                    Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                                }
                            }) {
                                Icon(
                                    imageVector = Icons.Default.PictureAsPdf,
                                    contentDescription = "Export chat as PDF",
                                )
                            }
                            IconButton(onClick = { voiceModeOpen = true }) {
                                Icon(
                                    imageVector = Icons.Default.Headphones,
                                    contentDescription = "Hands-free voice mode",
                                    tint = MaterialTheme.colorScheme.primary,
                                )
                            }
                            IconButton(onClick = {
                                speakReplies = !speakReplies
                                repo.speakReplies = speakReplies
                                if (!speakReplies) speechPlayer.stop(tts)
                            }) {
                                Icon(
                                    imageVector = if (speakReplies) Icons.Default.VolumeUp else Icons.Default.VolumeOff,
                                    contentDescription = "Toggle speech",
                                )
                            }
                        }
                    },
                )
            },
        ) { innerPadding ->
            Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
                when (currentTab) {
                    NovaTab.Chat -> ChatTab(
                        repo = repo,
                        messages = activeConv?.messages ?: emptyList(),
                        isSending = isSending,
                        activeTool = activeTool,
                        thinkingMode = thinkingMode,
                        offlineMode = offlineMode,
                        hasLocalModel = onDeviceEngine.downloadedPreset() != null || localServerUrl.isNotBlank(),
                        onSelectModelMode = { mode ->
                            when (mode) {
                                "local" -> {
                                    offlineMode = true
                                    repo.offlineMode = true
                                    thinkingMode = "fast"
                                    repo.thinkingMode = "fast"
                                }
                                "deep" -> {
                                    offlineMode = false
                                    repo.offlineMode = false
                                    thinkingMode = "deep"
                                    repo.thinkingMode = "deep"
                                }
                                else -> {
                                    offlineMode = false
                                    repo.offlineMode = false
                                    thinkingMode = "fast"
                                    repo.thinkingMode = "fast"
                                }
                            }
                        },
                        onSend = { text, img -> sendPrompt(text, img) },
                        onEditMessage = { id, newText -> editMessageAndResend(id, newText) },
                        onSpeakMessage = { text -> speechPlayer.speak(text, tts) },
                        onStop = ::stopSending,
                        voiceTrigger = voiceTrigger,
                        chatBubbleRadius = chatBubbleRadius,
                        accentTint = accentTint,
                        bubbleTintStyle = bubbleTintStyle,
                    )
                    NovaTab.Automation -> AutomationTab(
                        repo = repo,
                        onOpenInChat = { prompt ->
                            currentTab = NovaTab.Chat
                            sendPrompt(prompt)
                        },
                    )
                    NovaTab.Media -> MediaGalleryTab(
                        conversations = conversations.toList(),
                        onOpenConversation = { id ->
                            activeConvId = id
                            currentTab = NovaTab.Chat
                        },
                    )
                    NovaTab.Docs -> DocsTab(
                        repo = repo,
                        documents = documents,
                        onOpenDocument = { doc -> readerDoc = doc },
                        onAdd = { name, content ->
                            repo.clearDeletedDocument(name)
                            val existingAnns = documents.firstOrNull { it.name == name }?.annotations ?: emptyList()
                            documents.removeAll { it.name == name }
                            documents.add(0, NovaDocument(name, content, existingAnns))
                            repo.saveDocuments(documents)
                            pushSync()
                        },
                        onDelete = { name ->
                            repo.recordDeletedDocument(name)
                            repo.deletePdfFile(name)
                            documents.removeAll { it.name == name }
                            repo.saveDocuments(documents)
                            pushSync()
                        },
                    )
                    NovaTab.Memory -> MemoryTab(
                        memories = memories,
                        onAdd = { fact ->
                            repo.clearDeletedMemory(fact)
                            memories.add(fact)
                            repo.saveMemories(memories)
                            pushSync()
                        },
                        onDelete = { idx ->
                            if (idx in memories.indices) {
                                repo.recordDeletedMemory(memories[idx])
                                memories.removeAt(idx)
                                repo.saveMemories(memories)
                                pushSync()
                            }
                        },
                    )
                    NovaTab.Mood -> MoodTab(
                        moods = moods,
                        onLog = { level, note ->
                            moods.add(NovaMood(System.currentTimeMillis(), level, note))
                            repo.saveMoods(moods)
                            pushSync()
                        },
                    )
                    NovaTab.Settings -> SettingsTab(
                        conversations = conversations.toList(),
                        assistantName = assistantName,
                        serverUrl = serverUrl,
                        webSearch = webSearch,
                        speakReplies = speakReplies,
                        voiceEngine = voiceEngine,
                        voiceName = voiceName,
                        cloudSyncEnabled = cloudSyncEnabled,
                        syncCode = syncCode,
                        chatBubbleRadius = chatBubbleRadius,
                        accentTint = accentTint,
                        bubbleTintStyle = bubbleTintStyle,
                        fontFamily = fontFamily,
                        onChatBubbleRadiusChange = {
                            chatBubbleRadius = it
                            repo.chatBubbleRadius = it
                        },
                        onAccentTintChange = {
                            accentTint = it
                            repo.accentTint = it
                        },
                        onBubbleTintStyleChange = {
                            bubbleTintStyle = it
                            repo.bubbleTintStyle = it
                        },
                        onFontFamilyChange = {
                            fontFamily = it
                            repo.fontFamily = it
                        },
                        onAssistantNameChange = {
                            assistantName = it
                            repo.assistantName = it
                        },
                        onServerUrlChange = {
                            serverUrl = it
                            repo.serverUrl = it
                        },
                        onWebSearchChange = {
                            webSearch = it
                            repo.webSearch = it
                        },
                        onSpeakRepliesChange = {
                            speakReplies = it
                            repo.speakReplies = it
                            if (!it) speechPlayer.stop(tts)
                        },
                        onVoiceEngineChange = {
                            voiceEngine = it
                            repo.voiceEngine = it
                        },
                        onVoiceNameChange = {
                            voiceName = it
                            repo.voiceName = it
                        },
                        onCloudSyncEnabledChange = {
                            cloudSyncEnabled = it
                            repo.cloudSyncEnabled = it
                            if (it) pushSync()
                        },
                        onPreviewVoice = {
                            speechPlayer.speak(
                                "Hi! I'm $assistantName, speaking with the $voiceName voice.",
                                tts,
                            )
                        },
                        onSyncCodeChange = {
                            syncCode = it
                            if (it.isNotBlank()) repo.userId = it
                        },
                        pinSet = repo.pinHash != null,
                        onSetPin = { pin ->
                            repo.pinHash = hashPin(pin)
                            unlocked = false
                        },
                        onRemovePin = {
                            repo.pinHash = null
                        },
                        offlineContent = {
                            var downloading by remember { mutableStateOf<String?>(null) }
                            var downloadJob by remember { mutableStateOf<Job?>(null) }
                            var progress by remember { mutableStateOf(0f) }
                            var downloadError by remember { mutableStateOf<String?>(null) }
                            var modelVersion by remember { mutableStateOf(0) }
                            Text("On-device inference", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "Prefer on-device replies — free and private. Cloud is used only as a fallback or for cloud-only capabilities such as web search, images, reminders and deep thinking.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            val downloaded = onDeviceEngine.downloadedPreset()
                            @Suppress("UNUSED_EXPRESSION") modelVersion
                            ca.dutiva.nova.ondevice.MODEL_PRESETS.forEach { preset ->
                                val isHere = onDeviceEngine.isDownloaded(preset) && modelVersion >= 0
                                val partialFile = java.io.File(onDeviceEngine.modelsDir(), preset.fileName + ".part")
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Column(Modifier.weight(1f)) {
                                        Text(preset.label, style = MaterialTheme.typography.bodyMedium)
                                        if (downloading == preset.id) {
                                            LinearProgressIndicator(
                                                progress = { progress },
                                                modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
                                            )
                                            Text(
                                                "Downloading — ${(progress * 100).toInt()}%",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        } else if (!isHere && partialFile.exists()) {
                                            Text(
                                                "Partial download saved at ${((partialFile.length().toFloat() / preset.expectedBytes) * 100).toInt()}% — Resume continues instead of starting over.",
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            )
                                        }
                                    }
                                    if (isHere) {
                                        TextButton(onClick = {
                                            onDeviceEngine.deleteModel(preset)
                                            modelVersion++
                                        }) { Text("Delete") }
                                    } else if (downloading == preset.id) {
                                        TextButton(onClick = {
                                            downloadJob?.cancel()
                                            onDeviceEngine.cancelDownload()
                                            downloading = null
                                            downloadJob = null
                                            downloadError = if (partialFile.exists() && partialFile.length() > 0) {
                                                "Download cancelled — the partial file is kept so it can resume."
                                            } else {
                                                "Download cancelled."
                                            }
                                        }) { Text("Cancel") }
                                    } else if (downloading == null) {
                                        TextButton(onClick = {
                                            downloading = preset.id
                                            downloadError = null
                                            progress = if (partialFile.exists()) {
                                                (partialFile.length().toFloat() / preset.expectedBytes).coerceIn(0f, 1f)
                                            } else {
                                                0f
                                            }
                                            var job: Job? = null
                                            job = scope.launch {
                                                try {
                                                    val r = onDeviceEngine.download(preset) { progress = it }
                                                    if (!isActive) return@launch
                                                    if (r.isSuccess) modelVersion++ else downloadError = r.exceptionOrNull()?.message
                                                } finally {
                                                    if (downloadJob === job) {
                                                        downloading = null
                                                        downloadJob = null
                                                    }
                                                }
                                            }
                                            downloadJob = job
                                        }) { Text(if (partialFile.exists()) "Resume" else "Download") }
                                        if (partialFile.exists()) {
                                            TextButton(onClick = {
                                                onDeviceEngine.deletePartialDownload(preset)
                                                progress = 0f
                                                downloadError = null
                                                modelVersion++
                                            }) { Text("Discard") }
                                        }
                                    }
                                }
                            }
                            downloadError?.let {
                                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall)
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("Prefer on-device / local AI", modifier = Modifier.weight(1f))
                                Switch(
                                    checked = offlineMode,
                                    onCheckedChange = {
                                        offlineMode = it
                                        repo.offlineMode = it
                                    },
                                )
                            }
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text("Use local AI when cloud is unavailable", modifier = Modifier.weight(1f))
                                Switch(
                                    checked = autoFallbackToLocal,
                                    onCheckedChange = {
                                        autoFallbackToLocal = it
                                        repo.autoFallbackToLocal = it
                                    },
                                )
                            }
                            OutlinedTextField(
                                value = localServerUrl,
                                onValueChange = {
                                    localServerUrl = it
                                    repo.localServerUrl = it
                                },
                                label = { Text("Local Ollama / LM Studio URL (optional)") },
                                placeholder = { Text("http://192.168.1.10:11434") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                            )
                            if (localServerUrl.isNotBlank()) {
                                OutlinedTextField(
                                    value = localServerModel,
                                    onValueChange = {
                                        localServerModel = it
                                        repo.localServerModel = it
                                    },
                                    label = { Text("Local server model") },
                                    modifier = Modifier.fillMaxWidth(),
                                    singleLine = true,
                                )
                            }
                        },
                        backupContent = {
                            NovaBackupSection(
                                repository = repo,
                                onRestored = { reloadAfterBackupRestore() },
                            )
                        },
                    )
                }

                if (voiceModeOpen) {
                    val lastAssistant = activeConv?.messages?.lastOrNull { it.role == "assistant" && !it.isError }
                    VoiceModeDialog(
                        assistantName = assistantName,
                        repo = repo,
                        speechPlayer = speechPlayer,
                        systemInstruction = repo.buildSystemInstruction(memories),
                        voiceName = voiceName,
                        onVoiceNameChange = {
                            voiceName = it
                            repo.voiceName = it
                        },
                        isSending = isSending,
                        latestAssistantId = lastAssistant?.id ?: "",
                        latestAssistantText = lastAssistant?.text ?: "",
                        tts = tts,
                        onSendVoicePrompt = { spoken -> sendPrompt(spoken) },
                        onLogLiveTurn = { u, a -> logLiveTurn(u, a) },
                        onDismiss = { voiceModeOpen = false },
                    )
                }

                if (globalSearchOpen) {
                    NovaGlobalSearchDialog(
                        assistantName = assistantName,
                        conversations = conversations.toList(),
                        documents = documents.toList(),
                        memories = memories.toList(),
                        onDismiss = { globalSearchOpen = false },
                        onNewChat = { newConversation() },
                        onOpenVoice = { voiceModeOpen = true },
                        onSelectConversation = { id ->
                            activeConvId = id
                            currentTab = NovaTab.Chat
                        },
                        onOpenDocument = { doc ->
                            readerDoc = doc
                        },
                        onOpenMemories = {
                            currentTab = NovaTab.Memory
                        },
                    )
                }

                readerDoc?.let { doc ->
                    val liveDoc = documents.firstOrNull { it.name == doc.name } ?: doc
                    val pdfFile = remember(liveDoc.name) { repo.getPdfFile(liveDoc.name) }
                    NovaDocumentReaderDialog(
                        document = liveDoc,
                        pdfFile = pdfFile,
                        onDismiss = { readerDoc = null },
                        onUpdateAnnotations = { updatedAnns ->
                            val idx = documents.indexOfFirst { it.name == liveDoc.name }
                            if (idx >= 0) {
                                val updatedDoc = documents[idx].copy(annotations = updatedAnns)
                                documents[idx] = updatedDoc
                                readerDoc = updatedDoc
                                repo.saveDocuments(documents)
                                pushSync()
                            }
                        },
                        onExportPdf = {
                            scope.launch {
                                val res = exportAnnotatedDocumentToPdf(context, liveDoc, pdfFile)
                                val msg = res.fold(
                                    onSuccess = { "Saved annotated PDF: $it" },
                                    onFailure = { "Export failed: ${it.message}" },
                                )
                                Toast.makeText(context, msg, Toast.LENGTH_LONG).show()
                            }
                        },
                        onAskNova = { prompt ->
                            currentTab = NovaTab.Chat
                            sendPrompt(prompt)
                        },
                    )
                }
            }
        }
    }
    }
}

private fun formatNativeToolLabel(toolName: String): String = when (toolName) {
    "get_weather" -> "Checking weather…"
    "generate_image" -> "Generating image…"
    "read_webpage" -> "Reading webpage…"
    "set_reminder" -> "Setting reminder…"
    "list_reminders" -> "Checking reminders…"
    "create_routine" -> "Scheduling routine…"
    "get_morning_briefing" -> "Preparing morning briefing…"
    "remember" -> "Saving to memory…"
    "forget" -> "Updating memories…"
    "log_mood" -> "Logging mood…"
    "get_current_time" -> "Checking time…"
    "calculate" -> "Calculating…"
    else -> "Running ${toolName.replace('_', ' ')}…"
}

private fun encodeUriToCompressedDataUrl(context: android.content.Context, uri: Uri): String? {
    return runCatching {
        val raw = context.contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return null
        val src = BitmapFactory.decodeByteArray(raw, 0, raw.size) ?: return null
        val maxDim = 1280
        val scale = minOf(1f, maxDim.toFloat() / maxOf(src.width, src.height))
        val scaled = if (scale < 1f) {
            Bitmap.createScaledBitmap(
                src,
                (src.width * scale).toInt().coerceAtLeast(1),
                (src.height * scale).toInt().coerceAtLeast(1),
                true,
            )
        } else src
        val out = ByteArrayOutputStream()
        scaled.compress(Bitmap.CompressFormat.JPEG, 82, out)
        if (scaled !== src) scaled.recycle()
        src.recycle()
        "data:image/jpeg;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
    }.getOrNull()
}

@Composable
private fun ChatTab(
    repo: NovaRepository,
    messages: List<NovaMessage>,
    isSending: Boolean,
    activeTool: String? = null,
    thinkingMode: String = "fast",
    offlineMode: Boolean = false,
    hasLocalModel: Boolean = false,
    onSelectModelMode: (String) -> Unit = {},
    onSend: (String, String?) -> Unit,
    onEditMessage: (String, String) -> Unit = { _, _ -> },
    onSpeakMessage: (String) -> Unit = {},
    onStop: () -> Unit = {},
    voiceTrigger: Int = 0,
    chatBubbleRadius: Int = 18,
    accentTint: String = "teal",
    bubbleTintStyle: String = "soft",
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var input by remember { mutableStateOf("") }
    var pendingImageDataUrl by remember { mutableStateOf<String?>(null) }
    var editingMsgId by remember { mutableStateOf<String?>(null) }
    var editDraft by remember { mutableStateOf("") }
    var isRecordingNote by remember { mutableStateOf(false) }
    var isTranscribing by remember { mutableStateOf(false) }
    var voiceStatus by remember { mutableStateOf<String?>(null) }
    val voiceRecorder = remember { NovaVoiceNoteRecorder(context) }
    val listState = rememberLazyListState()

    DisposableEffect(Unit) {
        onDispose { voiceRecorder.stopAndDiscard() }
    }

    val photoPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        if (uri != null) {
            pendingImageDataUrl = encodeUriToCompressedDataUrl(context, uri)
        }
    }

    val speechLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
            if (!spoken.isNullOrBlank()) {
                input = if (input.isBlank()) spoken else "${input.trim()} $spoken"
            }
        }
    }

    val micPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            if (voiceRecorder.start()) {
                isRecordingNote = true
                voiceStatus = null
            }
        } else {
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nova")
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            runCatching { speechLauncher.launch(intent) }
        }
    }

    LaunchedEffect(voiceTrigger) {
        if (voiceTrigger > 0) {
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(
                    RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                    RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                )
                putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nova")
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            runCatching { speechLauncher.launch(intent) }
        }
    }

    LaunchedEffect(messages.size, activeTool) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.lastIndex)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        // Local-First Model Selector Bar: On-Device Local | Fast | Deep Thinking
        val localModelActive = offlineMode && hasLocalModel
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (hasLocalModel) {
                FilterChip(
                    selected = offlineMode,
                    onClick = { onSelectModelMode("local") },
                    label = { Text("On-device") },
                )
            }
            FilterChip(
                selected = !localModelActive && thinkingMode != "deep",
                onClick = { onSelectModelMode("fast") },
                label = { Text("Fast") },
            )
            FilterChip(
                selected = !localModelActive && thinkingMode == "deep",
                onClick = { onSelectModelMode("deep") },
                label = { Text("Deep Thinking") },
            )
        }
        HorizontalDivider()

        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(messages, key = { it.id }) { msg ->
                val isUser = msg.role == "user"
                val (accentSolid, accentSoft, accentOnSoft) = resolveAndroidAccentColors(accentTint)
                val bubbleShape = RoundedCornerShape(chatBubbleRadius.dp)
                val bubbleBg = when {
                    isUser && bubbleTintStyle == "solid" -> accentSolid
                    isUser && bubbleTintStyle == "outlined" -> MaterialTheme.colorScheme.surface
                    isUser -> accentSoft
                    bubbleTintStyle == "outlined" -> Color.Transparent
                    bubbleTintStyle == "solid" -> MaterialTheme.colorScheme.surface
                    else -> MaterialTheme.colorScheme.surfaceVariant
                }
                val bubbleBorder = when {
                    isUser && bubbleTintStyle == "outlined" -> accentSolid
                    !isUser && bubbleTintStyle != "soft" -> MaterialTheme.colorScheme.outlineVariant
                    else -> Color.Transparent
                }
                val userTextColor = when (bubbleTintStyle) {
                    "solid" -> Color.White
                    "outlined" -> MaterialTheme.colorScheme.onSurface
                    else -> accentOnSoft
                }
                Column(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalAlignment = if (isUser) Alignment.End else Alignment.Start,
                ) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 320.dp)
                            .clip(bubbleShape)
                            .background(bubbleBg)
                            .border(1.dp, bubbleBorder, bubbleShape)
                            .padding(horizontal = 14.dp, vertical = 10.dp)
                    ) {
                        msg.imageDataUrl?.let { imgUrl ->
                            val bmp = remember(imgUrl) { decodeDataUrlBitmap(imgUrl) }
                            if (bmp != null) {
                                Image(
                                    bitmap = bmp,
                                    contentDescription = "Image",
                                    contentScale = ContentScale.Fit,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .height(190.dp)
                                        .clip(RoundedCornerShape(12.dp)),
                                )
                                Spacer(Modifier.height(6.dp))
                            }
                        }
                        if (isUser && editingMsgId == msg.id) {
                            OutlinedTextField(
                                value = editDraft,
                                onValueChange = { editDraft = it },
                                modifier = Modifier.fillMaxWidth(),
                                minLines = 2,
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(top = 6.dp),
                                horizontalArrangement = Arrangement.End,
                            ) {
                                TextButton(onClick = { editingMsgId = null }) { Text("Cancel") }
                                Button(
                                    enabled = editDraft.isNotBlank() && !isSending,
                                    onClick = {
                                        val updatedText = editDraft.trim()
                                        editingMsgId = null
                                        onEditMessage(msg.id, updatedText)
                                    },
                                ) { Text("Save & send") }
                            }
                        } else if (isUser) {
                            Text(
                                text = msg.text,
                                color = userTextColor,
                                style = MaterialTheme.typography.bodyLarge,
                            )
                        } else {
                            NovaRichMessageText(
                                text = msg.text,
                                textColor = MaterialTheme.colorScheme.onSurface,
                            )
                        }
                        if (msg.sources.isNotEmpty()) {
                            Spacer(Modifier.height(6.dp))
                            Text(
                                text = "Sources: ${msg.sources.joinToString(", ")}",
                                style = MaterialTheme.typography.bodySmall,
                                fontStyle = FontStyle.Italic,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }

                    // Subtle per-message actions
                    Row(
                        modifier = Modifier.padding(top = 2.dp),
                        horizontalArrangement = Arrangement.spacedBy(2.dp),
                    ) {
                        if (isUser && !isSending && editingMsgId != msg.id) {
                            IconButton(
                                onClick = {
                                    editingMsgId = msg.id
                                    editDraft = msg.text
                                },
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    Icons.Default.Edit,
                                    contentDescription = "Edit and resend",
                                    modifier = Modifier.size(16.dp),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                        if (!isUser && !msg.isError && msg.text.isNotBlank()) {
                            IconButton(
                                onClick = { onSpeakMessage(msg.text) },
                                modifier = Modifier.size(30.dp),
                            ) {
                                Icon(
                                    Icons.Default.VolumeUp,
                                    contentDescription = "Read aloud",
                                    modifier = Modifier.size(16.dp),
                                    tint = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }
            }
            if (isSending) {
                item {
                    Column(
                        modifier = Modifier.padding(vertical = 4.dp),
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (!activeTool.isNullOrBlank()) {
                            Surface(
                                shape = RoundedCornerShape(999.dp),
                                color = MaterialTheme.colorScheme.primaryContainer,
                            ) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                                ) {
                                    Icon(
                                        Icons.Default.Build,
                                        contentDescription = null,
                                        modifier = Modifier.size(14.dp),
                                        tint = MaterialTheme.colorScheme.onPrimaryContainer,
                                    )
                                    Text(
                                        text = formatNativeToolLabel(activeTool),
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                                    )
                                }
                            }
                        }
                        CircularProgressIndicator(modifier = Modifier.size(24.dp), strokeWidth = 2.5.dp)
                    }
                }
            }
        }

        HorizontalDivider()
        if (isRecordingNote) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .background(MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.45f))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Recording voice note…", style = MaterialTheme.typography.labelLarge)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    TextButton(onClick = {
                        voiceRecorder.stopAndDiscard()
                        isRecordingNote = false
                    }) { Text("Cancel") }
                    OutlinedButton(onClick = {
                        isRecordingNote = false
                        val bytes = voiceRecorder.stopAndReadBytes()
                        if (bytes != null) {
                            scope.launch {
                                isTranscribing = true
                                val text = repo.transcribeAudio(bytes, "audio/mp4")
                                isTranscribing = false
                                if (!text.isNullOrBlank()) {
                                    input = if (input.isBlank()) text else "${input.trim()} $text"
                                } else {
                                    voiceStatus = "Could not transcribe voice note"
                                }
                            }
                        }
                    }) { Text("Transcribe") }
                    Button(onClick = {
                        isRecordingNote = false
                        val bytes = voiceRecorder.stopAndReadBytes()
                        if (bytes != null) {
                            scope.launch {
                                isTranscribing = true
                                val text = repo.transcribeAudio(bytes, "audio/mp4")
                                isTranscribing = false
                                if (!text.isNullOrBlank()) {
                                    val img = pendingImageDataUrl
                                    pendingImageDataUrl = null
                                    onSend(text, img)
                                } else {
                                    voiceStatus = "Could not transcribe voice note"
                                }
                            }
                        }
                    }) { Text("Send") }
                }
            }
        }
        if (isTranscribing) {
            Text(
                "Transcribing voice note…",
                style = MaterialTheme.typography.labelMedium,
                color = MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 4.dp),
            )
        }
        voiceStatus?.let {
            Text(
                it,
                style = MaterialTheme.typography.labelSmall,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 14.dp, vertical = 2.dp),
            )
        }
        pendingImageDataUrl?.let { imgUrl ->
            val previewBmp = remember(imgUrl) { decodeDataUrlBitmap(imgUrl) }
            if (previewBmp != null) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Image(
                        bitmap = previewBmp,
                        contentDescription = "Selected photo",
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.size(56.dp).clip(RoundedCornerShape(10.dp)),
                    )
                    Text(
                        "Photo attached",
                        style = MaterialTheme.typography.labelMedium,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = { pendingImageDataUrl = null }) {
                        Icon(Icons.Default.Close, contentDescription = "Remove photo")
                    }
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 8.dp),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            IconButton(
                enabled = !isSending,
                onClick = {
                    photoPicker.launch(
                        PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                    )
                },
            ) {
                Icon(Icons.Default.Image, contentDescription = "Attach photo")
            }
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text(if (isTranscribing) "Transcribing…" else "Message") },
                modifier = Modifier.weight(1f),
                maxLines = 4,
            )
            IconButton(
                enabled = !isSending && !isTranscribing,
                onClick = {
                    voiceStatus = null
                    if (isRecordingNote) {
                        isRecordingNote = false
                        val bytes = voiceRecorder.stopAndReadBytes()
                        if (bytes != null) {
                            scope.launch {
                                isTranscribing = true
                                val text = repo.transcribeAudio(bytes, "audio/mp4")
                                isTranscribing = false
                                if (!text.isNullOrBlank()) {
                                    input = if (input.isBlank()) text else "${input.trim()} $text"
                                }
                            }
                        }
                    } else if (offlineMode) {
                        // Local-first offline STT via Android RecognizerIntent
                        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                            putExtra(
                                RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                                RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                            )
                            putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nova")
                            putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                        }
                        runCatching { speechLauncher.launch(intent) }
                    } else {
                        val hasPerm = androidx.core.content.ContextCompat.checkSelfPermission(
                            context,
                            android.Manifest.permission.RECORD_AUDIO,
                        ) == android.content.pm.PackageManager.PERMISSION_GRANTED
                        if (hasPerm) {
                            if (voiceRecorder.start()) {
                                isRecordingNote = true
                            } else {
                                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                                    putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                                    putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nova")
                                    putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
                                }
                                runCatching { speechLauncher.launch(intent) }
                            }
                        } else {
                            micPermLauncher.launch(android.Manifest.permission.RECORD_AUDIO)
                        }
                    }
                },
            ) {
                Icon(
                    imageVector = if (isRecordingNote) Icons.Default.MicOff else Icons.Default.Mic,
                    contentDescription = if (isRecordingNote) "Stop recording" else "Record voice note",
                    tint = if (isRecordingNote) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                )
            }
            if (isSending) {
                FilledIconButton(
                    onClick = onStop,
                    shape = CircleShape,
                    colors = IconButtonDefaults.filledIconButtonColors(
                        containerColor = MaterialTheme.colorScheme.error,
                        contentColor = MaterialTheme.colorScheme.onError,
                    ),
                ) {
                    Icon(Icons.Default.Stop, contentDescription = "Stop generating")
                }
            } else {
                FilledIconButton(
                    onClick = {
                        val toSend = input
                        val img = pendingImageDataUrl
                        input = ""
                        pendingImageDataUrl = null
                        onSend(toSend, img)
                    },
                    enabled = input.isNotBlank() || pendingImageDataUrl != null,
                    shape = CircleShape,
                ) {
                    Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send")
                }
            }
        }
    }
}

@Composable
private fun DocsTab(
    repo: NovaRepository,
    documents: List<NovaDocument>,
    onOpenDocument: (NovaDocument) -> Unit,
    onAdd: (String, String) -> Unit,
    onDelete: (String) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }
    var importStatus by remember { mutableStateOf<String?>(null) }
    var importing by remember { mutableStateOf(false) }

    val filePicker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri ->
        if (uri == null) return@rememberLauncherForActivityResult
        scope.launch {
            importing = true
            importStatus = "Reading document…"
            runCatching {
                var filename = "document.txt"
                context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    if (nameIdx >= 0 && cursor.moveToFirst()) {
                        filename = cursor.getString(nameIdx) ?: filename
                    }
                }
                val bytes = context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: throw IllegalStateException("Could not open file")
                val ext = filename.lowercase().substringAfterLast('.', "")
                if (ext == "pdf") {
                    repo.savePdfFile(filename, bytes)
                }
                val text = run {
                    importStatus = "Extracting text locally from $filename…"
                    val local = repo.extractDocumentLocally(filename, bytes)
                    if (!local.isNullOrBlank()) {
                        local
                    } else if (ext in listOf("pdf", "docx", "epub")) {
                        importStatus = "Extracting text from $filename…"
                        repo.extractDocument(filename, bytes)
                            ?: if (ext == "pdf") "[PDF saved locally for viewing & annotations]" else null
                            ?: throw IllegalStateException("Could not extract $filename (check server connection)")
                    } else {
                        bytes.toString(Charsets.UTF_8)
                    }
                }
                if (text.isBlank()) throw IllegalStateException("File appears empty")
                onAdd(filename, text.trim())
                importStatus = "Indexed $filename"
            }.onFailure { err ->
                importStatus = err.message ?: "Import failed"
            }
            importing = false
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Button(
                enabled = !importing,
                onClick = {
                    filePicker.launch(
                        arrayOf(
                            "application/pdf",
                            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                            "application/epub+zip",
                            "text/*",
                        )
                    )
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Default.UploadFile, contentDescription = null)
                Text(if (importing) "  Extracting…" else "  Import PDF, DOCX, EPUB, or text")
            }
            importStatus?.let {
                Spacer(Modifier.height(6.dp))
                Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.primary)
            }
            Spacer(Modifier.height(10.dp))
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Or paste a note (e.g. notes.txt)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = body,
                onValueChange = { body = it },
                label = { Text("Document content") },
                modifier = Modifier.fillMaxWidth(),
                minLines = 3,
            )
            Spacer(Modifier.height(8.dp))
            OutlinedButton(
                onClick = {
                    if (title.isNotBlank() && body.isNotBlank()) {
                        onAdd(title.trim(), body.trim())
                        title = ""
                        body = ""
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Icon(Icons.Default.Add, contentDescription = null)
                Text("  Index pasted note")
            }
        }
        items(documents, key = { it.name }) { doc ->
            Card(
                modifier = Modifier.fillMaxWidth().clickable { onOpenDocument(doc) },
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(doc.name, style = MaterialTheme.typography.titleSmall)
                        val annLabel = if (doc.annotations.isNotEmpty()) " · ${doc.annotations.size} notes" else ""
                        Text(
                            "${doc.content.take(70)}$annLabel",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    IconButton(onClick = { onDelete(doc.name) }) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                    }
                }
            }
        }
    }
}

@Composable
private fun MemoryTab(
    memories: List<String>,
    onAdd: (String) -> Unit,
    onDelete: (Int) -> Unit,
) {
    var draft by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                OutlinedTextField(
                    value = draft,
                    onValueChange = { draft = it },
                    label = { Text("Add a fact Nova remembers") },
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                )
                Button(onClick = {
                    if (draft.isNotBlank()) {
                        onAdd(draft.trim())
                        draft = ""
                    }
                }) {
                    Text("Save")
                }
            }
        }
        items(memories.size) { index ->
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(memories[index], modifier = Modifier.weight(1f))
                    IconButton(onClick = { onDelete(index) }) {
                        Icon(Icons.Default.DeleteOutline, contentDescription = "Forget")
                    }
                }
            }
        }
    }
}

@Composable
private fun MoodTab(
    moods: List<NovaMood>,
    onLog: (Int, String) -> Unit,
) {
    var level by remember { mutableIntStateOf(4) }
    var note by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                listOf(1 to "😞", 2 to "😕", 3 to "😐", 4 to "🙂", 5 to "😄").forEach { (v, emoji) ->
                    Button(
                        onClick = { level = v },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
                    ) {
                        Text(if (level == v) "$emoji ✓" else emoji)
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            OutlinedTextField(
                value = note,
                onValueChange = { note = it },
                label = { Text("Mood note (optional)") },
                modifier = Modifier.fillMaxWidth(),
                singleLine = true,
            )
            Spacer(Modifier.height(8.dp))
            Button(
                onClick = {
                    onLog(level, note.trim())
                    note = ""
                },
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text("Log mood ($level/5)")
            }
        }
        item {
            MoodChartsCard(moods = moods)
        }
        items(moods.reversed()) { entry ->
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                    Text("Mood ${entry.mood}/5", style = MaterialTheme.typography.titleSmall)
                    if (entry.note.isNotBlank()) {
                        Text(entry.note, style = MaterialTheme.typography.bodySmall)
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingsTab(
    conversations: List<NovaConversation>,
    assistantName: String,
    serverUrl: String,
    webSearch: Boolean,
    speakReplies: Boolean,
    voiceEngine: String,
    voiceName: String,
    cloudSyncEnabled: Boolean,
    syncCode: String,
    chatBubbleRadius: Int,
    accentTint: String,
    bubbleTintStyle: String,
    fontFamily: String,
    onChatBubbleRadiusChange: (Int) -> Unit,
    onAccentTintChange: (String) -> Unit,
    onBubbleTintStyleChange: (String) -> Unit,
    onFontFamilyChange: (String) -> Unit,
    onAssistantNameChange: (String) -> Unit,
    onServerUrlChange: (String) -> Unit,
    onWebSearchChange: (Boolean) -> Unit,
    onSpeakRepliesChange: (Boolean) -> Unit,
    onVoiceEngineChange: (String) -> Unit,
    onVoiceNameChange: (String) -> Unit,
    onCloudSyncEnabledChange: (Boolean) -> Unit,
    onPreviewVoice: () -> Unit,
    onSyncCodeChange: (String) -> Unit,
    pinSet: Boolean,
    onSetPin: (String) -> Unit,
    onRemovePin: () -> Unit,
    offlineContent: @Composable () -> Unit = {},
    backupContent: @Composable () -> Unit = {},
) {
    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        UsageActivityChartCard(conversations = conversations)
        OutlinedTextField(
            value = assistantName,
            onValueChange = onAssistantNameChange,
            label = { Text("Assistant name") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        OutlinedTextField(
            value = serverUrl,
            onValueChange = onServerUrlChange,
            label = { Text("Nova backend URL") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("Speak replies aloud")
            Switch(checked = speakReplies, onCheckedChange = onSpeakRepliesChange)
        }
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("Voice engine", style = MaterialTheme.typography.labelLarge)
                TextButton(onClick = onPreviewVoice) {
                    Icon(Icons.Default.VolumeUp, contentDescription = null, modifier = Modifier.size(16.dp))
                    Spacer(Modifier.width(4.dp))
                    Text("Preview")
                }
            }
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                FilterChip(
                    selected = voiceEngine != "local",
                    onClick = { onVoiceEngineChange("auto") },
                    label = { Text("Device first + cloud fallback") },
                )
                FilterChip(
                    selected = voiceEngine == "local",
                    onClick = { onVoiceEngineChange("local") },
                    label = { Text("Device / Local only") },
                )
            }
            Text("Nova's voice", style = MaterialTheme.typography.labelLarge)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                NOVA_VOICE_OPTIONS.forEach { (vName, _) ->
                    FilterChip(
                        selected = voiceName == vName,
                        onClick = { onVoiceNameChange(vName) },
                        label = { Text(vName) },
                    )
                }
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("Web search grounding")
            Switch(checked = webSearch, onCheckedChange = onWebSearchChange)
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(Modifier.weight(1f).padding(end = 12.dp)) {
                Text("Enable cloud sync")
                Text(
                    "Off by default: chats, memories, documents and wellbeing data stay on this device.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Switch(checked = cloudSyncEnabled, onCheckedChange = onCloudSyncEnabledChange)
        }
        OutlinedTextField(
            value = syncCode,
            onValueChange = onSyncCodeChange,
            label = { Text("Sync code — copy the same code on every device to pair them") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            enabled = cloudSyncEnabled,
        )
        HorizontalDivider()
        Text("Appearance & Chat Bubbles", style = MaterialTheme.typography.titleMedium)
        val (previewSolid, previewSoft, previewOnSoft) = resolveAndroidAccentColors(accentTint)
        val previewShape = RoundedCornerShape(chatBubbleRadius.dp)
        val previewUserBg = when (bubbleTintStyle) {
            "solid" -> previewSolid
            "outlined" -> MaterialTheme.colorScheme.surface
            else -> previewSoft
        }
        val previewUserFg = when (bubbleTintStyle) {
            "solid" -> Color.White
            "outlined" -> MaterialTheme.colorScheme.onSurface
            else -> previewOnSoft
        }
        val previewUserBorder = if (bubbleTintStyle == "outlined") previewSolid else Color.Transparent
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.45f))) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(12.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                    Text(
                        text = "How do my bubbles look?",
                        color = previewUserFg,
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier
                            .clip(previewShape)
                            .background(previewUserBg)
                            .border(1.dp, previewUserBorder, previewShape)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Start) {
                    Text(
                        text = "Radius ${chatBubbleRadius}dp · $accentTint · $bubbleTintStyle",
                        style = MaterialTheme.typography.bodySmall,
                        modifier = Modifier
                            .clip(previewShape)
                            .background(if (bubbleTintStyle == "outlined") Color.Transparent else MaterialTheme.colorScheme.surface)
                            .border(1.dp, MaterialTheme.colorScheme.outlineVariant, previewShape)
                            .padding(horizontal = 12.dp, vertical = 8.dp),
                    )
                }
            }
        }
        Text("Accent tint", style = MaterialTheme.typography.labelLarge)
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            listOf("teal" to "Teal", "ocean" to "Ocean", "indigo" to "Indigo", "amber" to "Amber", "rose" to "Rose", "slate" to "Slate").forEach { (id, label) ->
                FilterChip(
                    selected = accentTint == id,
                    onClick = { onAccentTintChange(id) },
                    label = { Text(label) },
                )
            }
        }
        Text("Bubble tint style", style = MaterialTheme.typography.labelLarge)
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf("soft" to "Soft tint", "solid" to "Vibrant solid", "outlined" to "Outlined").forEach { (id, label) ->
                FilterChip(
                    selected = bubbleTintStyle == id,
                    onClick = { onBubbleTintStyleChange(id) },
                    label = { Text(label) },
                )
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Chat bubble radius", style = MaterialTheme.typography.labelLarge)
            Text("${chatBubbleRadius}dp", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Slider(
            value = chatBubbleRadius.toFloat(),
            onValueChange = { onChatBubbleRadiusChange(it.toInt()) },
            valueRange = 4f..28f,
        )
        Text("Application font", style = MaterialTheme.typography.labelLarge)
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            listOf("system" to "System", "inter" to "Inter", "serif" to "Serif", "mono" to "Monospace").forEach { (id, label) ->
                FilterChip(
                    selected = fontFamily == id,
                    onClick = { onFontFamilyChange(id) },
                    label = { Text(label) },
                )
            }
        }
        HorizontalDivider()
        offlineContent()
        HorizontalDivider()
        backupContent()
        HorizontalDivider()
        Text("Security", style = MaterialTheme.typography.titleMedium)
        if (pinSet) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                Text("App lock PIN is on")
                TextButton(onClick = onRemovePin) { Text("Remove") }
            }
        } else {
            var newPin by remember { mutableStateOf("") }
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                OutlinedTextField(
                    value = newPin,
                    onValueChange = { newPin = it.filter { c -> c.isDigit() }.take(6) },
                    label = { Text("Set a PIN (4–6 digits)") },
                    modifier = Modifier.weight(1f),
                    singleLine = true,
                    keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                        keyboardType = androidx.compose.ui.text.input.KeyboardType.NumberPassword
                    ),
                )
                TextButton(
                    onClick = { if (newPin.length >= 4) { onSetPin(newPin); newPin = "" } },
                    enabled = newPin.length >= 4,
                ) { Text("Set") }
            }
        }
    }
}


private fun resolveAndroidAccentColors(tint: String): Triple<Color, Color, Color> = when (tint) {
    "ocean" -> Triple(Color(0xFF0369A1), Color(0xFFBAE6FD), Color(0xFF082F49))
    "indigo" -> Triple(Color(0xFF4F46E5), Color(0xFFE0E7FF), Color(0xFF1E1B4B))
    "amber" -> Triple(Color(0xFFB45309), Color(0xFFFDE68A), Color(0xFF451A03))
    "rose" -> Triple(Color(0xFFBE123C), Color(0xFFFECDD3), Color(0xFF4C0519))
    "slate" -> Triple(Color(0xFF334155), Color(0xFFE2E8F0), Color(0xFF0F172A))
    else -> Triple(Color(0xFF006A60), Color(0xFF9EF2E0), Color(0xFF00201C))
}

private fun hashPin(pin: String): String {
    val digest = java.security.MessageDigest.getInstance("SHA-256")
    return digest.digest(("nova-pin:" + pin).toByteArray()).joinToString("") { "%02x".format(it) }
}

@Composable
private fun PinLockScreen(expectedHash: String, onUnlock: () -> Unit) {
    var pin by remember { mutableStateOf("") }
    var error by remember { mutableStateOf(false) }
    Column(
        modifier = Modifier.fillMaxSize().padding(32.dp),
        verticalArrangement = Arrangement.Center,
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text("Nova is locked", style = MaterialTheme.typography.headlineSmall)
        Spacer(Modifier.height(16.dp))
        OutlinedTextField(
            value = pin,
            onValueChange = { pin = it.filter { c -> c.isDigit() }.take(6); error = false },
            placeholder = { Text("PIN") },
            singleLine = true,
            keyboardOptions = androidx.compose.foundation.text.KeyboardOptions(
                keyboardType = androidx.compose.ui.text.input.KeyboardType.NumberPassword
            ),
        )
        if (error) {
            Spacer(Modifier.height(8.dp))
            Text("Wrong PIN", color = MaterialTheme.colorScheme.error)
        }
        Spacer(Modifier.height(16.dp))
        Button(onClick = {
            if (hashPin(pin) == expectedHash) onUnlock() else { error = true; pin = "" }
        }) { Text("Unlock") }
    }
}
