package ca.dutiva.nova.ui

import android.app.Activity
import android.content.Intent
import android.graphics.BitmapFactory
import android.os.Bundle
import android.speech.RecognizerIntent
import android.speech.tts.TextToSpeech
import android.speech.tts.UtteranceProgressListener
import android.util.Base64
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AutoAwesome
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.DeleteOutline
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.LocationOn
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.MicOff
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Refresh
import androidx.compose.material.icons.filled.VolumeUp
import androidx.compose.material.icons.filled.WbSunny
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.draw.scale
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import ca.dutiva.nova.data.AgentOverview
import ca.dutiva.nova.data.NovaConversation
import ca.dutiva.nova.data.NovaMood
import ca.dutiva.nova.data.NovaNotificationItem
import ca.dutiva.nova.data.NovaReminder
import ca.dutiva.nova.data.NovaRepository
import ca.dutiva.nova.data.NovaRoutine
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date
import java.util.Locale

fun decodeDataUrlBitmap(dataUrl: String): ImageBitmap? {
    return runCatching {
        val base64Part = dataUrl.substringAfter(",", dataUrl)
        val bytes = Base64.decode(base64Part, Base64.DEFAULT)
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
    }.getOrNull()
}

private fun formatShortDateTime(ms: Long): String {
    if (ms <= 0L) return ""
    return SimpleDateFormat("MMM d, h:mm a", Locale.getDefault()).format(Date(ms))
}

@Composable
fun AutomationTab(
    repo: NovaRepository,
    onOpenInChat: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var selectedTab by remember { mutableIntStateOf(0) }
    val reminders = remember { mutableStateListOf<NovaReminder>() }
    val routines = remember { mutableStateListOf<NovaRoutine>() }
    val notifications = remember { mutableStateListOf<NovaNotificationItem>() }
    var locationName by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(true) }
    var offlineCache by remember { mutableStateOf(false) }
    var runningBriefing by remember { mutableStateOf(false) }
    var latestBriefing by remember { mutableStateOf<String?>(null) }
    var errorMsg by remember { mutableStateOf<String?>(null) }

    // Location dialog state
    var editingLocation by remember { mutableStateOf(false) }
    var locationDraft by remember { mutableStateOf("") }

    // Reminder form & edit state
    var remText by remember { mutableStateOf("") }
    var remDelayHours by remember { mutableIntStateOf(1) }
    var editingRem by remember { mutableStateOf<NovaReminder?>(null) }
    var editRemText by remember { mutableStateOf("") }
    var editRemShiftHours by remember { mutableIntStateOf(0) }

    // Routine form & edit state
    var rtnPrompt by remember { mutableStateOf("") }
    var rtnTime by remember { mutableStateOf("08:00") }
    var rtnRepeat by remember { mutableStateOf("daily") }
    var editingRtn by remember { mutableStateOf<NovaRoutine?>(null) }
    var editRtnPrompt by remember { mutableStateOf("") }
    var editRtnTime by remember { mutableStateOf("08:00") }
    var editRtnRepeat by remember { mutableStateOf("daily") }

    fun saveCache() {
        repo.saveCachedOverview(
            AgentOverview(
                reminders = reminders.toList(),
                routines = routines.toList(),
                notifications = notifications.toList(),
                locationName = locationName,
            )
        )
    }

    fun refresh() {
        scope.launch {
            loading = true
            errorMsg = null
            var hadCache = false
            repo.loadCachedOverview()?.let { cached ->
                hadCache = true
                reminders.clear(); reminders.addAll(cached.reminders)
                routines.clear(); routines.addAll(cached.routines)
                notifications.clear(); notifications.addAll(cached.notifications)
                locationName = cached.locationName
            }
            val overview = repo.fetchAgentOverview()
            if (overview != null) {
                reminders.clear(); reminders.addAll(overview.reminders)
                routines.clear(); routines.addAll(overview.routines)
                notifications.clear(); notifications.addAll(overview.notifications)
                locationName = overview.locationName
                offlineCache = false
            } else if (hadCache) {
                offlineCache = true
            } else {
                errorMsg = "Could not reach Nova server."
            }
            loading = false
        }
    }

    LaunchedEffect(Unit) { refresh() }

    Column(modifier = Modifier.fillMaxSize()) {
        // Morning Briefing card
        Card(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
        ) {
            Column(modifier = Modifier.fillMaxWidth().padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Icon(
                        Icons.Default.WbSunny,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.onPrimaryContainer,
                    )
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            "Morning Briefing",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onPrimaryContainer,
                        )
                        Text(
                            text = if (locationName != null) "Weather for $locationName + today's reminders"
                            else "Weather, reminders & daily focus",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.8f),
                        )
                    }
                    Button(
                        enabled = !runningBriefing,
                        onClick = {
                            scope.launch {
                                runningBriefing = true
                                errorMsg = null
                                val res = repo.runMorningBriefing()
                                if (res != null) {
                                    latestBriefing = res.first
                                    notifications.add(0, res.second)
                                    saveCache()
                                    selectedTab = 2
                                } else {
                                    errorMsg = "Could not generate morning briefing."
                                }
                                runningBriefing = false
                            }
                        },
                    ) {
                        if (runningBriefing) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(16.dp),
                                strokeWidth = 2.dp,
                                color = MaterialTheme.colorScheme.onPrimary,
                            )
                        } else {
                            Text("Run")
                        }
                    }
                }
                Row(
                    modifier = Modifier.clickable {
                        locationDraft = locationName ?: ""
                        editingLocation = true
                    },
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                ) {
                    Icon(
                        Icons.Default.LocationOn,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp),
                        tint = MaterialTheme.colorScheme.onPrimaryContainer,
                    )
                    Text(
                        text = if (locationName != null) "$locationName · Change city" else "Set city for live weather",
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onPrimaryContainer,
                    )
                }
            }
        }

        if (offlineCache) {
            Text(
                text = "Offline — showing cached reminders, routines, and inbox items.",
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 2.dp),
            )
        }

        if (latestBriefing != null) {
            Card(
                modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 4.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
            ) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("Latest Briefing", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.primary)
                        TextButton(onClick = {
                            onOpenInChat("Give me a follow-up on my morning briefing.")
                        }) { Text("Discuss") }
                    }
                    Text(latestBriefing ?: "", style = MaterialTheme.typography.bodySmall)
                }
            }
        }

        if (errorMsg != null) {
            Text(
                text = errorMsg ?: "",
                color = MaterialTheme.colorScheme.error,
                style = MaterialTheme.typography.bodySmall,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
        }

        TabRow(selectedTabIndex = selectedTab) {
            Tab(selected = selectedTab == 0, onClick = { selectedTab = 0 }, text = {
                Text("Reminders (${reminders.count { !it.done }})")
            })
            Tab(selected = selectedTab == 1, onClick = { selectedTab = 1 }, text = {
                Text("Routines (${routines.count { it.enabled }})")
            })
            Tab(selected = selectedTab == 2, onClick = { selectedTab = 2 }, text = {
                Text("Inbox (${notifications.size})")
            })
        }

        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth(),
            contentPadding = PaddingValues(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (loading) {
                item {
                    Box(modifier = Modifier.fillMaxWidth().padding(20.dp), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator()
                    }
                }
            } else if (selectedTab == 0) {
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = remText,
                                onValueChange = { remText = it },
                                label = { Text("New reminder") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf(1 to "+1h", 3 to "+3h", 24 to "Tomorrow").forEach { (hrs, label) ->
                                    FilterChip(
                                        selected = remDelayHours == hrs,
                                        onClick = { remDelayHours = hrs },
                                        label = { Text(label) },
                                    )
                                }
                            }
                            Button(
                                modifier = Modifier.fillMaxWidth(),
                                enabled = remText.isNotBlank(),
                                onClick = {
                                    val txt = remText.trim()
                                    val due = System.currentTimeMillis() + remDelayHours * 3_600_000L
                                    remText = ""
                                    scope.launch {
                                        val created = repo.createReminder(txt, due)
                                        if (created != null) {
                                            reminders.add(created)
                                            reminders.sortBy { it.dueAt }
                                            saveCache()
                                        }
                                    }
                                },
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Add reminder")
                            }
                        }
                    }
                }
                if (reminders.isEmpty()) {
                    item {
                        Text(
                            "No reminders yet.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    items(reminders, key = { it.id }) { rem ->
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Checkbox(
                                    checked = rem.done,
                                    onCheckedChange = { checked ->
                                        scope.launch {
                                            val updated = repo.toggleReminder(rem.id, checked)
                                            if (updated != null) {
                                                val idx = reminders.indexOfFirst { it.id == rem.id }
                                                if (idx >= 0) reminders[idx] = updated
                                                saveCache()
                                            }
                                        }
                                    },
                                )
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(
                                        rem.text,
                                        style = MaterialTheme.typography.bodyMedium,
                                        textDecoration = if (rem.done) TextDecoration.LineThrough else TextDecoration.None,
                                    )
                                    Text(
                                        formatShortDateTime(rem.dueAt),
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                IconButton(onClick = {
                                    editingRem = rem
                                    editRemText = rem.text
                                    editRemShiftHours = 0
                                }) {
                                    Icon(Icons.Default.Edit, contentDescription = "Edit")
                                }
                                IconButton(onClick = {
                                    scope.launch {
                                        if (repo.deleteReminder(rem.id)) {
                                            reminders.removeAll { it.id == rem.id }
                                            saveCache()
                                        }
                                    }
                                }) {
                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                                }
                            }
                        }
                    }
                }
            } else if (selectedTab == 1) {
                item {
                    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                        Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            OutlinedTextField(
                                value = rtnPrompt,
                                onValueChange = { rtnPrompt = it },
                                label = { Text("Routine prompt") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                            )
                            OutlinedTextField(
                                value = rtnTime,
                                onValueChange = { rtnTime = it },
                                label = { Text("Time (HH:MM)") },
                                modifier = Modifier.fillMaxWidth(),
                                singleLine = true,
                            )
                            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                listOf("daily", "weekdays", "weekly", "once").forEach { rep ->
                                    FilterChip(
                                        selected = rtnRepeat == rep,
                                        onClick = { rtnRepeat = rep },
                                        label = { Text(rep.replaceFirstChar { it.uppercase() }) },
                                    )
                                }
                            }
                            Button(
                                modifier = Modifier.fillMaxWidth(),
                                enabled = rtnPrompt.isNotBlank(),
                                onClick = {
                                    val p = rtnPrompt.trim()
                                    val t = rtnTime.trim().ifBlank { "08:00" }
                                    val rep = rtnRepeat
                                    rtnPrompt = ""
                                    scope.launch {
                                        val created = repo.createRoutine(p, t, rep)
                                        if (created != null) {
                                            routines.add(created)
                                            saveCache()
                                        }
                                    }
                                },
                            ) {
                                Icon(Icons.Default.Add, contentDescription = null)
                                Spacer(Modifier.width(6.dp))
                                Text("Create routine")
                            }
                        }
                    }
                }
                if (routines.isEmpty()) {
                    item {
                        Text(
                            "No scheduled routines yet.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    items(routines, key = { it.id }) { rtn ->
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                            Row(
                                modifier = Modifier.fillMaxWidth().padding(12.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Column(modifier = Modifier.weight(1f)) {
                                    Text(rtn.prompt, style = MaterialTheme.typography.bodyMedium)
                                    Text(
                                        "${rtn.timeHHMM} · ${rtn.repeat} · Next ${formatShortDateTime(rtn.nextRunAt)}",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Switch(
                                    checked = rtn.enabled,
                                    onCheckedChange = { enabled ->
                                        scope.launch {
                                            val updated = repo.toggleRoutine(rtn.id, enabled)
                                            if (updated != null) {
                                                val idx = routines.indexOfFirst { it.id == rtn.id }
                                                if (idx >= 0) routines[idx] = updated
                                                saveCache()
                                            }
                                        }
                                    },
                                )
                                IconButton(onClick = {
                                    editingRtn = rtn
                                    editRtnPrompt = rtn.prompt
                                    editRtnTime = rtn.timeHHMM
                                    editRtnRepeat = rtn.repeat
                                }) {
                                    Icon(Icons.Default.Edit, contentDescription = "Edit")
                                }
                                IconButton(onClick = {
                                    scope.launch {
                                        if (repo.deleteRoutine(rtn.id)) {
                                            routines.removeAll { it.id == rtn.id }
                                            saveCache()
                                        }
                                    }
                                }) {
                                    Icon(Icons.Default.DeleteOutline, contentDescription = "Delete")
                                }
                            }
                        }
                    }
                }
            } else {
                item {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.End,
                    ) {
                        TextButton(onClick = { refresh() }) {
                            Icon(Icons.Default.Refresh, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text("Refresh")
                        }
                    }
                }
                if (notifications.isEmpty()) {
                    item {
                        Text(
                            "Your inbox is empty. Fired reminders, routines, and Morning Briefings appear here.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    items(notifications, key = { it.id }) { ntf ->
                        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
                            Column(modifier = Modifier.fillMaxWidth().padding(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                Row(
                                    modifier = Modifier.fillMaxWidth(),
                                    horizontalArrangement = Arrangement.SpaceBetween,
                                ) {
                                    Text(
                                        ntf.kind.uppercase(),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.primary,
                                        fontWeight = FontWeight.Bold,
                                    )
                                    Text(
                                        formatShortDateTime(ntf.at),
                                        style = MaterialTheme.typography.labelSmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                                Text(ntf.title, style = MaterialTheme.typography.titleSmall)
                                Text(ntf.body, style = MaterialTheme.typography.bodySmall)
                            }
                        }
                    }
                }
            }
        }
    }

    if (editingLocation) {
        AlertDialog(
            onDismissRequest = { editingLocation = false },
            title = { Text("Briefing city") },
            text = {
                OutlinedTextField(
                    value = locationDraft,
                    onValueChange = { locationDraft = it },
                    label = { Text("City (e.g. Toronto, Tokyo)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                )
            },
            confirmButton = {
                Button(
                    enabled = locationDraft.isNotBlank(),
                    onClick = {
                        val city = locationDraft.trim()
                        editingLocation = false
                        scope.launch {
                            val resolved = repo.setLocation(city)
                            if (resolved != null) {
                                locationName = resolved
                                saveCache()
                            } else {
                                errorMsg = "Could not find city \"$city\"."
                            }
                        }
                    },
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { editingLocation = false }) { Text("Cancel") }
            },
        )
    }

    editingRem?.let { rem ->
        AlertDialog(
            onDismissRequest = { editingRem = null },
            title = { Text("Edit reminder") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = editRemText,
                        onValueChange = { editRemText = it },
                        label = { Text("Reminder") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Text(
                        "Current: ${formatShortDateTime(rem.dueAt)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf(0 to "Keep", 1 to "+1h", 3 to "+3h", 24 to "+1d").forEach { (hrs, label) ->
                            FilterChip(
                                selected = editRemShiftHours == hrs,
                                onClick = { editRemShiftHours = hrs },
                                label = { Text(label) },
                            )
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = editRemText.isNotBlank(),
                    onClick = {
                        val newText = editRemText.trim()
                        val newDue = if (editRemShiftHours > 0) {
                            System.currentTimeMillis() + editRemShiftHours * 3_600_000L
                        } else rem.dueAt
                        editingRem = null
                        scope.launch {
                            val updated = repo.updateReminder(rem.id, text = newText, dueAt = newDue)
                            if (updated != null) {
                                val idx = reminders.indexOfFirst { it.id == rem.id }
                                if (idx >= 0) reminders[idx] = updated
                                reminders.sortBy { it.dueAt }
                                saveCache()
                            }
                        }
                    },
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { editingRem = null }) { Text("Cancel") }
            },
        )
    }

    editingRtn?.let { rtn ->
        AlertDialog(
            onDismissRequest = { editingRtn = null },
            title = { Text("Edit routine") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = editRtnPrompt,
                        onValueChange = { editRtnPrompt = it },
                        label = { Text("Prompt") },
                        modifier = Modifier.fillMaxWidth(),
                    )
                    OutlinedTextField(
                        value = editRtnTime,
                        onValueChange = { editRtnTime = it },
                        label = { Text("Time (HH:MM)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        listOf("daily", "weekdays", "weekly", "once").forEach { rep ->
                            FilterChip(
                                selected = editRtnRepeat == rep,
                                onClick = { editRtnRepeat = rep },
                                label = { Text(rep.replaceFirstChar { it.uppercase() }) },
                            )
                        }
                    }
                }
            },
            confirmButton = {
                Button(
                    enabled = editRtnPrompt.isNotBlank(),
                    onClick = {
                        val p = editRtnPrompt.trim()
                        val t = editRtnTime.trim().ifBlank { rtn.timeHHMM }
                        val rep = editRtnRepeat
                        editingRtn = null
                        scope.launch {
                            val updated = repo.updateRoutine(rtn.id, prompt = p, timeHHMM = t, repeat = rep)
                            if (updated != null) {
                                val idx = routines.indexOfFirst { it.id == rtn.id }
                                if (idx >= 0) routines[idx] = updated
                                saveCache()
                            }
                        }
                    },
                ) { Text("Save") }
            },
            dismissButton = {
                TextButton(onClick = { editingRtn = null }) { Text("Cancel") }
            },
        )
    }
}

private data class NativeMediaItem(
    val id: String,
    val conversationId: String,
    val conversationTitle: String,
    val imageDataUrl: String,
    val caption: String,
    val createdAt: Long,
    val generated: Boolean,
)

@Composable
fun MediaGalleryTab(
    conversations: List<NovaConversation>,
    onOpenConversation: (String) -> Unit,
) {
    var filter by remember { mutableStateOf("all") }
    var selected by remember { mutableStateOf<NativeMediaItem?>(null) }

    val items = remember(conversations) {
        conversations.flatMap { c ->
            c.messages.mapNotNull { m ->
                val img = m.imageDataUrl ?: return@mapNotNull null
                NativeMediaItem(
                    id = "${c.id}:${m.id}",
                    conversationId = c.id,
                    conversationTitle = c.title,
                    imageDataUrl = img,
                    caption = m.text.ifBlank { if (m.role == "assistant") "Generated by Nova" else "Shared image" },
                    createdAt = m.createdAt,
                    generated = m.role == "assistant",
                )
            }
        }.sortedByDescending { it.createdAt }
    }

    val filtered = remember(items, filter) {
        when (filter) {
            "generated" -> items.filter { it.generated }
            "shared" -> items.filter { !it.generated }
            else -> items
        }
    }

    Column(modifier = Modifier.fillMaxSize().padding(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            FilterChip(selected = filter == "all", onClick = { filter = "all" }, label = { Text("All (${items.size})") })
            FilterChip(
                selected = filter == "generated",
                onClick = { filter = "generated" },
                label = { Text("Generated (${items.count { it.generated }})") },
            )
            FilterChip(
                selected = filter == "shared",
                onClick = { filter = "shared" },
                label = { Text("Shared (${items.count { !it.generated }})") },
            )
        }

        if (filtered.isEmpty()) {
            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    "No images yet. Shared photos and Nova-generated images appear here.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Fixed(2),
                verticalArrangement = Arrangement.spacedBy(10.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                items(filtered, key = { it.id }) { item ->
                    val bmp = remember(item.imageDataUrl) { decodeDataUrlBitmap(item.imageDataUrl) }
                    Card(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(1f)
                            .clickable { selected = item },
                        shape = RoundedCornerShape(16.dp),
                    ) {
                        Box(modifier = Modifier.fillMaxSize()) {
                            if (bmp != null) {
                                Image(
                                    bitmap = bmp,
                                    contentDescription = item.caption,
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize(),
                                )
                            } else {
                                Box(
                                    modifier = Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surfaceVariant),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Icon(Icons.Default.AutoAwesome, contentDescription = null)
                                }
                            }
                            Box(
                                modifier = Modifier
                                    .align(Alignment.BottomStart)
                                    .fillMaxWidth()
                                    .background(Color.Black.copy(alpha = 0.55f))
                                    .padding(horizontal = 8.dp, vertical = 6.dp)
                            ) {
                                Text(
                                    item.conversationTitle,
                                    color = Color.White,
                                    style = MaterialTheme.typography.labelSmall,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    selected?.let { item ->
        val bmp = remember(item.imageDataUrl) { decodeDataUrlBitmap(item.imageDataUrl) }
        Dialog(onDismissRequest = { selected = null }) {
            Card(shape = RoundedCornerShape(20.dp)) {
                Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (bmp != null) {
                        Image(
                            bitmap = bmp,
                            contentDescription = item.caption,
                            contentScale = ContentScale.Fit,
                            modifier = Modifier.fillMaxWidth().height(260.dp).clip(RoundedCornerShape(12.dp)),
                        )
                    }
                    Text(item.caption, style = MaterialTheme.typography.bodyMedium, maxLines = 3, overflow = TextOverflow.Ellipsis)
                    Text(
                        "${if (item.generated) "Generated by Nova" else "Shared"} · ${item.conversationTitle}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                        TextButton(onClick = { selected = null }) { Text("Close") }
                        Button(onClick = {
                            val cid = item.conversationId
                            selected = null
                            onOpenConversation(cid)
                        }) { Text("Open in chat") }
                    }
                }
            }
        }
    }
}

@Composable
fun VoiceModeDialog(
    assistantName: String,
    repo: NovaRepository,
    speechPlayer: NovaSpeechPlayer,
    systemInstruction: String,
    voiceName: String,
    onVoiceNameChange: (String) -> Unit,
    isSending: Boolean,
    latestAssistantId: String,
    latestAssistantText: String,
    tts: TextToSpeech?,
    onSendVoicePrompt: (String) -> Unit,
    onLogLiveTurn: (String, String) -> Unit,
    onDismiss: () -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var mode by remember { mutableStateOf(if (repo.offlineMode || repo.voiceEngine == "local") "classic" else "live") }
    var status by remember { mutableStateOf(if (mode == "live") "connecting" else "listening") }
    var paused by remember { mutableStateOf(false) }
    var lastTranscript by remember { mutableStateOf("") }
    var assistantTranscript by remember { mutableStateOf("") }
    var notice by remember { mutableStateOf<String?>(null) }
    var awaitingReply by remember { mutableStateOf(false) }
    var lastSpokenId by remember { mutableStateOf(latestAssistantId) }
    var listenNonce by remember { mutableIntStateOf(1) }
    var liveClient by remember { mutableStateOf<NovaLiveVoiceClient?>(null) }

    val audioPermLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (!granted) {
            notice = "Microphone permission needed for Live mode — using Turn-based voice."
            mode = "classic"
        }
    }

    val speechLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        if (paused || mode != "classic") return@rememberLauncherForActivityResult
        if (result.resultCode == Activity.RESULT_OK) {
            val spoken = result.data
                ?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
                ?.firstOrNull()
                ?.trim()
            if (!spoken.isNullOrBlank()) {
                lastTranscript = spoken
                awaitingReply = true
                status = "thinking"
                onSendVoicePrompt(spoken)
                return@rememberLauncherForActivityResult
            }
        }
        status = "paused"
        paused = true
    }

    // Gemini Live 2-way streaming lifecycle
    DisposableEffect(mode, voiceName) {
        if (mode != "live") {
            liveClient?.stop()
            liveClient = null
            onDispose { }
        } else {
            val hasPerm = androidx.core.content.ContextCompat.checkSelfPermission(
                context,
                android.Manifest.permission.RECORD_AUDIO,
            ) == android.content.pm.PackageManager.PERMISSION_GRANTED

            if (!hasPerm) {
                audioPermLauncher.launch(android.Manifest.permission.RECORD_AUDIO)
                status = "paused"
                onDispose { }
            } else {
                status = "connecting"
                notice = null
                val userBuf = StringBuilder()
                val assistantBuf = StringBuilder()
                val client = NovaLiveVoiceClient(
                    wsUrl = repo.liveWebSocketUrl(),
                    voiceName = voiceName,
                    systemInstruction = systemInstruction,
                    onReady = {
                        scope.launch {
                            status = if (paused) "paused" else "listening"
                        }
                    },
                    onUserTranscript = { chunk ->
                        scope.launch {
                            userBuf.append(chunk)
                            lastTranscript = userBuf.toString().trim()
                        }
                    },
                    onAssistantTranscript = { chunk ->
                        scope.launch {
                            assistantBuf.append(chunk)
                            assistantTranscript = assistantBuf.toString().trim()
                        }
                    },
                    onSpeakingChanged = { speaking ->
                        scope.launch {
                            status = if (speaking) "speaking" else if (paused) "paused" else "listening"
                        }
                    },
                    onTurnComplete = {
                        scope.launch {
                            val u = userBuf.toString().trim()
                            val a = assistantBuf.toString().trim()
                            if (u.isNotEmpty() || a.isNotEmpty()) {
                                onLogLiveTurn(u.ifBlank { "(Voice)" }, a.ifBlank { "(Spoken reply)" })
                            }
                            userBuf.clear()
                            assistantBuf.clear()
                        }
                    },
                    onError = { err ->
                        scope.launch {
                            notice = "$err — switched to Local / Turn-based mode."
                            mode = "classic"
                            status = "listening"
                            listenNonce++
                        }
                    },
                )
                liveClient = client
                client.setMuted(paused)
                client.start()

                onDispose {
                    client.stop()
                    liveClient = null
                }
            }
        }
    }

    // Classic turn-based fallback listening trigger
    LaunchedEffect(mode, listenNonce, paused) {
        if (mode == "classic" && !paused && status == "listening") {
            delay(250)
            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_PROMPT, "Speak to $assistantName")
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            runCatching { speechLauncher.launch(intent) }
        }
    }

    DisposableEffect(tts) {
        tts?.setOnUtteranceProgressListener(object : UtteranceProgressListener() {
            override fun onStart(utteranceId: String?) {
                if (utteranceId == "nova_voice_loop") status = "speaking"
            }

            override fun onDone(utteranceId: String?) {
                if (utteranceId == "nova_voice_loop" && !paused && mode == "classic") {
                    status = "listening"
                    listenNonce++
                }
            }

            @Deprecated("Deprecated in Java")
            override fun onError(utteranceId: String?) {
                if (utteranceId == "nova_voice_loop" && !paused && mode == "classic") {
                    status = "listening"
                    listenNonce++
                }
            }
        })
        onDispose {
            speechPlayer.stop(tts)
            tts?.setOnUtteranceProgressListener(null)
        }
    }

    LaunchedEffect(mode, isSending, latestAssistantId, latestAssistantText) {
        if (mode == "classic" && !isSending && awaitingReply && latestAssistantId != lastSpokenId && latestAssistantText.isNotBlank()) {
            lastSpokenId = latestAssistantId
            awaitingReply = false
            assistantTranscript = latestAssistantText
            status = "speaking"
            speechPlayer.speak(
                rawText = latestAssistantText,
                tts = tts,
                utteranceId = "nova_voice_loop",
                onStart = { status = "speaking" },
                onDone = {
                    if (!paused && mode == "classic") {
                        status = "listening"
                        listenNonce++
                    }
                },
            )
        }
    }

    val pulse by rememberInfiniteTransition(label = "voice_pulse").animateFloat(
        initialValue = 0.94f,
        targetValue = 1.12f,
        animationSpec = infiniteRepeatable(tween(900), RepeatMode.Reverse),
        label = "pulse_scale",
    )

    Dialog(
        onDismissRequest = {
            liveClient?.stop()
            speechPlayer.stop(tts)
            onDismiss()
        },
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.background,
        ) {
            Column(
                modifier = Modifier.fillMaxSize().padding(20.dp),
                verticalArrangement = Arrangement.SpaceBetween,
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "$assistantName Voice",
                            style = MaterialTheme.typography.titleMedium,
                            color = MaterialTheme.colorScheme.primary,
                        )
                        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                            FilterChip(
                                selected = mode == "live",
                                onClick = {
                                    speechPlayer.stop(tts)
                                    mode = "live"
                                },
                                label = { Text("Live") },
                            )
                            FilterChip(
                                selected = mode == "classic",
                                onClick = {
                                    liveClient?.stop()
                                    mode = "classic"
                                    status = "listening"
                                    listenNonce++
                                },
                                label = { Text("Local / Turn") },
                            )
                            IconButton(onClick = {
                                liveClient?.stop()
                                speechPlayer.stop(tts)
                                onDismiss()
                            }) {
                                Icon(Icons.Default.Close, contentDescription = "Close")
                            }
                        }
                    }

                    Row(
                        modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        NOVA_VOICE_OPTIONS.forEach { (vName, _) ->
                            FilterChip(
                                selected = voiceName == vName,
                                onClick = { onVoiceNameChange(vName) },
                                label = { Text(vName, style = MaterialTheme.typography.labelSmall) },
                            )
                        }
                    }
                }

                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(16.dp)) {
                    Box(
                        modifier = Modifier
                            .size(144.dp)
                            .scale(if (status == "listening" || status == "speaking") pulse else 1f)
                            .clip(CircleShape)
                            .background(
                                if (paused) MaterialTheme.colorScheme.surfaceVariant
                                else MaterialTheme.colorScheme.primary
                            )
                            .clickable {
                                if (mode == "classic") {
                                    speechPlayer.stop(tts)
                                    paused = false
                                    awaitingReply = false
                                    status = "listening"
                                    listenNonce++
                                } else {
                                    paused = !paused
                                    liveClient?.setMuted(paused)
                                    status = if (paused) "paused" else "listening"
                                }
                            },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            imageVector = when (status) {
                                "speaking" -> Icons.Default.VolumeUp
                                "paused" -> Icons.Default.MicOff
                                else -> Icons.Default.Mic
                            },
                            contentDescription = "Tap to speak or mute",
                            tint = if (paused) MaterialTheme.colorScheme.onSurfaceVariant else MaterialTheme.colorScheme.onPrimary,
                            modifier = Modifier.size(52.dp),
                        )
                    }

                    Text(
                        text = when (status) {
                            "connecting" -> "Connecting Gemini Live…"
                            "listening" -> if (mode == "live") "Live — speak naturally" else "Listening…"
                            "thinking" -> "$assistantName is thinking…"
                            "speaking" -> "$assistantName is speaking…"
                            else -> if (mode == "live") "Muted — tap orb to unmute" else "Paused — tap orb to speak"
                        },
                        style = MaterialTheme.typography.titleMedium,
                    )

                    if (lastTranscript.isNotBlank()) {
                        Text(
                            "\"$lastTranscript\"",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    if (assistantTranscript.isNotBlank()) {
                        Text(
                            assistantTranscript,
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    notice?.let {
                        Text(
                            it,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.error,
                        )
                    }
                }

                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(onClick = {
                        paused = !paused
                        if (mode == "live") {
                            liveClient?.setMuted(paused)
                            status = if (paused) "paused" else "listening"
                        } else if (paused) {
                            speechPlayer.stop(tts)
                            status = "paused"
                        } else {
                            awaitingReply = false
                            status = "listening"
                            listenNonce++
                        }
                    }) {
                        Icon(if (paused) Icons.Default.PlayArrow else Icons.Default.Pause, contentDescription = null)
                        Spacer(Modifier.width(6.dp))
                        Text(if (paused) (if (mode == "live") "Unmute" else "Resume") else (if (mode == "live") "Mute" else "Pause"))
                    }
                    Button(onClick = {
                        liveClient?.stop()
                        speechPlayer.stop(tts)
                        onDismiss()
                    }) {
                        Text("End voice")
                    }
                }
            }
        }
    }
}

@Composable
fun MoodChartsCard(moods: List<NovaMood>) {
    val primaryColor = MaterialTheme.colorScheme.primary
    val gridColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.14f)
    val surfaceColor = MaterialTheme.colorScheme.surface

    val dayFormat = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US) }
    val last14 = remember(moods) {
        val grouped = moods.groupBy { dayFormat.format(Date(it.at)) }
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        (13 downTo 0).map { offset ->
            val c = (cal.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -offset) }
            val key = dayFormat.format(c.time)
            val entries = grouped[key].orEmpty()
            if (entries.isEmpty()) null else entries.map { it.mood }.average().toFloat()
        }
    }

    val weekdayAvgs = remember(moods) {
        val sums = FloatArray(7)
        val counts = IntArray(7)
        val cal = Calendar.getInstance()
        moods.forEach { m ->
            cal.timeInMillis = m.at
            val idx = (cal.get(Calendar.DAY_OF_WEEK) - 1).coerceIn(0, 6)
            sums[idx] += m.mood.toFloat()
            counts[idx] += 1
        }
        (0..6).map { i -> if (counts[i] > 0) sums[i] / counts[i] else 0f }
    }

    val validPoints = remember(last14) {
        last14.mapIndexedNotNull { idx, avg -> if (avg != null) idx to avg else null }
    }

    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            val recent7 = moods.filter { it.at >= System.currentTimeMillis() - 7L * 86_400_000L }
            val avg7 = if (recent7.isNotEmpty()) String.format(Locale.US, "%.1f/5", recent7.map { it.mood }.average()) else "No data"
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("14-day mood trend", style = MaterialTheme.typography.titleSmall)
                Text("7d avg: $avg7", style = MaterialTheme.typography.labelMedium, color = primaryColor)
            }

            if (validPoints.isEmpty()) {
                Text(
                    "Log a mood check-in to see your trend chart.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            } else {
                Canvas(modifier = Modifier.fillMaxWidth().height(120.dp)) {
                    val pad = 16f
                    val w = size.width - pad * 2
                    val h = size.height - pad * 2

                    // Horizontal guide lines (1..5)
                    for (lvl in 1..5) {
                        val y = pad + ((5f - lvl) / 4f) * h
                        drawLine(gridColor, Offset(pad, y), Offset(size.width - pad, y), strokeWidth = 1.5f)
                    }

                    val coords = validPoints.map { (idx, avg) ->
                        val x = pad + (idx / 13f) * w
                        val y = pad + ((5f - avg) / 4f) * h
                        Offset(x, y)
                    }

                    if (coords.size >= 2) {
                        val path = Path().apply {
                            moveTo(coords.first().x, coords.first().y)
                            coords.drop(1).forEach { lineTo(it.x, it.y) }
                        }
                        drawPath(path, color = primaryColor, style = Stroke(width = 6f, cap = StrokeCap.Round))
                    }

                    coords.forEach { pt ->
                        drawCircle(color = surfaceColor, radius = 11f, center = pt)
                        drawCircle(color = primaryColor, radius = 8f, center = pt)
                    }
                }

                // Weekday bar chart
                Text("By day of week", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                val labels = listOf("S", "M", "T", "W", "T", "F", "S")
                Row(
                    modifier = Modifier.fillMaxWidth().height(74.dp),
                    horizontalArrangement = Arrangement.SpaceEvenly,
                    verticalAlignment = Alignment.Bottom,
                ) {
                    weekdayAvgs.forEachIndexed { idx, avg ->
                        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.Bottom) {
                            val barH = if (avg > 0f) (avg / 5f * 46f).dp else 4.dp
                            Box(
                                modifier = Modifier
                                    .width(20.dp)
                                    .height(barH)
                                    .clip(RoundedCornerShape(topStart = 6.dp, topEnd = 6.dp))
                                    .background(if (avg > 0f) primaryColor else gridColor)
                            )
                            Spacer(Modifier.height(4.dp))
                            Text(labels[idx], style = MaterialTheme.typography.labelSmall)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun UsageActivityChartCard(conversations: List<NovaConversation>) {
    val primaryColor = MaterialTheme.colorScheme.primary
    val emptyColor = MaterialTheme.colorScheme.onSurface.copy(alpha = 0.14f)
    val dayFormat = remember { SimpleDateFormat("yyyy-MM-dd", Locale.US) }

    val counts = remember(conversations) {
        val map = mutableMapOf<String, Int>()
        conversations.forEach { c ->
            c.messages.forEach { m ->
                if (m.createdAt > 0L) {
                    val k = dayFormat.format(Date(m.createdAt))
                    map[k] = (map[k] ?: 0) + 1
                }
            }
        }
        val cal = Calendar.getInstance().apply {
            set(Calendar.HOUR_OF_DAY, 0)
            set(Calendar.MINUTE, 0)
            set(Calendar.SECOND, 0)
            set(Calendar.MILLISECOND, 0)
        }
        (13 downTo 0).map { offset ->
            val c = (cal.clone() as Calendar).apply { add(Calendar.DAY_OF_YEAR, -offset) }
            map[dayFormat.format(c.time)] ?: 0
        }
    }

    val total14 = counts.sum()
    val maxVal = (counts.maxOrNull() ?: 1).coerceAtLeast(1)

    Card(
        modifier = Modifier.fillMaxWidth(),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant),
    ) {
        Column(modifier = Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                Text("14-day message activity", style = MaterialTheme.typography.titleSmall)
                Text("$total14 msgs", style = MaterialTheme.typography.labelMedium, color = primaryColor)
            }
            Canvas(modifier = Modifier.fillMaxWidth().height(76.dp)) {
                val gap = 6f
                val barW = ((size.width - gap * 13) / 14f).coerceAtLeast(4f)
                counts.forEachIndexed { i, count ->
                    val frac = if (count > 0) (count.toFloat() / maxVal).coerceAtLeast(0.14f) else 0.06f
                    val barH = size.height * frac
                    val x = i * (barW + gap)
                    val y = size.height - barH
                    drawRoundRect(
                        color = if (count > 0) primaryColor else emptyColor,
                        topLeft = Offset(x, y),
                        size = Size(barW, barH),
                        cornerRadius = CornerRadius(6f, 6f),
                    )
                }
            }
        }
    }
}
