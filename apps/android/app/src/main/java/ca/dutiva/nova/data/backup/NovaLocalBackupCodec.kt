package ca.dutiva.nova.data.backup

import ca.dutiva.nova.data.NovaBackupSettings
import ca.dutiva.nova.data.db.AnnotationEntity
import ca.dutiva.nova.data.db.ConversationEntity
import ca.dutiva.nova.data.db.DocumentEntity
import ca.dutiva.nova.data.db.LegacyMessageEntity
import ca.dutiva.nova.data.db.MemoryEntity
import ca.dutiva.nova.data.db.MessageEntity
import ca.dutiva.nova.data.db.MoodEntity
import ca.dutiva.nova.data.db.StorageMetaEntity
import ca.dutiva.nova.data.db.TombstoneEntity
import ca.dutiva.nova.data.db.TombstoneKind
import org.json.JSONArray
import org.json.JSONObject

internal class BackupAuthenticationException : IllegalArgumentException("Backup passphrase is wrong or the file is corrupt.")
internal class BackupValidationException(message: String) : IllegalArgumentException(message)

internal data class NovaLocalBackup(
    val createdAtMillis: Long,
    val settings: NovaBackupSettings,
    val conversations: List<ConversationEntity>,
    val messages: List<MessageEntity>,
    val legacyMessages: List<LegacyMessageEntity>,
    val memories: List<MemoryEntity>,
    val moods: List<MoodEntity>,
    val documents: List<DocumentEntity>,
    val annotations: List<AnnotationEntity>,
    val tombstones: List<TombstoneEntity>,
    val storageMeta: List<StorageMetaEntity>,
) {
    fun validate() {
        require(createdAtMillis in 1..4_102_444_800_000L) { "Backup creation time is invalid" }
        require(conversations.size <= MAX_ROWS_PER_TABLE) { "Too many conversations in backup" }
        require(messages.size <= MAX_MESSAGES) { "Too many messages in backup" }
        require(legacyMessages.size <= MAX_ROWS_PER_TABLE) { "Too many legacy messages in backup" }
        require(memories.size <= MAX_ROWS_PER_TABLE) { "Too many memories in backup" }
        require(moods.size <= MAX_ROWS_PER_TABLE) { "Too many moods in backup" }
        require(documents.size <= MAX_ROWS_PER_TABLE) { "Too many documents in backup" }
        require(annotations.size <= MAX_ROWS_PER_TABLE) { "Too many annotations in backup" }
        require(tombstones.size <= MAX_ROWS_PER_TABLE) { "Too many tombstones in backup" }
        require(storageMeta.size <= 128) { "Too many storage metadata rows in backup" }

        requireUnique(conversations.map { it.id }, "conversation")
        requireUnique(messages.map { it.conversationId + "\u0000" + it.id }, "message")
        requireUnique(legacyMessages.map { it.id }, "legacy message")
        requireUnique(memories.map { it.fact }, "memory")
        requireUnique(moods.map { it.rowId.toString() }, "mood")
        requireUnique(documents.map { it.name }, "document")
        requireUnique(annotations.map { it.documentName + "\u0000" + it.id }, "annotation")
        requireUnique(tombstones.map { it.kind + "\u0000" + it.value }, "tombstone")
        requireUnique(storageMeta.map { it.key }, "storage metadata row")

        val conversationIds = conversations.mapTo(HashSet()) { it.id }
        val documentNames = documents.mapTo(HashSet()) { it.name }
        require(messages.all { it.conversationId in conversationIds }) { "Backup contains a message without its conversation" }
        require(annotations.all { it.documentName in documentNames }) { "Backup contains an annotation without its document" }

        conversations.forEach(::validateConversation)
        messages.forEach(::validateMessage)
        legacyMessages.forEach(::validateLegacyMessage)
        memories.forEach(::validateMemory)
        moods.forEach(::validateMood)
        documents.forEach(::validateDocument)
        annotations.forEach(::validateAnnotation)
        tombstones.forEach(::validateTombstone)
        storageMeta.forEach(::validateStorageMeta)
        validateSettings(settings)
    }

    private fun requireUnique(keys: List<String>, label: String) {
        require(keys.toSet().size == keys.size) { "Backup contains duplicate $label rows" }
    }

    private fun validateConversation(row: ConversationEntity) {
        requireId(row.id, "conversation ID")
        require(row.position >= 0) { "Conversation position is invalid" }
        require(row.title.isNotBlank() && row.title.length <= 1024) { "Conversation title is invalid" }
        requireValidTime(row.createdAt, "conversation creation time")
        requireValidTime(row.updatedAt, "conversation update time")
        row.instructions?.let { require(it.length <= 16_384) { "Conversation instructions are too large" } }
    }

    private fun validateMessage(row: MessageEntity) {
        requireId(row.conversationId, "message conversation ID")
        requireId(row.id, "message ID")
        require(row.position >= 0) { "Message position is invalid" }
        require(row.role in setOf("user", "assistant", "system")) { "Message role is invalid" }
        requireValidTime(row.createdAt, "message creation time")
        validateSourcesJson(row.sourcesJson)
    }

    private fun validateLegacyMessage(row: LegacyMessageEntity) {
        requireId(row.id, "legacy message ID")
        require(row.position >= 0) { "Legacy message position is invalid" }
        require(row.role in setOf("user", "assistant", "system")) { "Legacy message role is invalid" }
        validateSourcesJson(row.sourcesJson)
    }

    private fun validateMemory(row: MemoryEntity) {
        require(row.fact.isNotBlank() && row.fact.length <= 4096) { "Memory is invalid" }
        require(row.position >= 0) { "Memory position is invalid" }
    }

    private fun validateMood(row: MoodEntity) {
        require(row.rowId > 0) { "Mood row ID is invalid" }
        require(row.position >= 0) { "Mood position is invalid" }
        requireValidTime(row.at, "mood time")
        require(row.mood in 1..5) { "Mood value is invalid" }
        require(row.note.length <= 4096) { "Mood note is too large" }
    }

    private fun validateDocument(row: DocumentEntity) {
        requireId(row.name, "document name")
        require(row.position >= 0) { "Document position is invalid" }
    }

    private fun validateAnnotation(row: AnnotationEntity) {
        requireId(row.documentName, "annotation document name")
        requireId(row.id, "annotation ID")
        require(row.position >= 0) { "Annotation position is invalid" }
        require(row.kind in setOf("highlight", "note", "text")) { "Annotation kind is invalid" }
        require(row.color in setOf("amber", "teal", "rose", "sky")) { "Annotation color is invalid" }
        row.page?.let { require(it > 0) { "Annotation page is invalid" } }
        listOfNotNull(row.x, row.y, row.width, row.height).forEach {
            require(it.isFinite() && it > -1_000_000f && it < 1_000_000f) { "Annotation coordinate is invalid" }
        }
        row.quote?.let { require(it.length <= 16_384) { "Annotation quote is too large" } }
        require(row.note.length <= 16_384) { "Annotation note is too large" }
        requireValidTime(row.createdAt, "annotation creation time")
    }

    private fun validateTombstone(row: TombstoneEntity) {
        require(row.kind in setOf(TombstoneKind.CONVERSATION, TombstoneKind.DOCUMENT, TombstoneKind.MEMORY)) { "Tombstone kind is invalid" }
        requireId(row.value, "tombstone value")
        require(row.position >= 0) { "Tombstone position is invalid" }
    }

    private fun validateStorageMeta(row: StorageMetaEntity) {
        requireId(row.key, "storage metadata key")
        require(row.value.length <= 4096) { "Storage metadata value is too large" }
    }

    private fun validateSettings(settings: NovaBackupSettings) {
        require(settings.serverUrl.isNotBlank() && settings.serverUrl.length <= 2048) { "Backup server URL is invalid" }
        require(settings.assistantName.isNotBlank() && settings.assistantName.length <= 128) { "Assistant name is invalid" }
        require(settings.selectedModel.isNotBlank() && settings.selectedModel.length <= 128) { "Selected model is invalid" }
        require(settings.tone in setOf("concise", "friendly", "formal")) { "Tone is invalid" }
        require(settings.focusMode.isNotBlank() && settings.focusMode.length <= 128) { "Focus mode is invalid" }
        require(settings.thinkingMode in setOf("fast", "deep")) { "Thinking mode is invalid" }
        require(settings.voiceEngine in setOf("auto", "local")) { "Voice engine is invalid" }
        require(settings.voiceName.isNotBlank() && settings.voiceName.length <= 128) { "Voice name is invalid" }
        require(settings.localServerUrl.length <= 2048) { "Local server URL is invalid" }
        require(settings.localServerModel.isNotBlank() && settings.localServerModel.length <= 128) { "Local server model is invalid" }
        require(settings.chatBubbleRadius in 4..28) { "Chat bubble radius is invalid" }
        require(settings.accentTint in setOf("teal", "ocean", "indigo", "amber", "rose", "slate")) { "Accent tint is invalid" }
        require(settings.bubbleTintStyle in setOf("soft", "solid", "outlined")) { "Bubble tint style is invalid" }
        require(settings.fontFamily in setOf("system", "inter", "serif", "mono")) { "Font family is invalid" }
    }

    private fun validateSourcesJson(raw: String) {
        require(raw.length <= 16_384) { "Message source metadata is too large" }
        val array = JSONArray(raw)
        require((0 until array.length()).all { array.get(it) is String }) { "Message sources must be strings" }
    }

    private fun requireId(value: String, label: String) {
        require(value.isNotBlank() && value.length <= 512) { "$label is invalid" }
    }

    private fun requireValidTime(value: Long, label: String) {
        require(value in 0..4_102_444_800_000L) { "$label is invalid" }
    }

    companion object {
        const val MAX_ROWS_PER_TABLE = 10_000
        const val MAX_MESSAGES = 100_000
    }
}

internal object NovaLocalBackupCodec {
    const val MAX_FILE_CHARS = 32 * 1024 * 1024
    private const val FORMAT = "nova-android-local-backup"
    private const val VERSION = 1

    fun encrypt(backup: NovaLocalBackup, passphrase: CharArray): String {
        backup.validate()
        val plaintext = encode(backup).toString()
        if (plaintext.length > MAX_FILE_CHARS) {
            throw BackupValidationException("Backup contents are too large for this version of Nova backup (${MAX_FILE_CHARS / 1024 / 1024} MiB limit).")
        }
        return NovaBackupCrypto.encrypt(plaintext, passphrase)
    }

    fun decrypt(payload: String, passphrase: CharArray): NovaLocalBackup {
        require(payload.length <= MAX_FILE_CHARS * 2) { "Backup file is too large" }
        if (!NovaBackupCrypto.isEncryptedBackup(payload)) {
            throw BackupValidationException("Nova backups must be encrypted with a passphrase.")
        }
        val plaintext = NovaBackupCrypto.decrypt(payload, passphrase) ?: throw BackupAuthenticationException()
        require(plaintext.length <= MAX_FILE_CHARS) { "Backup contents are too large" }
        val decoded = try {
            decode(JSONObject(plaintext))
        } catch (error: BackupValidationException) {
            throw error
        } catch (error: Exception) {
            throw BackupValidationException("Backup contents are malformed.")
        }
        try {
            decoded.validate()
        } catch (error: IllegalArgumentException) {
            throw BackupValidationException(error.message ?: "Backup contents are invalid.")
        }
        return decoded
    }

    private fun encode(backup: NovaLocalBackup): JSONObject = JSONObject()
        .put("format", FORMAT)
        .put("version", VERSION)
        .put("createdAtMillis", backup.createdAtMillis)
        .put("coverage", coverage())
        .put("settings", encodeSettings(backup.settings))
        .put("conversations", encodeArray(backup.conversations, ::encodeConversation))
        .put("messages", encodeArray(backup.messages, ::encodeMessage))
        .put("legacyMessages", encodeArray(backup.legacyMessages, ::encodeLegacyMessage))
        .put("memories", encodeArray(backup.memories, ::encodeMemory))
        .put("moods", encodeArray(backup.moods, ::encodeMood))
        .put("documents", encodeArray(backup.documents, ::encodeDocument))
        .put("annotations", encodeArray(backup.annotations, ::encodeAnnotation))
        .put("tombstones", encodeArray(backup.tombstones, ::encodeTombstone))
        .put("storageMeta", encodeArray(backup.storageMeta, ::encodeStorageMeta))

    private fun coverage(): JSONObject = JSONObject()
        .put("conversations_messages", "included_with_positions")
        .put("legacy_messages", "included")
        .put("memories_moods_documents_annotations", "included")
        .put("tombstones_storage_metadata", "included")
        .put("non_secret_settings", "included")
        .put("pin_hash", "excluded_access_control_not_portable")
        .put("sync_credentials", "excluded_never_in_backup")
        .put("cloud_sync_enabled", "restored_off_until_user_reenables")
        .put("downloaded_model_files", "excluded_redownloadable")
        .put("pdf_source_files", "excluded_extracted_text_and_annotations_included")
        .put("server_side_automation_and_cached_overview", "excluded_server_authoritative_or_derived")

    private fun decode(root: JSONObject): NovaLocalBackup {
        requireKeys(root, "format", "version", "createdAtMillis", "coverage", "settings", "conversations", "messages", "legacyMessages", "memories", "moods", "documents", "annotations", "tombstones", "storageMeta")
        require(root.requiredString("format") == FORMAT) { "Unsupported Nova backup format" }
        require(root.requiredInt("version") == VERSION) { "Unsupported Nova backup version" }
        validateCoverage(root.requiredObject("coverage"))
        return NovaLocalBackup(
            createdAtMillis = root.requiredLong("createdAtMillis"),
            settings = decodeSettings(root.requiredObject("settings")),
            conversations = decodeArray(root.requiredArray("conversations"), ::decodeConversation),
            messages = decodeArray(root.requiredArray("messages"), ::decodeMessage),
            legacyMessages = decodeArray(root.requiredArray("legacyMessages"), ::decodeLegacyMessage),
            memories = decodeArray(root.requiredArray("memories"), ::decodeMemory),
            moods = decodeArray(root.requiredArray("moods"), ::decodeMood),
            documents = decodeArray(root.requiredArray("documents"), ::decodeDocument),
            annotations = decodeArray(root.requiredArray("annotations"), ::decodeAnnotation),
            tombstones = decodeArray(root.requiredArray("tombstones"), ::decodeTombstone),
            storageMeta = decodeArray(root.requiredArray("storageMeta"), ::decodeStorageMeta),
        )
    }

    private fun validateCoverage(coverage: JSONObject) {
        val expected = coverage()
        requireKeys(coverage, *expected.keys().asSequence().toList().toTypedArray())
        for (key in expected.keys()) {
            require(coverage.requiredString(key) == expected.getString(key)) { "Backup coverage declaration is invalid" }
        }
    }

    private fun encodeSettings(value: NovaBackupSettings): JSONObject = JSONObject()
        .put("serverUrl", value.serverUrl)
        .put("assistantName", value.assistantName)
        .put("offlineMode", value.offlineMode)
        .put("cloudSyncEnabled", value.cloudSyncEnabled)
        .put("selectedModel", value.selectedModel)
        .put("tone", value.tone)
        .put("focusMode", value.focusMode)
        .put("speakReplies", value.speakReplies)
        .put("webSearch", value.webSearch)
        .put("thinkingMode", value.thinkingMode)
        .put("voiceEngine", value.voiceEngine)
        .put("voiceName", value.voiceName)
        .put("localServerUrl", value.localServerUrl)
        .put("localServerModel", value.localServerModel)
        .put("autoFallbackToLocal", value.autoFallbackToLocal)
        .put("chatBubbleRadius", value.chatBubbleRadius)
        .put("accentTint", value.accentTint)
        .put("bubbleTintStyle", value.bubbleTintStyle)
        .put("fontFamily", value.fontFamily)

    private fun decodeSettings(obj: JSONObject): NovaBackupSettings {
        requireKeys(obj, "serverUrl", "assistantName", "offlineMode", "cloudSyncEnabled", "selectedModel", "tone", "focusMode", "speakReplies", "webSearch", "thinkingMode", "voiceEngine", "voiceName", "localServerUrl", "localServerModel", "autoFallbackToLocal", "chatBubbleRadius", "accentTint", "bubbleTintStyle", "fontFamily")
        return NovaBackupSettings(
            serverUrl = obj.requiredString("serverUrl"),
            assistantName = obj.requiredString("assistantName"),
            offlineMode = obj.requiredBoolean("offlineMode"),
            cloudSyncEnabled = obj.requiredBoolean("cloudSyncEnabled"),
            selectedModel = obj.requiredString("selectedModel"),
            tone = obj.requiredString("tone"),
            focusMode = obj.requiredString("focusMode"),
            speakReplies = obj.requiredBoolean("speakReplies"),
            webSearch = obj.requiredBoolean("webSearch"),
            thinkingMode = obj.requiredString("thinkingMode"),
            voiceEngine = obj.requiredString("voiceEngine"),
            voiceName = obj.requiredString("voiceName"),
            localServerUrl = obj.requiredString("localServerUrl"),
            localServerModel = obj.requiredString("localServerModel"),
            autoFallbackToLocal = obj.requiredBoolean("autoFallbackToLocal"),
            chatBubbleRadius = obj.requiredInt("chatBubbleRadius"),
            accentTint = obj.requiredString("accentTint"),
            bubbleTintStyle = obj.requiredString("bubbleTintStyle"),
            fontFamily = obj.requiredString("fontFamily"),
        )
    }

    private fun encodeConversation(row: ConversationEntity): JSONObject = JSONObject()
        .put("id", row.id)
        .put("position", row.position)
        .put("title", row.title)
        .put("createdAt", row.createdAt)
        .put("updatedAt", row.updatedAt)
        .put("pinned", row.pinned)
        .putNullable("instructions", row.instructions)

    private fun decodeConversation(obj: JSONObject): ConversationEntity {
        requireKeys(obj, "id", "position", "title", "createdAt", "updatedAt", "pinned", "instructions")
        return ConversationEntity(
            id = obj.requiredString("id"),
            position = obj.requiredInt("position"),
            title = obj.requiredString("title"),
            createdAt = obj.requiredLong("createdAt"),
            updatedAt = obj.requiredLong("updatedAt"),
            pinned = obj.requiredBoolean("pinned"),
            instructions = obj.nullableString("instructions"),
        )
    }

    private fun encodeMessage(row: MessageEntity): JSONObject = JSONObject()
        .put("conversationId", row.conversationId)
        .put("id", row.id)
        .put("position", row.position)
        .put("role", row.role)
        .put("text", row.text)
        .put("sourcesJson", row.sourcesJson)
        .put("isError", row.isError)
        .put("createdAt", row.createdAt)
        .putNullable("imageDataUrl", row.imageDataUrl)

    private fun decodeMessage(obj: JSONObject): MessageEntity {
        requireKeys(obj, "conversationId", "id", "position", "role", "text", "sourcesJson", "isError", "createdAt", "imageDataUrl")
        return MessageEntity(
            conversationId = obj.requiredString("conversationId"),
            id = obj.requiredString("id"),
            position = obj.requiredInt("position"),
            role = obj.requiredString("role"),
            text = obj.requiredString("text"),
            sourcesJson = obj.requiredString("sourcesJson"),
            isError = obj.requiredBoolean("isError"),
            createdAt = obj.requiredLong("createdAt"),
            imageDataUrl = obj.nullableString("imageDataUrl"),
        )
    }

    private fun encodeLegacyMessage(row: LegacyMessageEntity): JSONObject = JSONObject()
        .put("id", row.id)
        .put("position", row.position)
        .put("role", row.role)
        .put("text", row.text)
        .put("sourcesJson", row.sourcesJson)
        .put("isError", row.isError)

    private fun decodeLegacyMessage(obj: JSONObject): LegacyMessageEntity {
        requireKeys(obj, "id", "position", "role", "text", "sourcesJson", "isError")
        return LegacyMessageEntity(
            id = obj.requiredString("id"),
            position = obj.requiredInt("position"),
            role = obj.requiredString("role"),
            text = obj.requiredString("text"),
            sourcesJson = obj.requiredString("sourcesJson"),
            isError = obj.requiredBoolean("isError"),
        )
    }

    private fun encodeMemory(row: MemoryEntity): JSONObject = JSONObject()
        .put("fact", row.fact)
        .put("position", row.position)

    private fun decodeMemory(obj: JSONObject): MemoryEntity {
        requireKeys(obj, "fact", "position")
        return MemoryEntity(obj.requiredString("fact"), obj.requiredInt("position"))
    }

    private fun encodeMood(row: MoodEntity): JSONObject = JSONObject()
        .put("rowId", row.rowId)
        .put("position", row.position)
        .put("at", row.at)
        .put("mood", row.mood)
        .put("note", row.note)

    private fun decodeMood(obj: JSONObject): MoodEntity {
        requireKeys(obj, "rowId", "position", "at", "mood", "note")
        return MoodEntity(
            rowId = obj.requiredLong("rowId"),
            position = obj.requiredInt("position"),
            at = obj.requiredLong("at"),
            mood = obj.requiredInt("mood"),
            note = obj.requiredString("note"),
        )
    }

    private fun encodeDocument(row: DocumentEntity): JSONObject = JSONObject()
        .put("name", row.name)
        .put("position", row.position)
        .put("content", row.content)

    private fun decodeDocument(obj: JSONObject): DocumentEntity {
        requireKeys(obj, "name", "position", "content")
        return DocumentEntity(obj.requiredString("name"), obj.requiredInt("position"), obj.requiredString("content"))
    }

    private fun encodeAnnotation(row: AnnotationEntity): JSONObject = JSONObject()
        .put("documentName", row.documentName)
        .put("id", row.id)
        .put("position", row.position)
        .put("kind", row.kind)
        .put("color", row.color)
        .putNullable("page", row.page)
        .putNullable("x", row.x?.toDouble())
        .putNullable("y", row.y?.toDouble())
        .putNullable("width", row.width?.toDouble())
        .putNullable("height", row.height?.toDouble())
        .putNullable("quote", row.quote)
        .put("note", row.note)
        .put("createdAt", row.createdAt)

    private fun decodeAnnotation(obj: JSONObject): AnnotationEntity {
        requireKeys(obj, "documentName", "id", "position", "kind", "color", "page", "x", "y", "width", "height", "quote", "note", "createdAt")
        return AnnotationEntity(
            documentName = obj.requiredString("documentName"),
            id = obj.requiredString("id"),
            position = obj.requiredInt("position"),
            kind = obj.requiredString("kind"),
            color = obj.requiredString("color"),
            page = obj.nullableInt("page"),
            x = obj.nullableFloat("x"),
            y = obj.nullableFloat("y"),
            width = obj.nullableFloat("width"),
            height = obj.nullableFloat("height"),
            quote = obj.nullableString("quote"),
            note = obj.requiredString("note"),
            createdAt = obj.requiredLong("createdAt"),
        )
    }

    private fun encodeTombstone(row: TombstoneEntity): JSONObject = JSONObject()
        .put("kind", row.kind)
        .put("value", row.value)
        .put("position", row.position)

    private fun decodeTombstone(obj: JSONObject): TombstoneEntity {
        requireKeys(obj, "kind", "value", "position")
        return TombstoneEntity(obj.requiredString("kind"), obj.requiredString("value"), obj.requiredInt("position"))
    }

    private fun encodeStorageMeta(row: StorageMetaEntity): JSONObject = JSONObject()
        .put("key", row.key)
        .put("value", row.value)

    private fun decodeStorageMeta(obj: JSONObject): StorageMetaEntity {
        requireKeys(obj, "key", "value")
        return StorageMetaEntity(obj.requiredString("key"), obj.requiredString("value"))
    }

    private fun <T> encodeArray(rows: List<T>, encode: (T) -> JSONObject): JSONArray {
        val array = JSONArray()
        rows.forEach { array.put(encode(it)) }
        return array
    }

    private fun <T> decodeArray(array: JSONArray, decode: (JSONObject) -> T): List<T> =
        (0 until array.length()).map { index ->
            val value = array.get(index)
            require(value is JSONObject) { "Backup array entry is malformed" }
            decode(value)
        }

    private fun JSONObject.putNullable(key: String, value: Any?): JSONObject = put(key, value ?: JSONObject.NULL)

    private fun requireKeys(obj: JSONObject, vararg keys: String) {
        val expected = keys.toSet()
        val actual = obj.keys().asSequence().toSet()
        require(actual == expected) { "Backup object has unexpected or missing fields" }
    }

    private fun JSONObject.requiredObject(key: String): JSONObject {
        val value = get(key)
        require(value is JSONObject) { "Backup field $key is malformed" }
        return value
    }

    private fun JSONObject.requiredArray(key: String): JSONArray {
        val value = get(key)
        require(value is JSONArray) { "Backup field $key is malformed" }
        return value
    }

    private fun JSONObject.requiredString(key: String): String {
        val value = get(key)
        require(value is String) { "Backup field $key is malformed" }
        return value
    }

    private fun JSONObject.requiredBoolean(key: String): Boolean {
        val value = get(key)
        require(value is Boolean) { "Backup field $key is malformed" }
        return value
    }

    private fun JSONObject.requiredInt(key: String): Int {
        val value = get(key)
        require(value is Int || value is Long) { "Backup field $key is malformed" }
        val long = value.toLong()
        require(long in Int.MIN_VALUE..Int.MAX_VALUE) { "Backup field $key is out of range" }
        return long.toInt()
    }

    private fun JSONObject.requiredLong(key: String): Long {
        val value = get(key)
        require(value is Int || value is Long) { "Backup field $key is malformed" }
        return value.toLong()
    }

    private fun JSONObject.nullableString(key: String): String? {
        if (isNull(key)) return null
        return requiredString(key)
    }

    private fun JSONObject.nullableInt(key: String): Int? {
        if (isNull(key)) return null
        return requiredInt(key)
    }

    private fun JSONObject.nullableFloat(key: String): Float? {
        if (isNull(key)) return null
        val value = get(key)
        require(value is Number) { "Backup field $key is malformed" }
        return value.toFloat()
    }
}
