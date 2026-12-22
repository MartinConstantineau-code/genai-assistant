package ca.dutiva.genai_assistant

import android.content.Intent
import io.flutter.embedding.android.FlutterFragmentActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

// FragmentActivity base is required by local_auth for biometric prompts.
class MainActivity : FlutterFragmentActivity() {
    private var channel: MethodChannel? = null
    // Shared content from other apps, buffered until Dart consumes it.
    private var pendingShare: HashMap<String, Any?>? = null

    override fun onCreate(savedInstanceState: android.os.Bundle?) {
        super.onCreate(savedInstanceState)
        pendingShare = extractShare(intent)
    }

    // Reads EXTRA_TEXT / EXTRA_STREAM out of a SEND intent, copying any
    // shared images into cache files Dart can open directly. Returns
    // null when the intent isn't a share.
    private fun extractShare(i: Intent?): HashMap<String, Any?>? {
        if (i == null) return null
        val action = i.action
        if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null
        val out = HashMap<String, Any?>()
        i.getStringExtra(Intent.EXTRA_TEXT)?.let { if (it.isNotBlank()) out["text"] = it }
        val files = ArrayList<String>()
        fun copyUri(uri: android.net.Uri) {
            try {
                val mime = contentResolver.getType(uri) ?: ""
                val ext = when {
                    mime.contains("png") -> ".png"
                    mime.contains("webp") -> ".webp"
                    else -> ".jpg"
                }
                val f = java.io.File(cacheDir, "share_${System.currentTimeMillis()}_${files.size}$ext")
                contentResolver.openInputStream(uri)?.use { inp ->
                    f.outputStream().use { inp.copyTo(it) }
                }
                files.add(f.absolutePath)
            } catch (_: Exception) {}
        }
        if (action == Intent.ACTION_SEND) {
            @Suppress("DEPRECATION")
            (i.getParcelableExtra<android.net.Uri>(Intent.EXTRA_STREAM))?.let { copyUri(it) }
        } else {
            @Suppress("DEPRECATION")
            (i.getParcelableArrayListExtra<android.net.Uri>(Intent.EXTRA_STREAM))?.forEach { copyUri(it) }
        }
        if (files.isNotEmpty()) out["files"] = files
        if (out.isEmpty()) return null
        // Consume the extras so a stale intent can't reshare on rotation.
        i.removeExtra(Intent.EXTRA_TEXT)
        i.removeExtra(Intent.EXTRA_STREAM)
        return out
    }

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "nova/settings")
            .setMethodCallHandler { call, result ->
                if (call.method == "openNotificationAccess") {
                    startActivity(
                        Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    )
                    result.success(null)
                } else {
                    result.notImplemented()
                }
            }
        channel = MethodChannel(
            flutterEngine.dartExecutor.binaryMessenger,
            "nova/widget",
        ).also { ch ->
            ch.setMethodCallHandler { call, result ->
                when (call.method) {
                    "update" -> {
                        NovaWidgetProvider.updateAll(applicationContext)
                        result.success(null)
                    }
                    // Cold start: Dart asks once it is ready. Reading the
                    // activity intent here means no state to keep in sync.
                    "consumeVoiceAutostart" -> {
                        // Widget taps carry the extra; assistant-gesture
                        // launches arrive with the ASSIST action.
                        val voice = intent?.getBooleanExtra("voice", false) == true ||
                            intent?.action == Intent.ACTION_ASSIST
                        if (voice) intent?.removeExtra("voice")
                        result.success(voice)
                    }
                    "consumeShare" -> {
                        val share = pendingShare
                        pendingShare = null
                        result.success(share)
                    }
                    "consumeNewChat" -> {
                        val nc = intent?.getBooleanExtra("newchat", false) == true
                        if (nc) intent?.removeExtra("newchat")
                        result.success(nc)
                    }
                    "consumeVoiceNote" -> {
                        val note = intent?.getBooleanExtra("voicenote", false) == true
                        if (note) intent?.removeExtra("voicenote")
                        result.success(note)
                    }
                    "consumeBriefing" -> {
                        val briefing = intent?.getBooleanExtra("briefing", false) == true
                        if (briefing) intent?.removeExtra("briefing")
                        result.success(briefing)
                    }
                    else -> result.notImplemented()
                }
            }
        }
    }

    // Warm start: app already running, widget tap delivers a new intent.
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        if (intent.getBooleanExtra("voice", false) ||
            intent.action == Intent.ACTION_ASSIST
        ) {
            channel?.invokeMethod("voiceStart", null)
            intent.removeExtra("voice")
        }
        if (intent.getBooleanExtra("briefing", false)) {
            channel?.invokeMethod("briefingStart", null)
            intent.removeExtra("briefing")
        }
        if (intent.getBooleanExtra("voicenote", false)) {
            channel?.invokeMethod("voiceNoteStart", null)
            intent.removeExtra("voicenote")
        }
        if (intent.getBooleanExtra("newchat", false)) {
            channel?.invokeMethod("newChatStart", null)
            intent.removeExtra("newchat")
        }
        val share = extractShare(intent)
        if (share != null) channel?.invokeMethod("sharedContent", share)
    }
}
