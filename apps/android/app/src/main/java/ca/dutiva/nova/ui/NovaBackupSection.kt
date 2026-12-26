package ca.dutiva.nova.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Button
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import ca.dutiva.nova.data.NovaRepository
import ca.dutiva.nova.data.backup.BackupAuthenticationException
import ca.dutiva.nova.data.backup.BackupValidationException
import ca.dutiva.nova.data.backup.NovaBackupRepository
import ca.dutiva.nova.data.backup.NovaBackupRestoreConflictException
import ca.dutiva.nova.data.backup.NovaLocalBackupCodec
import java.io.ByteArrayOutputStream
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
internal fun NovaBackupSection(
    repository: NovaRepository,
    onRestored: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val backupRepository = remember(repository) { NovaBackupRepository(repository) }

    var exportPassphrase by remember { mutableStateOf("") }
    var repeatPassphrase by remember { mutableStateOf("") }
    var restorePassphrase by remember { mutableStateOf("") }
    var pendingExportPassphrase by remember { mutableStateOf<CharArray?>(null) }
    var pendingRestorePassphrase by remember { mutableStateOf<CharArray?>(null) }
    var busyAction by remember { mutableStateOf<String?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    val createFile = rememberLauncherForActivityResult(ActivityResultContracts.CreateDocument("application/json")) { uri: Uri? ->
        val secret = pendingExportPassphrase
        pendingExportPassphrase = null
        if (uri == null || secret == null) {
            secret?.fill('\u0000')
            busyAction = null
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try {
                val encrypted = withContext(Dispatchers.Default) {
                    val backup = backupRepository.collect()
                    NovaLocalBackupCodec.encrypt(backup, secret)
                }
                withContext(Dispatchers.IO) {
                    requireNotNull(context.contentResolver.openOutputStream(uri, "wt")).use { output ->
                        output.write(encrypted.toByteArray(Charsets.US_ASCII))
                    }
                }
                message = "Encrypted backup saved."
                error = null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (invalid: BackupValidationException) {
                error = invalid.message ?: "Backup contents are invalid."
                message = null
            } catch (_: Exception) {
                error = "Could not save the backup file."
                message = null
            } finally {
                secret.fill('\u0000')
                busyAction = null
            }
        }
    }

    val openFile = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        val secret = pendingRestorePassphrase
        pendingRestorePassphrase = null
        if (uri == null || secret == null) {
            secret?.fill('\u0000')
            busyAction = null
            return@rememberLauncherForActivityResult
        }
        scope.launch {
            try {
                val backup = withContext(Dispatchers.IO) {
                    val encrypted = requireNotNull(context.contentResolver.openInputStream(uri)).use { input ->
                        val output = ByteArrayOutputStream()
                        val buffer = ByteArray(8192)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            require(output.size() + count <= NovaLocalBackupCodec.MAX_FILE_CHARS * 2) {
                                "Backup file is too large"
                            }
                            output.write(buffer, 0, count)
                        }
                        output.toString(Charsets.US_ASCII.name())
                    }
                    NovaLocalBackupCodec.decrypt(encrypted, secret)
                }
                val summary = backupRepository.restore(backup)
                onRestored()
                val added = pluralCount(summary.restoredRows, "row added", "rows added")
                val kept = pluralCount(summary.existingRowsKept, "existing row kept", "existing rows kept")
                message = "Backup restored: $added, $kept."
                error = null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (conflict: NovaBackupRestoreConflictException) {
                error = conflict.message
                message = null
            } catch (_: BackupAuthenticationException) {
                error = "Wrong backup passphrase or corrupt backup file."
                message = null
            } catch (invalid: BackupValidationException) {
                error = invalid.message ?: "Backup file is invalid."
                message = null
            } catch (_: Exception) {
                error = "Could not restore the backup file."
                message = null
            } finally {
                secret.fill('\u0000')
                busyAction = null
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Encrypted backup", style = MaterialTheme.typography.titleMedium)
        Text(
            "Save a passphrase-encrypted copy of chats, memories, wellbeing entries, documents, annotations, deletion tombstones and non-secret settings. PIN hashes, sync credentials, downloaded models and original PDF files are excluded; cloud sync stays off until you explicitly re-enable it.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedTextField(
            value = exportPassphrase,
            onValueChange = { exportPassphrase = it },
            label = { Text("Backup passphrase (12+ characters)") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        OutlinedTextField(
            value = repeatPassphrase,
            onValueChange = { repeatPassphrase = it },
            label = { Text("Repeat backup passphrase") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        Button(
            onClick = {
                error = null
                message = null
                when {
                    exportPassphrase.length < 12 -> error = "Use at least 12 characters for the backup passphrase."
                    exportPassphrase != repeatPassphrase -> error = "Backup passphrases do not match."
                    else -> {
                        pendingExportPassphrase = exportPassphrase.toCharArray()
                        exportPassphrase = ""
                        repeatPassphrase = ""
                        busyAction = "export"
                        val date = SimpleDateFormat("yyyy-MM-dd", Locale.US).format(Date())
                        runCatching { createFile.launch("nova-backup-$date.json") }
                            .onFailure {
                                pendingExportPassphrase?.fill('\u0000')
                                pendingExportPassphrase = null
                                busyAction = null
                                error = "Could not open the document picker."
                            }
                    }
                }
            },
            enabled = busyAction == null,
            modifier = Modifier.fillMaxWidth(),
        ) { Text(if (busyAction == "export") "Preparing encrypted backup…" else "Create encrypted backup") }

        OutlinedTextField(
            value = restorePassphrase,
            onValueChange = { restorePassphrase = it },
            label = { Text("Passphrase for backup to restore") },
            modifier = Modifier.fillMaxWidth(),
            singleLine = true,
            visualTransformation = PasswordVisualTransformation(),
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
        )
        OutlinedButton(
            onClick = {
                error = null
                message = null
                if (restorePassphrase.isEmpty()) {
                    error = "Enter the backup passphrase before opening a backup."
                } else {
                    pendingRestorePassphrase = restorePassphrase.toCharArray()
                    restorePassphrase = ""
                    busyAction = "restore"
                    openFile.launch(arrayOf("application/json", "text/plain", "application/octet-stream"))
                }
            },
            enabled = busyAction == null,
            modifier = Modifier.fillMaxWidth(),
        ) { Text(if (busyAction == "restore") "Restoring backup…" else "Open backup to restore") }
        if (busyAction != null) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        }
        Text(
            "Restore is non-destructive: missing rows are added, identical rows are kept, and a conflicting row refuses the whole database restore. Records deleted after the backup was created can return when restored on a fresh install.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        message?.let { Text(it, color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.bodySmall) }
        error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodySmall) }
    }
}

private fun pluralCount(count: Int, singular: String, plural: String): String =
    "$count ${if (count == 1) singular else plural}"
