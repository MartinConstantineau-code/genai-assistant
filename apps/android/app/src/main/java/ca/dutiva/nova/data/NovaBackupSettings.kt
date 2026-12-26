package ca.dutiva.nova.data

/** Non-secret user preferences included in an encrypted Nova backup. */
data class NovaBackupSettings(
    val serverUrl: String,
    val assistantName: String,
    val offlineMode: Boolean,
    val cloudSyncEnabled: Boolean,
    val selectedModel: String,
    val tone: String,
    val focusMode: String,
    val speakReplies: Boolean,
    val webSearch: Boolean,
    val thinkingMode: String,
    val voiceEngine: String,
    val voiceName: String,
    val localServerUrl: String,
    val localServerModel: String,
    val autoFallbackToLocal: Boolean,
    val chatBubbleRadius: Int,
    val accentTint: String,
    val bubbleTintStyle: String,
    val fontFamily: String,
)
