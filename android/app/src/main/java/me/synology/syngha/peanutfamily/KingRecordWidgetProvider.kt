package me.synology.syngha.peanutfamily

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.widget.RemoteViews

/**
 * 홈 화면 원형 「킹」 녹음 위젯.
 * - 평상시: 짙은 원형 버튼("킹") → 탭하면 KingPermissionActivity → KingRecordService 시작
 * - 녹음 중: 빨간 원형 버튼("킹") → 탭하면 KingRecordService 종료 및 업로드
 */
class KingRecordWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateIds(context, appWidgetManager, appWidgetIds, KingRecordService.isRecordingNow(context))
    }

    companion object {
        private const val REQ_START = 3001
        private const val REQ_STOP = 3002

        fun updateAll(context: Context, recording: Boolean) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, KingRecordWidgetProvider::class.java))
            if (ids.isEmpty()) return
            updateIds(context, mgr, ids, recording)
        }

        private fun updateIds(
            context: Context,
            mgr: AppWidgetManager,
            ids: IntArray,
            recording: Boolean
        ) {
            val clickIntent = if (recording) {
                PendingIntent.getService(
                    context,
                    REQ_STOP,
                    KingRecordService.stopIntent(context),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            } else {
                PendingIntent.getActivity(
                    context,
                    REQ_START,
                    KingPermissionActivity.startIntent(context),
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )
            }
            val bgRes = if (recording) R.drawable.bg_widget_king_recording else R.drawable.bg_widget_king_idle
            for (id in ids) {
                val views = RemoteViews(context.packageName, R.layout.widget_king_record)
                views.setImageViewResource(R.id.king_widget_circle, bgRes)
                views.setOnClickPendingIntent(R.id.king_widget_root, clickIntent)
                mgr.updateAppWidget(id, views)
            }
        }
    }
}
