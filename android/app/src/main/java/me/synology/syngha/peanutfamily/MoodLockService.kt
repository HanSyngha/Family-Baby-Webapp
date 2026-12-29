package me.synology.syngha.peanutfamily

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.util.concurrent.Executors

/**
 * 화면이 켜질 때(ACTION_SCREEN_ON) 쿨타임이 지났으면 MoodLockActivity를 띄우는 저소음 Foreground Service.
 * 오프라인 상태에서 저장된 기분 대기열도 화면 켜질 때 함께 서버로 전송한다.
 */
class MoodLockService : Service() {

    private val io = Executors.newSingleThreadExecutor()
    private var receiverRegistered = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            if (intent.action != Intent.ACTION_SCREEN_ON) return
            flushPendingAsync(context.applicationContext)
            if (!MoodLockPrefs.enabled(context)) return
            if (!Settings.canDrawOverlays(context)) return
            val now = System.currentTimeMillis()
            // 15초 디바운스 (연속 켜기 방지)
            if (now - MoodLockPrefs.lastShownAt(context) < 15_000L) return
            val cooldownMs = MoodLockPrefs.cooldownMinutes(context) * 60_000L
            if (cooldownMs > 0L && now - MoodLockPrefs.lastAnsweredAt(context) < cooldownMs) return
            MoodLockPrefs.markShown(context, now)
            runCatching {
                context.startActivity(MoodLockActivity.intentFor(context, preview = false))
            }
        }
    }

    companion object {
        private const val CHANNEL_ID = "peanut_mood_lock"
        private const val NOTIF_ID = 81

        fun start(ctx: Context) {
            if (!MoodLockPrefs.enabled(ctx)) return
            val intent = Intent(ctx, MoodLockService::class.java)
            runCatching {
                ContextCompat.startForegroundService(ctx, intent)
            }
        }

        fun stop(ctx: Context) {
            runCatching {
                ctx.stopService(Intent(ctx, MoodLockService::class.java))
            }
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannel()
        val notif = buildNotification()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIF_ID, notif)
        }
        registerReceiver(screenReceiver, IntentFilter(Intent.ACTION_SCREEN_ON))
        receiverRegistered = true
        flushPendingAsync(applicationContext)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!MoodLockPrefs.enabled(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        flushPendingAsync(applicationContext)
        return START_STICKY
    }

    override fun onDestroy() {
        if (receiverRegistered) {
            runCatching { unregisterReceiver(screenReceiver) }
            receiverRegistered = false
        }
        io.shutdown()
        super.onDestroy()
    }

    private fun flushPendingAsync(ctx: Context) {
        io.execute {
            runCatching {
                val pending = MoodLockPrefs.drainPending(ctx)
                if (pending.isEmpty()) return@runCatching
                val refresh = BackupPrefs.refreshToken(ctx)
                if (refresh == null) {
                    for (it in pending) {
                        MoodLockPrefs.enqueuePending(
                            ctx,
                            it.optString("mood", "happy"),
                            it.optString("recordedAt", ""),
                            if (it.has("lat")) it.optDouble("lat") else null,
                            if (it.has("lng")) it.optDouble("lng") else null
                        )
                    }
                    return@runCatching
                }
                val api = BackupApi(BackupPrefs.baseUrl(ctx), ctx.contentResolver)
                val access = api.refreshAccessToken(refresh)
                if (access == null) {
                    for (it in pending) {
                        MoodLockPrefs.enqueuePending(
                            ctx,
                            it.optString("mood", "happy"),
                            it.optString("recordedAt", ""),
                            if (it.has("lat")) it.optDouble("lat") else null,
                            if (it.has("lng")) it.optDouble("lng") else null
                        )
                    }
                    return@runCatching
                }
                for (it in pending) {
                    val mood = it.optString("mood", "")
                    val recordedAt = it.optString("recordedAt", "")
                    val lat = if (it.has("lat")) it.optDouble("lat") else null
                    val lng = if (it.has("lng")) it.optDouble("lng") else null
                    if (mood.isEmpty()) continue
                    val code = api.uploadMoodLog(access, mood, recordedAt, lat, lng)
                    if (code !in 200..299 && code != 400) {
                        MoodLockPrefs.enqueuePending(ctx, mood, recordedAt, lat, lng)
                    }
                }
            }
        }
    }

    private fun ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "땅콩 기분 잠금화면", NotificationManager.IMPORTANCE_MIN).apply {
                    setShowBadge(false)
                }
            )
        }
    }

    private fun buildNotification(): Notification {
        val openMood = PendingIntent.getActivity(
            this,
            8101,
            Intent(this, MainActivity::class.java).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                putExtra("open_path", "/mood")
            },
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle("땅콩 기분 체크 켜짐")
            .setContentText("눌러서 설정을 열거나 끌 수 있어요")
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openMood)
            .build()
    }
}
