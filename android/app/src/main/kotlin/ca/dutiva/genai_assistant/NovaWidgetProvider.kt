package ca.dutiva.genai_assistant

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.widget.RemoteViews

/// Home-screen widget: shows Nova's latest reply and opens the app on tap.
/// The reply text is written by Flutter into the standard shared-preferences
/// file (key `flutter.nova_last_reply`); updates are pushed over a broadcast
/// the Dart side triggers through the nova/widget method channel.
class NovaWidgetProvider : AppWidgetProvider() {

    companion object {
        fun updateAll(context: Context) {
            val intent = Intent(context, NovaWidgetProvider::class.java).apply {
                action = AppWidgetManager.ACTION_APPWIDGET_UPDATE
                val ids = AppWidgetManager.getInstance(context)
                    .getAppWidgetIds(ComponentName(context, NovaWidgetProvider::class.java))
                putExtra(AppWidgetManager.EXTRA_APPWIDGET_IDS, ids)
            }
            context.sendBroadcast(intent)
        }
    }

    override fun onUpdate(
        context: Context,
        manager: AppWidgetManager,
        ids: IntArray,
    ) {
        val prefs = context.getSharedPreferences(
            "FlutterSharedPreferences",
            Context.MODE_PRIVATE,
        )
        val reply = prefs.getString("flutter.nova_last_reply", null)
        for (id in ids) {
            val launch = context.packageManager
                .getLaunchIntentForPackage(context.packageName)
                ?.apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    // The widget is a voice-first shortcut: tapping it drops
                    // the user straight into listening mode.
                    putExtra("voice", true)
                }
            val pending = PendingIntent.getActivity(
                context,
                0,
                launch,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val views = RemoteViews(context.packageName, R.layout.nova_widget)
            if (!reply.isNullOrBlank()) {
                views.setTextViewText(
                    R.id.widget_reply,
                    if (reply.length > 220) reply.substring(0, 220) + "…" else reply,
                )
            }
            views.setOnClickPendingIntent(R.id.widget_root, pending)

            // Quick actions: voice drops straight into listening mode,
            // briefing makes Nova generate the morning briefing on demand.
            fun actionIntent(extra: String, requestCode: Int): PendingIntent {
                val i = context.packageManager
                    .getLaunchIntentForPackage(context.packageName)
                    ?.apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        putExtra(extra, true)
                    }
                return PendingIntent.getActivity(
                    context,
                    requestCode,
                    i,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
                )
            }
            views.setOnClickPendingIntent(
                R.id.widget_btn_voice,
                actionIntent("voice", 1),
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_note,
                actionIntent("voicenote", 3),
            )
            views.setOnClickPendingIntent(
                R.id.widget_btn_briefing,
                actionIntent("briefing", 2),
            )
            manager.updateAppWidget(id, views)
        }
    }
}
