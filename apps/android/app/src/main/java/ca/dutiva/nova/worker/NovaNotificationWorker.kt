package ca.dutiva.nova.worker

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import ca.dutiva.nova.MainActivity
import ca.dutiva.nova.data.NovaRepository

/**
 * Periodically polls the Nova server for due reminders, completed routines,
 * and Morning Briefings even when the app is closed or backgrounded.
 */
class NovaNotificationWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val repo = NovaRepository(applicationContext)
        if (!repo.hasActiveCloudAutomation()) return Result.success()
        val items = runCatching { repo.pollNotifications() }.getOrDefault(emptyList())
        if (items.isEmpty()) return Result.success()

        val nm = applicationContext.getSystemService(NotificationManager::class.java)
            ?: return Result.success()
        nm.createNotificationChannel(
            NotificationChannel(
                CHANNEL_ID,
                "Nova reminders",
                NotificationManager.IMPORTANCE_DEFAULT,
            )
        )

        val openIntent = Intent(applicationContext, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
        }
        val contentPendingIntent = PendingIntent.getActivity(
            applicationContext,
            0,
            openIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )

        items.forEachIndexed { idx, (title, body) ->
            runCatching {
                val notif = NotificationCompat.Builder(applicationContext, CHANNEL_ID)
                    .setSmallIcon(android.R.drawable.ic_dialog_info)
                    .setContentTitle(title)
                    .setContentText(body.take(200))
                    .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                    .setContentIntent(contentPendingIntent)
                    .setAutoCancel(true)
                    .build()
                nm.notify((System.currentTimeMillis() % 100_000).toInt() + idx, notif)
            }
        }

        return Result.success()
    }

    companion object {
        const val CHANNEL_ID = "nova_reminders"
        const val UNIQUE_WORK_NAME = "nova_background_notifications"
    }
}
