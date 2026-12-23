package ca.dutiva.nova.widget

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews
import ca.dutiva.nova.MainActivity
import ca.dutiva.nova.R
import ca.dutiva.nova.data.NovaRepository

/** Home-screen widget: latest assistant reply preview, tap opens Nova. */
class NovaWidgetProvider : AppWidgetProvider() {
    override fun onUpdate(context: Context, manager: AppWidgetManager, ids: IntArray) {
        for (id in ids) {
            updateWidget(context, manager, id)
        }
    }

    companion object {
        fun updateWidget(context: Context, manager: AppWidgetManager, id: Int) {
            val repo = NovaRepository(context)
            val convs = repo.loadConversations()
            val latest = convs.maxByOrNull { it.updatedAt }
            val lastAssistant = latest?.messages?.lastOrNull { it.role == "assistant" && it.text.isNotBlank() }
            val preview = when {
                lastAssistant != null -> lastAssistant.text.take(160)
                latest != null -> latest.title
                else -> "Tap to chat"
            }

            val views = RemoteViews(context.packageName, R.layout.nova_widget)
            views.setTextViewText(R.id.widget_title, latest?.title ?: "Nova")
            views.setTextViewText(R.id.widget_text, preview)

            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pending = PendingIntent.getActivity(
                context, 0, intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            views.setOnClickPendingIntent(R.id.widget_text, pending)
            views.setOnClickPendingIntent(R.id.widget_title, pending)
            manager.updateAppWidget(id, views)
        }

        fun refreshAll(context: Context) {
            val manager = AppWidgetManager.getInstance(context)
            val ids = manager.getAppWidgetIds(
                android.content.ComponentName(context, NovaWidgetProvider::class.java)
            )
            for (id in ids) updateWidget(context, manager, id)
        }
    }
}
