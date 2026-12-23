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

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun NovaApp() {
    val context = LocalContext.current
    val repo = remember { NovaRepository(context) }
    val scope = rememberCoroutineScope()

    var currentTab by remember { mutableStateOf(NovaTab.Chat) }
    val messages = remember { mutableStateListOf<NovaMessage>().apply { addAll(repo.loadMessages()) } }
    val memories = remember { mutableStateListOf<String>().apply { addAll(repo.loadMemories()) } }
    val documents = remember { mutableStateListOf<NovaDocument>().apply { addAll(repo.loadDocuments()) } }
    val moods = remember { mutableStateListOf<NovaMood>().apply { addAll(repo.loadMoods()) } }

    var speakReplies by remember { mutableStateOf(repo.speakReplies) }
    var webSearch by remember { mutableStateOf(repo.webSearch) }
    var assistantName by remember { mutableStateOf(repo.assistantName) }
    var serverUrl by remember { mutableStateOf(repo.serverUrl) }
    var isSending by remember { mutableStateOf(false) }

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

    // Sync memories/moods/documents with the server on startup.
    androidx.compose.runtime.LaunchedEffect(Unit) {
        val merged = repo.syncPersonalData(memories.toList(), moods.toList(), documents.toList())
        if (merged != null) {
            val (mem, mo, docs) = merged
            memories.clear(); memories.addAll(mem); repo.saveMemories(memories)
            moods.clear(); moods.addAll(mo); repo.saveMoods(moods)
            documents.clear(); documents.addAll(docs); repo.saveDocuments(documents)
        }
    }

    fun sendPrompt(prompt: String) {
        val trimmed = prompt.trim()
        if (trimmed.isEmpty() || isSending) return
        val historySnapshot = messages.toList()
        messages.add(NovaMessage("u_${System.currentTimeMillis()}", "user", trimmed))

        val (ragBlock, sources) = repo.retrieveRelevantDocs(trimmed, documents)
        isSending = true

        val shellId = "a_${System.currentTimeMillis()}"
        messages.add(NovaMessage(id = shellId, role = "assistant", text = "", sources = sources))
        repo.saveMessages(messages)

        fun patchShell(newText: String) {
            val idx = messages.indexOfFirst { it.id == shellId }
            if (idx >= 0) {
                messages[idx] = messages[idx].copy(text = messages[idx].text + newText)
            }
        }

        scope.launch {
            try {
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

                val idx = messages.indexOfFirst { it.id == shellId }
                if (idx >= 0 && messages[idx].text.isBlank()) {
                    messages[idx] = messages[idx].copy(text = res.text)
                }
                repo.saveMessages(messages)
                if (speakReplies) {
                    val finalText = messages.getOrNull(idx)?.text ?: res.text
                    tts?.speak(finalText, TextToSpeech.QUEUE_FLUSH, null, "nova_reply")
                }
            } catch (err: Exception) {
                val idx = messages.indexOfFirst { it.id == shellId }
                if (idx >= 0) {
                    messages[idx] = messages[idx].copy(
                        text = err.message ?: "Unable to reach Nova server.",
                        isError = true,
                    )
                }
                repo.saveMessages(messages)
            } finally {
                isSending = false
            }
        }
    }

    Scaffold(
        modifier = Modifier.fillMaxSize().imePadding(),
        topBar = {
            TopAppBar(
                title = {
                    Text(
                        when (currentTab) {
                            NovaTab.Chat -> assistantName
                            NovaTab.Docs -> "Documents"
                            NovaTab.Memory -> "$assistantName's memory"
                            NovaTab.Mood -> "Wellbeing"
                            NovaTab.Settings -> "Settings"
                        }
                    )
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
                    messages = messages,
                    isSending = isSending,
                    onSend = ::sendPrompt,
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
                )
            }
        }
    }
}

@Composable
private fun ChatTab(
    messages: List<NovaMessage>,
    isSending: Boolean,
    onSend: (String) -> Unit,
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
    onAssistantNameChange: (String) -> Unit,
    onServerUrlChange: (String) -> Unit,
    onWebSearchChange: (Boolean) -> Unit,
    onSpeakRepliesChange: (Boolean) -> Unit,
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
    }
}
