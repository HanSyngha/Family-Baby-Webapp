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
import android.os.PowerManager
import android.provider.Settings
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.util.concurrent.Executors

/**
 * 화면이 꺼질 때(ACTION_SCREEN_OFF) 미리 띄워 두고, 켜질 때(ACTION_SCREEN_ON) 미응답 시 즉시 다시 띄우는 저소음 Foreground Service.
 * 오프라인 상태에서 저장된 기분 대기열·남콩 카드 확인 큐도 함께 서버와 동기화한다.
 */
class MoodLockService : Service() {

    private val io = Executors.newSingleThreadExecutor()
    private var receiverRegistered = false

    private val screenReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) {
            val appCtx = context.applicationContext
            when (intent.action) {
                Intent.ACTION_SCREEN_OFF -> {
                    launchIfNeeded(context, fromScreenOff = true)
                    syncAsync(appCtx, forceCardFetch = true)
                }
                Intent.ACTION_SCREEN_ON -> {
                    syncAsync(appCtx, forceCardFetch = false)
                    launchIfNeeded(context, fromScreenOff = false)
                }
            }
        }
    }

    private fun launchIfNeeded(context: Context, fromScreenOff: Boolean) {
        if (!MoodLockPrefs.enabled(context)) return
        if (!Settings.canDrawOverlays(context)) return
        val now = System.currentTimeMillis()
        val card = MoodLockPrefs.pendingCard(context)
        val cooldownMs = MoodLockPrefs.cooldownMinutes(context) * 60_000L
        val moodDue = cooldownMs <= 0L || now - MoodLockPrefs.lastAnsweredAt(context) >= cooldownMs
        if (!moodDue && card == null) return

        if (MoodLockActivity.isActive) {
            if (card != null && MoodLockActivity.activeCardId != card.id) {
                runCatching {
                    context.startActivity(
                        MoodLockActivity.intentFor(
                            context,
                            preview = false,
                            showMood = moodDue,
                            cardId = card.id,
                            cardKey = card.cardKey,
                            cardMessage = card.message,
                            withSong = card.withSong
                        )
                    )
                }
            }
            return
        }

        // 연속 브로드캐스트 중복 방지(2초). 미응답 상태로 빠져나갔을 때는 다음에 켤 때 즉시 다시 뜬다.
        if (!fromScreenOff && now - MoodLockPrefs.lastShownAt(context) < 2_000L) return

        MoodLockPrefs.markShown(context, now)
        runCatching {
            context.startActivity(
                MoodLockActivity.intentFor(
                    context,
                    preview = false,
                    showMood = moodDue,
                    cardId = card?.id ?: -1,
                    cardKey = card?.cardKey,
                    cardMessage = card?.message,
                    withSong = card?.withSong ?: false
                )
            )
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
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        registerReceiver(screenReceiver, filter)
        receiverRegistered = true
        syncAsync(applicationContext, forceCardFetch = true)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!MoodLockPrefs.enabled(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        syncAsync(applicationContext, forceCardFetch = true)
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

    private fun syncAsync(ctx: Context, forceCardFetch: Boolean) {
        io.execute {
            runCatching {
                val pending = MoodLockPrefs.drainPending(ctx)
                val seenIds = MoodLockPrefs.drainSeenCardIds(ctx)
                val now = System.currentTimeMillis()
                val shouldFetchCard = forceCardFetch || (now - MoodLockPrefs.lastCardFetchAt(ctx) > 3 * 60_000L)
                if (pending.isEmpty() && seenIds.isEmpty() && !shouldFetchCard) return@runCatching

                val refresh = BackupPrefs.refreshToken(ctx)
                if (refresh == null) {
                    requeueMoods(ctx, pending)
                    for (id in seenIds) MoodLockPrefs.enqueueSeenCardId(ctx, id)
                    return@runCatching
                }
                val api = BackupApi(BackupPrefs.baseUrl(ctx), ctx.contentResolver)
                val access = api.refreshAccessToken(refresh)
                if (access == null) {
                    requeueMoods(ctx, pending)
                    for (id in seenIds) MoodLockPrefs.enqueueSeenCardId(ctx, id)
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
                val seenFailed = mutableSetOf<Int>()
                for (id in seenIds) {
                    val code = api.markNamkongCardSeen(access, id)
                    if (code !in 200..299 && code != 400 && code != 404) {
                        MoodLockPrefs.enqueueSeenCardId(ctx, id)
                        seenFailed.add(id)
                    }
                }
                if (shouldFetchCard) {
                    MoodLockPrefs.markCardFetched(ctx, now)
                    val fetched = api.fetchPendingNamkongCard(access)
                    val justSeen = seenIds.toSet() + seenFailed
                    if (fetched != null && fetched.id !in justSeen) {
                        if (fetched.withSong) {
                            val songFile = File(ctx.filesDir, "namkong-song.m4a")
                            val stale = !songFile.exists() || songFile.length() <= 0L || (now - songFile.lastModified() > 10 * 60_000L)
                            if (stale) {
                                api.downloadNamkongSong(access, songFile)
                            }
                        }
                        MoodLockPrefs.setPendingCard(
                            ctx,
                            MoodLockPrefs.PendingCard(fetched.id, fetched.cardKey, fetched.message, fetched.withSong)
                        )
                        val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                        if (pm != null && !pm.isInteractive) {
                            launchIfNeeded(ctx, fromScreenOff = true)
                        }
                    } else if (fetched == null) {
                        MoodLockPrefs.clearPendingCard(ctx)
                    }
                }
            }
        }
    }

    private fun requeueMoods(ctx: Context, pending: List<org.json.JSONObject>) {
        for (it in pending) {
            MoodLockPrefs.enqueuePending(
                ctx,
                it.optString("mood", "happy"),
                it.optString("recordedAt", ""),
                if (it.has("lat")) it.optDouble("lat") else null,
                if (it.has("lng")) it.optDouble("lng") else null
            )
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
