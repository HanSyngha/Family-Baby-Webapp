package me.synology.syngha.peanutfamily

import android.app.PendingIntent
import android.appwidget.AppWidgetManager
import android.appwidget.AppWidgetProvider
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.widget.RemoteViews
import android.widget.Toast
import java.util.concurrent.Executors

/**
 * 홈 화면 「🚨 기상」 비상 위젯 (승하 전용 발송).
 * 앱을 열지 않고 BroadcastReceiver(goAsync)에서 바로 POST /api/mood/baby-wake 를 호출한다.
 */
class BabyWakeWidgetProvider : AppWidgetProvider() {

    override fun onUpdate(context: Context, appWidgetManager: AppWidgetManager, appWidgetIds: IntArray) {
        updateIds(context, appWidgetManager, appWidgetIds)
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action == ACTION_SEND_BABY_WAKE) {
            val pendingResult = goAsync()
            val appCtx = context.applicationContext
            io.execute {
                val msg = try {
                    val refresh = BackupPrefs.refreshToken(appCtx)
                    if (refresh == null) {
                        "앱을 한 번 열어 로그인해 주세요"
                    } else {
                        val api = BackupApi(BackupPrefs.baseUrl(appCtx), appCtx.contentResolver)
                        val access = api.refreshAccessToken(refresh)
                        if (access == null) {
                            "네트워크를 확인해 주세요"
                        } else {
                            when (val code = api.sendBabyWake(access)) {
                                in 200..299 -> "🚨 삐용삐용 짱짱님 기상 비상 전송 완료!"
                                404 -> "승하님 계정에서만 보낼 수 있어요"
                                else -> "전송 실패 (HTTP $code)"
                            }
                        }
                    }
                } catch (_: Exception) {
                    "전송 중 오류가 났어요"
                } finally {
                    pendingResult.finish()
                }
                mainHandler.post {
                    Toast.makeText(appCtx, msg, Toast.LENGTH_SHORT).show()
                }
            }
            return
        }
        super.onReceive(context, intent)
    }

    companion object {
        const val ACTION_SEND_BABY_WAKE = "me.synology.syngha.peanutfamily.ACTION_SEND_BABY_WAKE"
        private const val REQ_SEND = 3201
        private val io = Executors.newSingleThreadExecutor()
        private val mainHandler = Handler(Looper.getMainLooper())

        fun updateAll(context: Context) {
            val mgr = AppWidgetManager.getInstance(context)
            val ids = mgr.getAppWidgetIds(ComponentName(context, BabyWakeWidgetProvider::class.java))
            if (ids.isEmpty()) return
            updateIds(context, mgr, ids)
        }

        private fun updateIds(context: Context, mgr: AppWidgetManager, ids: IntArray) {
            val clickIntent = Intent(context, BabyWakeWidgetProvider::class.java).apply {
                action = ACTION_SEND_BABY_WAKE
            }
            val pi = PendingIntent.getBroadcast(
                context,
                REQ_SEND,
                clickIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            for (id in ids) {
                val views = RemoteViews(context.packageName, R.layout.widget_baby_wake)
                views.setOnClickPendingIntent(R.id.baby_wake_widget_root, pi)
                mgr.updateAppWidget(id, views)
            }
        }
    }
}
