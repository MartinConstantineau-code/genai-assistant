package ca.dutiva.nova.ui

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaPlayer
import android.media.MediaRecorder
import android.os.Build
import android.speech.tts.TextToSpeech
import android.util.Base64
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.ChatBubbleOutline
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.Headphones
import androidx.compose.material.icons.filled.PictureAsPdf
import androidx.compose.material.icons.filled.Psychology
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import ca.dutiva.nova.data.NovaAnnotation
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaDocument
import ca.dutiva.nova.data.NovaRepository
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

val NOVA_VOICE_OPTIONS = listOf(
    "Zephyr" to "Bright & conversational",
    "Kore" to "Calm & steady",
    "Puck" to "Upbeat & expressive",
    "Charon" to "Deep & clear",
    "Fenrir" to "Warm & grounded",
)

fun stripMarkdownForNativeSpeech(text: String): String {
    return text
        .replace(Regex("```[\\s\\S]*?```"), " code block ")
        .replace(Regex("`([^`]+)`"), "$1")
        .replace(Regex("!\\[[^\\]]*\\]\\([^)]*\\)"), "")
        .replace(Regex("\\[([^\\]]+)\\]\\([^)]*\\)"), "$1")
        .replace(Regex("[*_~#>]+"), "")
        .replace(Regex("\\s+"), " ")
        .trim()
}

/**
 * Local-first speech playback: uses on-device Android TextToSpeech whenever it can
 * queue speech, with Gemini neural TTS (/api/tts WAV) only as a cloud fallback.
 * voiceEngine == "local" never uses the cloud endpoint.
 */
class NovaSpeechPlayer(
    private val context: Context,
    private val repo: NovaRepository,
    private val scope: CoroutineScope,
) {
    private var mediaPlayer: MediaPlayer? = null
    private var speakJob: Job? = null

    fun stop(tts: TextToSpeech?) {
        speakJob?.cancel()
        speakJob = null
        runCatching {
            mediaPlayer?.stop()
            mediaPlayer?.release()
        }
        mediaPlayer = null
        tts?.stop()
    }

    fun speak(
        rawText: String,
        tts: TextToSpeech?,
        utteranceId: String = "nova_reply",
        onStart: () -> Unit = {},
        onDone: () -> Unit = {},
    ) {
        stop(tts)
        val cleaned = stripMarkdownForNativeSpeech(rawText)
        if (cleaned.isEmpty()) {
            onDone()
            return
        }

        val localQueued = tts?.let {
            it.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, utteranceId) != TextToSpeech.ERROR
        } == true
        if (localQueued) {
            onStart()
            return
        }

        if (repo.voiceEngine == "local") {
            onDone()
            return
        }

        speakJob = scope.launch {
            val wavBytes = repo.synthesizeSpeech(cleaned, repo.voiceName)
            if (wavBytes != null && wavBytes.isNotEmpty()) {
                val played = runCatching {
                    val tmpFile = File(context.cacheDir, "nova_tts_reply.wav")
                    tmpFile.writeBytes(wavBytes)
                    val mp = MediaPlayer().apply {
                        setDataSource(tmpFile.absolutePath)
                        setOnPreparedListener {
                            onStart()
                            it.start()
                        }
                        setOnCompletionListener {
                            it.release()
                            if (mediaPlayer === it) mediaPlayer = null
                            onDone()
                        }
                        setOnErrorListener { player, _, _ ->
                            player.release()
                            if (mediaPlayer === player) mediaPlayer = null
                            tts?.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
                            true
                        }
                        prepareAsync()
                    }
                    mediaPlayer = mp
                    true
                }.getOrDefault(false)
                if (played) return@launch
            }
            // Local-first fallback to Android TTS
            onStart()
            tts?.speak(cleaned, TextToSpeech.QUEUE_FLUSH, null, utteranceId)
        }
    }
}

/**
 * Records a short voice note into cacheDir as M4A/AAC for /api/transcribe.
 */
class NovaVoiceNoteRecorder(private val context: Context) {
    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null

    @Suppress("DEPRECATION")
    fun start(): Boolean {
        return runCatching {
            stopAndDiscard()
            val file = File(context.cacheDir, "nova_voice_note_${System.currentTimeMillis()}.m4a")
            outputFile = file
            val mr = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(context)
            } else {
                MediaRecorder()
            }
            mr.setAudioSource(MediaRecorder.AudioSource.MIC)
            mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            mr.setAudioSamplingRate(16000)
            mr.setAudioEncodingBitRate(64000)
            mr.setOutputFile(file.absolutePath)
            mr.prepare()
            mr.start()
            recorder = mr
            true
        }.getOrElse {
            stopAndDiscard()
            false
        }
    }

    fun stopAndReadBytes(): ByteArray? {
        val mr = recorder
        val file = outputFile
        recorder = null
        outputFile = null
        runCatching {
            mr?.stop()
        }
        runCatching {
            mr?.release()
        }
        val bytes = runCatching {
            if (file != null && file.exists()) file.readBytes() else null
        }.getOrNull()
        runCatching { file?.delete() }
        return bytes
    }

    fun stopAndDiscard() {
        runCatching { recorder?.stop() }
        runCatching { recorder?.release() }
        recorder = null
        runCatching { outputFile?.delete() }
        outputFile = null
    }
}

/**
 * Real-time two-way Gemini Live streaming client over OkHttp WebSocket (/ws/live).
 * Streams 16kHz PCM from AudioRecord -> server, plays 24kHz PCM via AudioTrack with
 * instant interruption flush.
 */
class NovaLiveVoiceClient(
    private val wsUrl: String,
    private val voiceName: String,
    private val systemInstruction: String,
    private val onReady: () -> Unit,
    private val onUserTranscript: (String) -> Unit,
    private val onAssistantTranscript: (String) -> Unit,
    private val onSpeakingChanged: (Boolean) -> Unit,
    private val onTurnComplete: () -> Unit,
    private val onError: (String) -> Unit,
) {
    private val client = OkHttpClient.Builder()
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .connectTimeout(12, TimeUnit.SECONDS)
        .build()

    private var webSocket: WebSocket? = null
    private var audioRecord: AudioRecord? = null
    private var audioTrack: AudioTrack? = null
    private var recordThread: Thread? = null
    private val running = AtomicBoolean(false)
    private val muted = AtomicBoolean(false)

    fun setMuted(isMuted: Boolean) {
        muted.set(isMuted)
        if (isMuted) {
            flushPlayback()
        }
    }

    private fun flushPlayback() {
        runCatching {
            audioTrack?.pause()
            audioTrack?.flush()
            audioTrack?.play()
        }
        onSpeakingChanged(false)
    }

    @SuppressLint("MissingPermission")
    fun start() {
        if (running.getAndSet(true)) return

        val minPlayBuf = AudioTrack.getMinBufferSize(
            24000,
            AudioFormat.CHANNEL_OUT_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(4800)

        audioTrack = AudioTrack.Builder()
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setAudioFormat(
                AudioFormat.Builder()
                    .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                    .setSampleRate(24000)
                    .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                    .build()
            )
            .setBufferSizeInBytes(minPlayBuf * 2)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        runCatching { audioTrack?.play() }

        val req = Request.Builder().url(wsUrl).build()
        webSocket = client.newWebSocket(req, object : WebSocketListener() {
            override fun onOpen(ws: WebSocket, response: Response) {
                val setup = JSONObject()
                    .put("type", "setup")
                    .put("voice", voiceName)
                    .put("systemInstruction", systemInstruction)
                ws.send(setup.toString())
            }

            override fun onMessage(ws: WebSocket, text: String) {
                val msg = runCatching { JSONObject(text) }.getOrNull() ?: return
                when (msg.optString("type")) {
                    "ready" -> {
                        startMicLoop(ws)
                        onReady()
                    }
                    "audio" -> {
                        val b64 = msg.optString("data")
                        if (b64.isNotBlank() && running.get()) {
                            val pcm = runCatching { Base64.decode(b64, Base64.DEFAULT) }.getOrNull()
                            if (pcm != null && pcm.isNotEmpty()) {
                                onSpeakingChanged(true)
                                runCatching { audioTrack?.write(pcm, 0, pcm.size) }
                            }
                        }
                    }
                    "inputTranscript" -> {
                        val t = msg.optString("text")
                        if (t.isNotBlank()) onUserTranscript(t)
                    }
                    "outputTranscript" -> {
                        val t = msg.optString("text")
                        if (t.isNotBlank()) onAssistantTranscript(t)
                    }
                    "interrupted" -> flushPlayback()
                    "turnComplete" -> {
                        onSpeakingChanged(false)
                        onTurnComplete()
                    }
                    "error" -> {
                        onError(msg.optString("error", "Live voice unavailable"))
                    }
                }
            }

            override fun onFailure(ws: WebSocket, t: Throwable, response: Response?) {
                if (running.get()) {
                    onError(t.message ?: "Could not connect to Gemini Live")
                }
            }
        })
    }

    @SuppressLint("MissingPermission")
    private fun startMicLoop(ws: WebSocket) {
        val minRecBuf = AudioRecord.getMinBufferSize(
            16000,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        ).coerceAtLeast(3200)

        val rec = runCatching {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                16000,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                minRecBuf * 2,
            )
        }.getOrNull()

        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
            onError("Microphone initialization failed. Check audio permission.")
            return
        }
        audioRecord = rec
        rec.startRecording()

        recordThread = Thread {
            val buf = ByteArray(3200) // ~100ms at 16kHz 16-bit mono
            while (running.get()) {
                val read = runCatching { rec.read(buf, 0, buf.size) }.getOrDefault(-1)
                if (read > 0 && !muted.get()) {
                    val b64 = Base64.encodeToString(buf, 0, read, Base64.NO_WRAP)
                    val payload = JSONObject().put("type", "audio").put("data", b64).toString()
                    ws.send(payload)
                }
            }
        }.apply {
            name = "NovaLiveMic"
            start()
        }
    }

    fun stop() {
        running.set(false)
        runCatching { webSocket?.send(JSONObject().put("type", "stop").toString()) }
        runCatching { webSocket?.close(1000, "closed") }
        webSocket = null
        runCatching { recordThread?.interrupt() }
        recordThread = null
        runCatching { audioRecord?.stop() }
        runCatching { audioRecord?.release() }
        audioRecord = null
        runCatching { audioTrack?.stop() }
        runCatching { audioTrack?.release() }
        audioTrack = null
    }
}

private sealed class MarkdownSegment {
    data class Prose(val text: String) : MarkdownSegment()
    data class Code(val language: String, val code: String) : MarkdownSegment()
}

private fun parseCodeBlocks(markdown: String): List<MarkdownSegment> {
    val regex = Regex("```([a-zA-Z0-9+#._-]*)\\n([\\s\\S]*?)```")
    val segments = mutableListOf<MarkdownSegment>()
    var cursor = 0
    for (match in regex.findAll(markdown)) {
        if (match.range.first > cursor) {
            val prose = markdown.substring(cursor, match.range.first).trim()
            if (prose.isNotEmpty()) segments.add(MarkdownSegment.Prose(prose))
        }
        val lang = match.groupValues[1].ifBlank { "code" }
        val code = match.groupValues[2].trimEnd('\n')
        segments.add(MarkdownSegment.Code(lang, code))
        cursor = match.range.last + 1
    }
    if (cursor < markdown.length) {
        val tail = markdown.substring(cursor).trim()
        if (tail.isNotEmpty()) segments.add(MarkdownSegment.Prose(tail))
    }
    if (segments.isEmpty()) segments.add(MarkdownSegment.Prose(markdown))
    return segments
}

/**
 * Renders assistant replies with styled fenced code blocks + language label + 1-click Copy button.
 */
@Composable
fun NovaRichMessageText(
    text: String,
    textColor: Color,
) {
    val context = LocalContext.current
    val segments = remember(text) { parseCodeBlocks(text) }

    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        segments.forEach { seg ->
            when (seg) {
                is MarkdownSegment.Prose -> {
                    Text(
                        text = seg.text,
                        color = textColor,
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
                is MarkdownSegment.Code -> {
                    var copied by remember(seg.code) { mutableStateOf(false) }
                    Surface(
                        shape = RoundedCornerShape(12.dp),
                        color = MaterialTheme.colorScheme.surface,
                        tonalElevation = 2.dp,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column {
                            Row(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.7f))
                                    .padding(horizontal = 10.dp, vertical = 4.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.SpaceBetween,
                            ) {
                                Text(
                                    text = seg.language.lowercase(),
                                    style = MaterialTheme.typography.labelSmall,
                                    fontFamily = FontFamily.Monospace,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                                TextButton(
                                    onClick = {
                                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                                        cm?.setPrimaryClip(ClipData.newPlainText("code", seg.code))
                                        copied = true
                                    },
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 0.dp),
                                ) {
                                    Icon(
                                        imageVector = if (copied) Icons.Default.Check else Icons.Default.ContentCopy,
                                        contentDescription = "Copy code",
                                        modifier = Modifier.size(14.dp),
                                    )
                                    Spacer(Modifier.width(4.dp))
                                    Text(if (copied) "Copied" else "Copy", fontSize = 11.sp)
                                }
                            }
                            Text(
                                text = seg.code,
                                fontFamily = FontFamily.Monospace,
                                fontSize = 12.sp,
                                lineHeight = 17.sp,
                                color = MaterialTheme.colorScheme.onSurface,
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .horizontalScroll(rememberScrollState())
                                    .padding(10.dp),
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * Global local-first search dialog across conversations, messages, documents, memories, and actions.
 */
@Composable
fun NovaGlobalSearchDialog(
    assistantName: String,
    conversations: List<NovaConversation>,
    documents: List<NovaDocument>,
    memories: List<String>,
    onDismiss: () -> Unit,
    onNewChat: () -> Unit,
    onOpenVoice: () -> Unit,
    onSelectConversation: (String) -> Unit,
    onOpenDocument: (NovaDocument) -> Unit,
    onOpenMemories: () -> Unit,
) {
    var query by remember { mutableStateOf("") }
    val q = query.trim().lowercase()

    val matchingConvs = remember(conversations, q) {
        conversations.filter { c ->
            q.isEmpty() ||
                c.title.lowercase().contains(q) ||
                c.messages.any { it.text.lowercase().contains(q) }
        }.take(8)
    }
    val matchingDocs = remember(documents, q) {
        documents.filter { d ->
            q.isEmpty() || d.name.lowercase().contains(q) || d.content.lowercase().contains(q)
        }.take(6)
    }
    val matchingMems = remember(memories, q) {
        if (q.isEmpty()) emptyList()
        else memories.filter { it.lowercase().contains(q) }.take(6)
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Card(
            modifier = Modifier
                .fillMaxWidth(0.94f)
                .fillMaxHeight(0.82f),
            shape = RoundedCornerShape(22.dp),
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(14.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Default.Search, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    OutlinedTextField(
                        value = query,
                        onValueChange = { query = it },
                        placeholder = { Text("Search chats, docs, memories…") },
                        singleLine = true,
                        modifier = Modifier.weight(1f),
                    )
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close search")
                    }
                }

                Spacer(Modifier.height(10.dp))

                LazyColumn(
                    modifier = Modifier.weight(1f),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    if (q.isEmpty()) {
                        item {
                            Text(
                                "QUICK ACTIONS",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(horizontal = 4.dp, vertical = 2.dp),
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FilterChip(
                                    selected = false,
                                    onClick = { onDismiss(); onNewChat() },
                                    label = { Text("New chat") },
                                    leadingIcon = { Icon(Icons.Default.Add, null, Modifier.size(16.dp)) },
                                )
                                FilterChip(
                                    selected = false,
                                    onClick = { onDismiss(); onOpenVoice() },
                                    label = { Text("Live voice") },
                                    leadingIcon = { Icon(Icons.Default.Headphones, null, Modifier.size(16.dp)) },
                                )
                            }
                        }
                    }

                    if (matchingConvs.isNotEmpty()) {
                        item {
                            Text(
                                "CONVERSATIONS",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 6.dp, start = 4.dp),
                            )
                        }
                        items(matchingConvs, key = { "c_${it.id}" }) { conv ->
                            val hitMsg = if (q.isNotEmpty()) {
                                conv.messages.firstOrNull { it.text.lowercase().contains(q) }
                            } else conv.messages.lastOrNull()
                            Card(
                                modifier = Modifier.fillMaxWidth().clickable {
                                    onDismiss()
                                    onSelectConversation(conv.id)
                                },
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(Icons.Default.ChatBubbleOutline, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(conv.title, style = MaterialTheme.typography.titleSmall, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                        hitMsg?.let {
                                            Text(
                                                it.text.replace('\n', ' ').take(90),
                                                style = MaterialTheme.typography.bodySmall,
                                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                                maxLines = 1,
                                                overflow = TextOverflow.Ellipsis,
                                            )
                                        }
                                    }
                                }
                            }
                        }
                    }

                    if (matchingDocs.isNotEmpty()) {
                        item {
                            Text(
                                "DOCUMENTS",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 6.dp, start = 4.dp),
                            )
                        }
                        items(matchingDocs, key = { "d_${it.name}" }) { doc ->
                            Card(
                                modifier = Modifier.fillMaxWidth().clickable {
                                    onDismiss()
                                    onOpenDocument(doc)
                                },
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(Icons.Default.Description, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text(doc.name, style = MaterialTheme.typography.titleSmall, maxLines = 1)
                                        Text(
                                            doc.content.replace('\n', ' ').take(90),
                                            style = MaterialTheme.typography.bodySmall,
                                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                                            maxLines = 1,
                                            overflow = TextOverflow.Ellipsis,
                                        )
                                    }
                                }
                            }
                        }
                    }

                    if (matchingMems.isNotEmpty()) {
                        item {
                            Text(
                                "${assistantName.uppercase()}'S MEMORY",
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                modifier = Modifier.padding(top = 6.dp, start = 4.dp),
                            )
                        }
                        items(matchingMems) { mem ->
                            Card(
                                modifier = Modifier.fillMaxWidth().clickable {
                                    onDismiss()
                                    onOpenMemories()
                                },
                                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                            ) {
                                Row(
                                    modifier = Modifier.padding(12.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                                ) {
                                    Icon(Icons.Default.Psychology, contentDescription = null, modifier = Modifier.size(18.dp))
                                    Text(mem, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
                                }
                            }
                        }
                    }
                }

                HorizontalDivider(modifier = Modifier.padding(top = 6.dp))
                Text(
                    "Instant local search — works offline",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(top = 6.dp),
                )
            }
        }
    }
}

/**
 * Built-in Document Reader & PDF Annotation Dialog for Android:
 * PDF Pages (native PdfRenderer) + Full text + Chunks + Notes/Annotations + Annotated PDF Export + Ask Nova.
 */
@Composable
fun NovaDocumentReaderDialog(
    document: NovaDocument,
    pdfFile: File? = null,
    onDismiss: () -> Unit,
    onUpdateAnnotations: (List<NovaAnnotation>) -> Unit = {},
    onExportPdf: () -> Unit = {},
    onAskNova: (String) -> Unit,
) {
    val context = LocalContext.current
    val hasPdf = pdfFile != null && pdfFile.exists()
    var activeTab by remember(document.name, hasPdf) { mutableStateOf(if (hasPdf) "pdf" else "full") }
    var activePdfPage by remember(document.name) { mutableIntStateOf(1) }
    var search by remember { mutableStateOf("") }
    var copied by remember { mutableStateOf(false) }
    var quickQuote by remember { mutableStateOf("") }
    var quickNote by remember { mutableStateOf("") }

    val chunks = remember(document.content) {
        val clean = document.content.trim()
        if (clean.isEmpty()) emptyList()
        else clean.chunked(900)
    }
    val q = search.trim().lowercase()
    val filteredChunks = remember(chunks, q) {
        if (q.isEmpty()) chunks else chunks.filter { it.lowercase().contains(q) }
    }
    val matchCount = remember(document.content, q) {
        if (q.isEmpty()) 0
        else Regex(Regex.escape(q), RegexOption.IGNORE_CASE).findAll(document.content).count()
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Card(
            modifier = Modifier
                .fillMaxWidth(0.95f)
                .fillMaxHeight(0.88f),
            shape = RoundedCornerShape(22.dp),
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(14.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(Icons.Default.Book, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                    Column(Modifier.weight(1f).padding(start = 4.dp)) {
                        Text(document.name, style = MaterialTheme.typography.titleMedium, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        Text(
                            "${chunks.size} chunks · ${document.annotations.size} notes · Local",
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    IconButton(onClick = onExportPdf) {
                        Icon(Icons.Default.PictureAsPdf, contentDescription = "Export annotated PDF")
                    }
                    IconButton(onClick = {
                        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
                        cm?.setPrimaryClip(ClipData.newPlainText(document.name, document.content))
                        copied = true
                    }) {
                        Icon(if (copied) Icons.Default.Check else Icons.Default.ContentCopy, contentDescription = "Copy text")
                    }
                    IconButton(onClick = onDismiss) {
                        Icon(Icons.Default.Close, contentDescription = "Close")
                    }
                }

                Spacer(Modifier.height(6.dp))

                Row(
                    modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    if (hasPdf) {
                        FilterChip(
                            selected = activeTab == "pdf",
                            onClick = { activeTab = "pdf" },
                            label = { Text("PDF Pages") },
                        )
                    }
                    FilterChip(
                        selected = activeTab == "full",
                        onClick = { activeTab = "full" },
                        label = { Text("Full text") },
                    )
                    FilterChip(
                        selected = activeTab == "chunks",
                        onClick = { activeTab = "chunks" },
                        label = { Text("Chunks (${chunks.size})") },
                    )
                    FilterChip(
                        selected = activeTab == "notes",
                        onClick = { activeTab = "notes" },
                        label = { Text("Notes (${document.annotations.size})") },
                    )
                    Button(
                        onClick = {
                            onDismiss()
                            val prompt = if (document.annotations.isNotEmpty()) {
                                val summary = document.annotations.take(10).mapIndexed { i, a ->
                                    val loc = a.page?.let { "Page $it" } ?: "Excerpt"
                                    "${i + 1}. [$loc] ${listOfNotNull(a.quote?.let { "\"$it\"" }, a.note.takeIf { it.isNotBlank() }).joinToString(" — ")}"
                                }.joinToString("\n")
                                "Review my annotations on \"${document.name}\" and synthesize the key insights:\n\n$summary"
                            } else {
                                "Summarize the key points from my imported document \"${document.name}\"."
                            }
                            onAskNova(prompt)
                        },
                        contentPadding = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
                    ) {
                        Text("Ask Nova", fontSize = 12.sp)
                    }
                }

                if (activeTab == "full" || activeTab == "chunks") {
                    Spacer(Modifier.height(8.dp))
                    OutlinedTextField(
                        value = search,
                        onValueChange = { search = it },
                        placeholder = { Text("Find inside document…") },
                        singleLine = true,
                        trailingIcon = {
                            if (q.isNotEmpty()) {
                                Text(
                                    "$matchCount",
                                    style = MaterialTheme.typography.labelSmall,
                                    color = MaterialTheme.colorScheme.primary,
                                    modifier = Modifier.padding(end = 10.dp),
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }

                Spacer(Modifier.height(8.dp))
                HorizontalDivider()
                Spacer(Modifier.height(8.dp))

                when (activeTab) {
                    "pdf" -> {
                        if (pdfFile != null && pdfFile.exists()) {
                            Box(modifier = Modifier.weight(1f).fillMaxWidth()) {
                                NovaPdfAnnotationPane(
                                    pdfFile = pdfFile,
                                    annotations = document.annotations,
                                    activePage = activePdfPage,
                                    onPageChange = { activePdfPage = it },
                                    onAddAnnotation = { created ->
                                        onUpdateAnnotations(document.annotations + created)
                                    },
                                )
                            }
                        }
                    }
                    "notes" -> {
                        Column(modifier = Modifier.weight(1f).fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = quickQuote,
                                onValueChange = { quickQuote = it },
                                placeholder = { Text("Quoted excerpt (optional)") },
                                singleLine = true,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            Row(
                                modifier = Modifier.fillMaxWidth(),
                                horizontalArrangement = Arrangement.spacedBy(6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                OutlinedTextField(
                                    value = quickNote,
                                    onValueChange = { quickNote = it },
                                    placeholder = { Text("Write a note…") },
                                    singleLine = true,
                                    modifier = Modifier.weight(1f),
                                )
                                Button(
                                    enabled = quickNote.isNotBlank() || quickQuote.isNotBlank(),
                                    onClick = {
                                        val created = NovaAnnotation(
                                            id = "ann_${System.currentTimeMillis()}",
                                            kind = "text",
                                            color = "amber",
                                            quote = quickQuote.trim().takeIf { it.isNotBlank() },
                                            note = quickNote.trim(),
                                        )
                                        onUpdateAnnotations(document.annotations + created)
                                        quickQuote = ""
                                        quickNote = ""
                                    },
                                ) { Text("Add") }
                            }
                            if (document.annotations.isEmpty()) {
                                Box(modifier = Modifier.weight(1f).fillMaxWidth(), contentAlignment = Alignment.Center) {
                                    Text(
                                        "No annotations yet. Tap on a PDF page or add a note above.",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            } else {
                                LazyColumn(
                                    modifier = Modifier.weight(1f).fillMaxWidth(),
                                    verticalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    items(document.annotations, key = { it.id }) { ann ->
                                        val idxNum = document.annotations.indexOf(ann) + 1
                                        Card(
                                            modifier = Modifier.fillMaxWidth().clickable {
                                                if (ann.page != null && hasPdf) {
                                                    activePdfPage = ann.page
                                                    activeTab = "pdf"
                                                }
                                            },
                                            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
                                        ) {
                                            Row(
                                                modifier = Modifier.fillMaxWidth().padding(10.dp),
                                                verticalAlignment = Alignment.CenterVertically,
                                            ) {
                                                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                                    Text(
                                                        "#$idxNum · ${ann.page?.let { "Page $it" } ?: "Excerpt"} · ${ann.color}",
                                                        style = MaterialTheme.typography.labelSmall,
                                                        color = MaterialTheme.colorScheme.primary,
                                                        fontWeight = FontWeight.Bold,
                                                    )
                                                    ann.quote?.let {
                                                        Text("\"$it\"", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                                    }
                                                    if (ann.note.isNotBlank()) {
                                                        Text(ann.note, style = MaterialTheme.typography.bodyMedium)
                                                    }
                                                }
                                                IconButton(onClick = {
                                                    onUpdateAnnotations(document.annotations.filterNot { it.id == ann.id })
                                                }) {
                                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete annotation")
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                    "full" -> {
                        Box(
                            modifier = Modifier
                                .weight(1f)
                                .fillMaxWidth()
                                .verticalScroll(rememberScrollState())
                        ) {
                            Text(
                                text = document.content,
                                style = MaterialTheme.typography.bodyMedium,
                            )
                        }
                    }
                    else -> {
                        LazyColumn(
                            modifier = Modifier.weight(1f).fillMaxWidth(),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            items(filteredChunks.size) { idx ->
                                Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                                    Column(modifier = Modifier.fillMaxWidth().padding(12.dp)) {
                                        Text(
                                            "Chunk #${idx + 1}",
                                            style = MaterialTheme.typography.labelSmall,
                                            color = MaterialTheme.colorScheme.primary,
                                            fontWeight = FontWeight.Bold,
                                        )
                                        Spacer(Modifier.height(4.dp))
                                        Text(filteredChunks[idx], style = MaterialTheme.typography.bodySmall)
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
