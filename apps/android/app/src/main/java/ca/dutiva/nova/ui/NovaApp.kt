package ca.dutiva.nova.ui

import android.app.Activity
import android.content.Intent
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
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
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Send
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.VolumeOff
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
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
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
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
    Docs("Docs"),
    Memory("Memory"),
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
    var assistantName by remember { mutableStateOf(repo.assistantName) }
    var serverUrl by remember { mutableStateOf(repo.serverUrl) }
    var syncCode by remember { mutableStateOf(repo.userId) }
    var isSending by remember { mutableStateOf(false) }
    var unlocked by remember { mutableStateOf(repo.pinHash == null) }
    var voiceTrigger by remember { mutableStateOf(0) }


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
        scope.launch {
            val merged = repo.syncConversations(conversations.toList(), memories.toList())
            if (merged != null) {
                val (convs, mems) = merged
                conversations.clear()
                conversations.addAll(convs)
                memories.clear(); memories.addAll(mems); repo.saveMemories(memories)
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
            engine.stop()
            engine.shutdown()
        }
    }

    // Notification channel + permission
    DisposableEffect(context) {
        val nm = context.getSystemService(NotificationManager::class.java)
        nm?.createNotificationChannel(
            NotificationChannel("nova_reminders", "Nova reminders", NotificationManager.IMPORTANCE_DEFAULT)
        )
        if (android.os.Build.VERSION.SDK_INT >= 33) {
            androidx.core.app.ActivityCompat.requestPermissions(
                context as android.app.Activity,
                arrayOf(android.Manifest.permission.POST_NOTIFICATIONS),
                42,
            )
        }
        onDispose { }
    }

    // Poll for fired reminders/routine results every 60s while the app is open.
    androidx.compose.runtime.LaunchedEffect(Unit) {
        while (true) {
            val items = repo.pollNotifications()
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

    // Sync on startup + when conversations change (debounced by count).
    androidx.compose.runtime.LaunchedEffect(Unit) {
        val merged = repo.syncConversations(conversations.toList(), memories.toList())
        if (merged != null) {
            val (convs, mems) = merged
            conversations.clear()
            conversations.addAll(convs)
            memories.clear(); memories.addAll(mems); repo.saveMemories(memories)
            persistConversations()
        }
    }

    fun sendPrompt(prompt: String) {
        val trimmed = prompt.trim()
        val conv = activeConv ?: return
        if (trimmed.isEmpty() || isSending) return
        val convId = conv.id
        val historySnapshot = conv.messages
        val now = System.currentTimeMillis()
        val userMsg = NovaMessage("u_${now}", "user", trimmed, createdAt = now)

        val isFirst = conv.messages.isEmpty()
        updateConversation(convId) { c ->
            c.copy(
                title = if (isFirst && c.title == "New chat") smartTitle(trimmed) else c.title,
                updatedAt = now,
                messages = c.messages + userMsg,
            )
        }

        val (ragBlock, sources) = repo.retrieveRelevantDocs(trimmed, documents)
        isSending = true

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

        scope.launch {
            try {
                val preset = onDeviceEngine.downloadedPreset()
                if (repo.offlineMode && preset != null) {
                    // On-device path — free, offline, private. No server tools.
                    val sysPrompt = buildString {
                        append("You are ")
                        append(assistantName)
                        append(", a helpful personal assistant. Be concise and friendly.")
                        if (memories.isNotEmpty()) {
                            append("\nThings you remember about the user: ")
                            append(memories.take(15).joinToString("; "))
                        }
                    }
                    val histTurns = historySnapshot.takeLast(10).map {
                        ca.dutiva.nova.ondevice.HistoryTurn(it.role, it.text)
                    }
                    val modelFile = java.io.File(onDeviceEngine.modelsDir(), preset.fileName)
                    var lastLen = 0
                    onDeviceEngine.streamChat(modelFile.absolutePath, sysPrompt, histTurns, trimmed)
                        .collect { snapshot ->
                            val delta = snapshot.drop(lastLen)
                            lastLen = snapshot.length
                            if (delta.isNotEmpty()) patchShell(delta)
                        }
                    persistConversations()
                    if (speakReplies) {
                        val finalText = conversations.firstOrNull { it.id == convId }
                            ?.messages?.firstOrNull { it.id == shellId }?.text ?: ""
                        if (finalText.isNotBlank()) tts?.speak(finalText, TextToSpeech.QUEUE_FLUSH, null, "nova_reply")
                    }
                    runCatching { ca.dutiva.nova.widget.NovaWidgetProvider.refreshAll(context) }
                    return@launch
                }
                val res = repo.sendChatStreaming(trimmed, historySnapshot, memories, ragBlock) { token ->
                    patchShell(token)
                }
                res.rememberedFacts.forEach { fact ->
                    if (memories.none { it.equals(fact, ignoreCase = true) }) {
                        memories.add(fact)
                        repo.saveMemories(memories)
                    }
                }
                res.forgottenQueries.forEach { q ->
                    memories.removeAll { it.contains(q, ignoreCase = true) }
                    repo.saveMemories(memories)
                }
                res.loggedMoods.forEach { (m, note) ->
                    moods.add(NovaMood(System.currentTimeMillis(), m, note))
                    repo.saveMoods(moods)
                }

                val c = conversations.firstOrNull { it.id == convId }
                val idx = c?.messages?.indexOfFirst { it.id == shellId } ?: -1
                if (c != null && idx >= 0 && c.messages[idx].text.isBlank()) {
                    val updated = c.messages.toMutableList()
                    updated[idx] = updated[idx].copy(text = res.text)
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
                    tts?.speak(finalText, TextToSpeech.QUEUE_FLUSH, null, "nova_reply")
                }
                pushSync()
                runCatching { ca.dutiva.nova.widget.NovaWidgetProvider.refreshAll(context) }
            } catch (err: Exception) {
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
                isSending = false
            }
        }
    }

    ModalNavigationDrawer(
        drawerState = drawerState,
        drawerContent = {
            ModalDrawerSheet {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Conversations", style = MaterialTheme.typography.titleMedium)
                    IconButton(onClick = {
                        newConversation()
                        scope.launch { drawerState.close() }
                    }) {
                        Icon(Icons.Default.Add, contentDescription = "New chat")
                    }
                }
                HorizontalDivider()
                LazyColumn {
                    items(
                        conversations.sortedWith(compareByDescending<NovaConversation> { it.pinned }.thenByDescending { it.updatedAt }),
                        key = { it.id },
                    ) { conv ->
                        NavigationDrawerItem(
                            label = { Text(conv.title, maxLines = 1) },
                            selected = conv.id == activeConvId,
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
                                            conversations.removeAll { it.id == conv.id }
                                            if (conversations.isEmpty()) newConversation()
                                            if (activeConvId == conv.id) {
                                                activeConvId = conversations.firstOrNull()?.id ?: ""
                                            }
                                            persistConversations()
                                        }) {
                                            Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                                        }
                                    }
                                }
                            },
                        )
                    }
                }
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
                                NovaTab.Docs -> "Documents"
                                NovaTab.Memory -> "$assistantName's memory"
                                NovaTab.Mood -> "Wellbeing"
                                NovaTab.Settings -> "Settings"
                            }
                        )
                    },
                    navigationIcon = {
                        IconButton(onClick = { scope.launch { drawerState.open() } }) {
                            Icon(Icons.Default.Menu, contentDescription = "Conversations")
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(
                        containerColor = MaterialTheme.colorScheme.surfaceVariant,
                    ),
                    actions = {
                        if (currentTab == NovaTab.Chat) {
                            IconButton(onClick = {
                                speakReplies = !speakReplies
                                repo.speakReplies = speakReplies
                                if (!speakReplies) tts?.stop()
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
            bottomBar = {
                NavigationBar {
                    val tabs = listOf(
                        NovaTab.Chat to Icons.Default.ChatBubbleOutline,
                        NovaTab.Docs to Icons.Default.Description,
                        NovaTab.Memory to Icons.Default.Psychology,
                        NovaTab.Mood to Icons.Default.FavoriteBorder,
                        NovaTab.Settings to Icons.Default.Settings,
                    )
                    tabs.forEach { (tab, icon) ->
                        NavigationBarItem(
                            selected = currentTab == tab,
                            onClick = { currentTab = tab },
                            icon = { Icon(icon, contentDescription = tab.label) },
                            label = { Text(tab.label) },
                        )
                    }
                }
            },
        ) { innerPadding ->
            Box(modifier = Modifier.fillMaxSize().padding(innerPadding)) {
                when (currentTab) {
                    NovaTab.Chat -> ChatTab(
                        messages = activeConv?.messages ?: emptyList(),
                        isSending = isSending,
                        onSend = ::sendPrompt,
                        voiceTrigger = voiceTrigger,
                    )
                    NovaTab.Docs -> DocsTab(
                        documents = documents,
                        onAdd = { name, content ->
                            documents.removeAll { it.name == name }
                            documents.add(0, NovaDocument(name, content))
                            repo.saveDocuments(documents)
                        },
                        onDelete = { name ->
                            documents.removeAll { it.name == name }
                            repo.saveDocuments(documents)
                        },
                    )
                    NovaTab.Memory -> MemoryTab(
                        memories = memories,
                        onAdd = { fact ->
                            memories.add(fact)
                            repo.saveMemories(memories)
                        },
                        onDelete = { idx ->
                            memories.removeAt(idx)
                            repo.saveMemories(memories)
                        },
                    )
                    NovaTab.Mood -> MoodTab(
                        moods = moods,
                        onLog = { level, note ->
                            moods.add(NovaMood(System.currentTimeMillis(), level, note))
                            repo.saveMoods(moods)
                        },
                    )
                    NovaTab.Settings -> SettingsTab(
                        assistantName = assistantName,
                        serverUrl = serverUrl,
                        webSearch = webSearch,
                        speakReplies = speakReplies,
                        syncCode = syncCode,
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
                            var offline by remember { mutableStateOf(repo.offlineMode) }
                            var downloading by remember { mutableStateOf<String?>(null) }
                            var progress by remember { mutableStateOf(0f) }
                            var downloadError by remember { mutableStateOf<String?>(null) }
                            var modelVersion by remember { mutableStateOf(0) }
                            Text("On-device inference", style = MaterialTheme.typography.titleMedium)
                            Text(
                                "Run Nova offline — free and fully private. Replies come from a model on your phone; server tools (reminders, search) are unavailable offline.",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                            val downloaded = onDeviceEngine.downloadedPreset()
                            @Suppress("UNUSED_EXPRESSION") modelVersion
                            ca.dutiva.nova.ondevice.MODEL_PRESETS.forEach { preset ->
                                val isHere = java.io.File(onDeviceEngine.modelsDir(), preset.fileName).exists() && modelVersion >= 0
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
                                        }
                                    }
                                    if (isHere) {
                                        TextButton(onClick = {
                                            onDeviceEngine.deleteModel(preset)
                                            modelVersion++
                                        }) { Text("Delete") }
                                    } else if (downloading == null) {
                                        TextButton(onClick = {
                                            downloading = preset.id
                                            downloadError = null
                                            progress = 0f
                                            scope.launch {
                                                val r = onDeviceEngine.download(preset) { progress = it }
                                                downloading = null
                                                if (r.isSuccess) modelVersion++ else downloadError = r.exceptionOrNull()?.message
                                            }
                                        }) { Text("Download") }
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
                                Text("Offline mode")
                                Switch(
                                    checked = offline,
                                    onCheckedChange = {
                                        offline = it
                                        repo.offlineMode = it
                                    },
                                    enabled = downloaded != null || !offline,
                                )
                            }
                        },
                    )
                }
            }
        }
    }
}

@Composable
private fun ChatTab(
    messages: List<NovaMessage>,
    isSending: Boolean,
    onSend: (String) -> Unit,
    voiceTrigger: Int = 0,
) {
    var input by remember { mutableStateOf("") }
    val listState = rememberLazyListState()

    val speechLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
            if (!spoken.isNullOrBlank()) {
                input = spoken
            }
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
            }
            runCatching { speechLauncher.launch(intent) }
        }
    }

    LaunchedEffect(messages.size) {
        if (messages.isNotEmpty()) {
            listState.animateScrollToItem(messages.lastIndex)
        }
    }

    Column(modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            state = listState,
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            items(messages, key = { it.id }) { msg ->
                val isUser = msg.role == "user"
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = if (isUser) Arrangement.End else Arrangement.Start,
                ) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 310.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(
                                if (isUser) MaterialTheme.colorScheme.primaryContainer
                                else MaterialTheme.colorScheme.surfaceVariant
                            )
                            .padding(horizontal = 14.dp, vertical = 10.dp)
                    ) {
                        Text(
                            text = msg.text,
                            color = if (isUser) MaterialTheme.colorScheme.onPrimaryContainer
                            else MaterialTheme.colorScheme.onSurface,
                            style = MaterialTheme.typography.bodyLarge,
                        )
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
                }
            }
            if (isSending) {
                item {
                    CircularProgressIndicator(modifier = Modifier.padding(8.dp))
                }
            }
        }

        HorizontalDivider()
        Row(
            modifier = Modifier.fillMaxWidth().padding(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = input,
                onValueChange = { input = it },
                placeholder = { Text("Message") },
                modifier = Modifier.weight(1f),
                singleLine = true,
            )
            IconButton(onClick = {
                val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                    putExtra(
                        RecognizerIntent.EXTRA_LANGUAGE_MODEL,
                        RecognizerIntent.LANGUAGE_MODEL_FREE_FORM
                    )
                    putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to Nova")
                }
                runCatching { speechLauncher.launch(intent) }
            }) {
                Icon(Icons.Default.Mic, contentDescription = "Voice input")
            }
            FilledIconButton(
                onClick = {
                    val toSend = input
                    input = ""
                    onSend(toSend)
                },
                enabled = !isSending && input.isNotBlank(),
                shape = CircleShape,
            ) {
                Icon(Icons.AutoMirrored.Filled.Send, contentDescription = "Send")
            }
        }
    }
}

@Composable
private fun DocsTab(
    documents: List<NovaDocument>,
    onAdd: (String, String) -> Unit,
    onDelete: (String) -> Unit,
) {
    var title by remember { mutableStateOf("") }
    var body by remember { mutableStateOf("") }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        item {
            OutlinedTextField(
                value = title,
                onValueChange = { title = it },
                label = { Text("Document name (e.g. notes.txt)") },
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
            Button(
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
                Text("  Index document")
            }
        }
        items(documents, key = { it.name }) { doc ->
            Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(doc.name, style = MaterialTheme.typography.titleSmall)
                        Text(
                            doc.content.take(80),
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
    assistantName: String,
    serverUrl: String,
    webSearch: Boolean,
    speakReplies: Boolean,
    syncCode: String,
    onAssistantNameChange: (String) -> Unit,
    onServerUrlChange: (String) -> Unit,
    onWebSearchChange: (Boolean) -> Unit,
    onSpeakRepliesChange: (Boolean) -> Unit,
    onSyncCodeChange: (String) -> Unit,
    pinSet: Boolean,
    onSetPin: (String) -> Unit,
    onRemovePin: () -> Unit,
    offlineContent: @Composable () -> Unit = {},
) {
    Column(
        modifier = Modifier.fillMaxSize().padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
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
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text("Web search grounding")
            Switch(checked = webSearch, onCheckedChange = onWebSearchChange)
        }
        OutlinedTextField(
            value = syncCode,
            onValueChange = onSyncCodeChange,
            label = { Text("Sync code — copy the same code on every device to pair them") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
        )
        HorizontalDivider()
        offlineContent()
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
