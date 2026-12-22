package ca.dutiva.genai_assistant

import android.content.Intent
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private var channel: MethodChannel? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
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
    }
}
