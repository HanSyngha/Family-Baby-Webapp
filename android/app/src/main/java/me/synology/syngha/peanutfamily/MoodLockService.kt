package me.synology.syngha.peanutfamily

import android.app.ActivityOptions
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
 * Android 14~16+에서도 매번 안정적으로 잠금화면을 띄우는 Foreground Service (specialUse).
 * - Full-Screen Intent(무음 고우선 알림)를 우선 사용해 백그라운드 실행 차단(BAL)을 우회하고,
 *   overlay 권한이 있으면 PendingIntent BAL 허용 옵션으로도 함께 띄운다.
 * - 오프라인 상태에서 저장된 기분 대기열·남콩 카드 확인 큐·화해쏭 음원도 함께 동기화한다.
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
                    launchIfNeeded(context, fromScreenOff = false)
                    syncAsync(appCtx, forceCardFetch = false)
                }
            }
        }
    }

    private fun launchIfNeeded(context: Context, fromScreenOff: Boolean) {
        val moodEnabled = MoodLockPrefs.enabled(context)
        val card = MoodLockPrefs.pendingCard(context)
        if (!moodEnabled && card == null) return
        val hasOverlay = Settings.canDrawOverlays(context)
        val hasFsi = canUseFullScreenIntent(context)
        if (!hasOverlay && !hasFsi) return

        val now = System.currentTimeMillis()
        val cooldownMs = MoodLockPrefs.cooldownMinutes(context) * 60_000L
        val moodDue = moodEnabled && (cooldownMs <= 0L || now - MoodLockPrefs.lastAnsweredAt(context) >= cooldownMs)
        if (!moodDue && card == null) return

        if (MoodLockActivity.isActive) {
            if (card != null && MoodLockActivity.activeCardId != card.id) {
                if (MoodLockActivity.deliverCardIfActive(card)) return
                val intent = MoodLockActivity.intentFor(
                    context,
                    preview = false,
                    showMood = false,
                    cardId = card.id,
                    cardKey = card.cardKey,
                    cardMessage = card.message,
                    withSong = card.withSong,
                    songWho = card.songWho
                )
                dispatchLaunch(context, intent, hasOverlay, hasFsi, fromScreenOff, cardWho = card.songWho)
            }
            return
        }

        // 연속 브로드캐스트 중복 방지(2초). 단, 카드 대기 중이거나 선표시(fromScreenOff)는 건너뛰지 않는다.
        if (!fromScreenOff && card == null && now - MoodLockPrefs.lastShownAt(context) < 2_000L) return

        val intent = MoodLockActivity.intentFor(
            context,
            preview = false,
            showMood = if (card != null) false else moodDue,
            cardId = card?.id ?: -1,
            cardKey = card?.cardKey,
            cardMessage = card?.message,
            withSong = card?.withSong ?: false,
            songWho = card?.songWho ?: "namkong"
        )

        if (!fromScreenOff) {
            MoodLockPrefs.markShown(context, now)
        }
        dispatchLaunch(context, intent, hasOverlay, hasFsi, fromScreenOff, cardWho = card?.songWho)
    }

    private fun dispatchLaunch(
        context: Context,
        intent: Intent,
        hasOverlay: Boolean,
        hasFsi: Boolean,
        fromScreenOff: Boolean,
        cardWho: String?
    ) {
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(context, 8201, intent, piFlags)

        // 1) Android 14+ BAL 우회 공식 경로: 무음 Full-Screen Intent 알림
        if (hasFsi && !fromScreenOff) {
            runCatching {
                ensureChannel()
                val title = when (cardWho) {
                    "ddangkong" -> "💌 땅콩 카드가 도착했어요"
                    null -> "땅콩 기분 체크"
                    else -> "💌 남콩 카드가 도착했어요"
                }
                val text = if (cardWho != null) "눌러서 확인해 보세요" else "눌러서 오늘의 기분을 알려주세요"
                val notif = NotificationCompat.Builder(context, CHANNEL_FSI_ID)
                    .setSmallIcon(R.drawable.ic_stat_peanut)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setPriority(NotificationCompat.PRIORITY_HIGH)
                    .setCategory(NotificationCompat.CATEGORY_ALARM)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setSilent(true)
                    .setAutoCancel(true)
                    .setTimeoutAfter(15_000L)
                    .setContentIntent(pendingIntent)
                    .setFullScreenIntent(pendingIntent, true)
                    .build()
                val nm = context.getSystemService(NotificationManager::class.java)
                nm.notify(FSI_NOTIF_ID, notif)
            }
        }

        // 2) Overlay 권한이 있으면 PendingIntent BAL opt-in(API 34+) 또는 직접 startActivity 시도
        if (hasOverlay) {
            val sent = runCatching {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                    val opts = ActivityOptions.makeBasic().apply {
                        setPendingIntentBackgroundActivityStartMode(
                            ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                        )
                    }
                    pendingIntent.send(context, 0, null, null, null, null, opts.toBundle())
                } else {
                    context.startActivity(intent)
                }
                true
            }.getOrDefault(false)
            if (!sent) {
                runCatching { context.startActivity(intent) }
            }
        }
    }

    companion object {
        private const val CHANNEL_ID = "peanut_mood_lock"
        private const val CHANNEL_FSI_ID = "peanut_mood_fsi"
        private const val NOTIF_ID = 81
        private const val FSI_NOTIF_ID = 82
        const val ACTION_CARD_ARRIVED = "me.synology.syngha.peanutfamily.ACTION_CARD_ARRIVED"

        fun shouldRun(ctx: Context): Boolean =
            MoodLockPrefs.enabled(ctx) || MoodLockPrefs.pendingCard(ctx) != null

        fun canUseFullScreenIntent(ctx: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                runCatching {
                    ctx.getSystemService(NotificationManager::class.java)?.canUseFullScreenIntent() ?: false
                }.getOrDefault(false)
            } else {
                true
            }
        }

        fun cancelFullScreenNotification(ctx: Context) {
            runCatching {
                ctx.getSystemService(NotificationManager::class.java)?.cancel(FSI_NOTIF_ID)
            }
        }

        fun start(ctx: Context) {
            if (!shouldRun(ctx)) return
            val intent = Intent(ctx, MoodLockService::class.java)
            runCatching {
                ContextCompat.startForegroundService(ctx, intent)
            }
        }

        fun onCardArrived(ctx: Context) {
            val intent = Intent(ctx, MoodLockService::class.java).apply {
                action = ACTION_CARD_ARRIVED
            }
            runCatching {
                ContextCompat.startForegroundService(ctx, intent)
            }
        }

        fun stopIfIdle(ctx: Context) {
            if (!shouldRun(ctx)) stop(ctx)
        }

        fun stop(ctx: Context) {
            cancelFullScreenNotification(ctx)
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
        when {
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
            }
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q -> {
                startForeground(NOTIF_ID, notif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            }
            else -> {
                startForeground(NOTIF_ID, notif)
            }
        }
        val filter = IntentFilter().apply {
            addAction(Intent.ACTION_SCREEN_ON)
            addAction(Intent.ACTION_SCREEN_OFF)
        }
        registerReceiver(screenReceiver, filter)
        receiverRegistered = true
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (!shouldRun(this)) {
            stopSelf()
            return START_NOT_STICKY
        }
        runCatching {
            val nm = getSystemService(NotificationManager::class.java)
            nm?.notify(NOTIF_ID, buildNotification())
        }
        if (intent?.action == ACTION_CARD_ARRIVED) {
            val card = MoodLockPrefs.pendingCard(this)
            if (card != null) {
                if (card.withSong) {
                    val appCtx = applicationContext
                    val who = card.songWho
                    io.execute { prefetchSongIfStale(appCtx, who) }
                }
                if (!MoodLockActivity.deliverCardIfActive(card)) {
                    val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager
                    if (pm != null && !pm.isInteractive) {
                        launchIfNeeded(this, fromScreenOff = true)
                    }
                }
            }
            return START_STICKY
        }
        syncAsync(applicationContext, forceCardFetch = true)
        return START_STICKY
    }

    private fun prefetchSongIfStale(ctx: Context, songWho: String) {
        runCatching {
            val safeWho = if (songWho == "ddangkong") "ddangkong" else "namkong"
            val songFile = File(ctx.filesDir, "song-$safeWho.m4a")
            val now = System.currentTimeMillis()
            val stale = !songFile.exists() || songFile.length() <= 0L || (now - songFile.lastModified() > 10 * 60_000L)
            if (!stale) return@runCatching
            val refresh = BackupPrefs.refreshToken(ctx) ?: return@runCatching
            val api = BackupApi(BackupPrefs.baseUrl(ctx), ctx.contentResolver)
            val access = api.refreshAccessToken(refresh) ?: return@runCatching
            api.downloadNamkongSong(access, songFile, safeWho)
        }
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
                    if (fetched != null && fetched.id !in justSeen && fetched.id != MoodLockPrefs.lastConsumedCardId(ctx)) {
                        val localCard = MoodLockPrefs.pendingCard(ctx)
                        if (localCard != null && localCard.id > fetched.id) {
                            return@runCatching
                        }
                        if (fetched.withSong) {
                            val safeWho = if (fetched.songWho == "ddangkong") "ddangkong" else "namkong"
                            val songFile = File(ctx.filesDir, "song-$safeWho.m4a")
                            val stale = !songFile.exists() || songFile.length() <= 0L || (now - songFile.lastModified() > 10 * 60_000L)
                            if (stale) {
                                api.downloadNamkongSong(access, songFile, safeWho)
                            }
                        }
                        val pendingCard = MoodLockPrefs.PendingCard(
                            fetched.id,
                            fetched.cardKey,
                            fetched.message,
                            fetched.withSong,
                            fetched.songWho
                        )
                        MoodLockPrefs.setPendingCard(ctx, pendingCard)
                        if (!MoodLockActivity.deliverCardIfActive(pendingCard)) {
                            val pm = ctx.getSystemService(Context.POWER_SERVICE) as? PowerManager
                            if (pm != null && !pm.isInteractive) {
                                launchIfNeeded(ctx, fromScreenOff = true)
                            }
                        }
                    } else if (fetched == null) {
                        MoodLockPrefs.clearPendingCard(ctx)
                        stopIfIdle(ctx)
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
        if (nm.getNotificationChannel(CHANNEL_FSI_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_FSI_ID, "땅콩 기분 전체 화면 알림", NotificationManager.IMPORTANCE_HIGH).apply {
                    setSound(null, null)
                    enableVibration(false)
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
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
        val moodEnabled = MoodLockPrefs.enabled(this)
        val title = if (moodEnabled) "땅콩 기분 체크 켜짐" else "땅콩패밀리 대기 중"
        val text = if (moodEnabled) "눌러서 설정을 열거나 끌 수 있어요" else "새 소식이 도착하면 잠금화면에 띄워요"
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle(title)
            .setContentText(text)
            .setPriority(NotificationCompat.PRIORITY_MIN)
            .setOngoing(true)
            .setSilent(true)
            .setContentIntent(openMood)
            .build()
    }
}
