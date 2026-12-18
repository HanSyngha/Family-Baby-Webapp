package me.synology.syngha.peanutfamily

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.Context
import android.widget.RemoteViews

abstract class BaseUploadWidgetProvider(
    private val layoutRes: Int,
    private val target: String,
    private val requestCode: Int
) : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        val intent = WidgetUploadActivity.intentFor(context, target)
        val pending = PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        for (appWidgetId in appWidgetIds) {
            val views = RemoteViews(context.packageName, layoutRes)
            views.setOnClickPendingIntent(R.id.widget_root, pending)
            appWidgetManager.updateAppWidget(appWidgetId, views)
        }
    }
}

/** 홈 화면 위젯 1: 땅콩패밀리(가족 공유, visibility='shared')에 사진/영상 올리기 */
class FamilyUploadWidgetProvider : BaseUploadWidgetProvider(
    layoutRes = R.layout.widget_upload_family,
    target = WidgetUploadWorker.TARGET_FAMILY,
    requestCode = 2001
)

/** 홈 화면 위젯 2: 땅콩땅콩(친척 확장 공유)에 사진/영상 올리기 */
class PeanutUploadWidgetProvider : BaseUploadWidgetProvider(
    layoutRes = R.layout.widget_upload_peanut,
    target = WidgetUploadWorker.TARGET_PEANUT,
    requestCode = 2002
)
