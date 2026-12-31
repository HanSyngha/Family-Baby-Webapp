package me.synology.syngha.peanutfamily

import android.app.ActivityOptions
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.graphics.BitmapFactory
import android.os.Build
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import com.capacitorjs.plugins.pushnotifications.MessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * 남콩·땅콩 카드 및 삐용삐용 짱짱님 기상 무음 고우선 FCM 데이터 푸시를 가로채 즉시 처리한다.
 * - type == "namkong_card" / "baby_wake"만 처리하고, 나머지 모든 푸시는 Capacitor 기본 로직으로 전달.
 * - onNewToken()은 부모(MessagingService) 구현을 그대로 유지한다.
 */
class NamkongMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
        if (data["type"] == "baby_wake") {
            val wakeId = data["wakeId"].orEmpty().trim()
            val appCtx = applicationContext
            launchBabyWakeImmediately(appCtx, wakeId)
            return
        }
        if (data["type"] == "namkong_card") {
            val cardId = data["cardId"]?.toIntOrNull() ?: -1
            val cardKey = data["cardKey"].orEmpty().trim()
            val message = data["message"].orEmpty().trim()
            val withSong = data["withSong"] == "1" || data["withSong"].equals("true", ignoreCase = true)
            val rawWho = data["songWho"].orEmpty().trim()
            val songWho = if (rawWho == "ddangkong" || rawWho == "namkong") {
                rawWho
            } else {
                MoodLockPrefs.inferSongWho(cardKey)
            }
            val appCtx = applicationContext
            if (cardId > 0 && cardKey.isNotEmpty() && message.isNotEmpty() &&
                cardId != MoodLockPrefs.lastConsumedCardId(appCtx)
            ) {
                MoodLockPrefs.setPendingCard(
                    appCtx,
                    MoodLockPrefs.PendingCard(cardId, cardKey, message, withSong, songWho)
                )
                MoodLockService.onCardArrived(appCtx)
            }
            return
        }
        super.onMessageReceived(remoteMessage)
    }

    private fun launchBabyWakeImmediately(ctx: android.content.Context, wakeId: String) {
        runCatching {
            val pm = ctx.getSystemService(POWER_SERVICE) as? PowerManager
            if (pm != null && !pm.isInteractive) {
                @Suppress("DEPRECATION")
                val wl = pm.newWakeLock(
                    PowerManager.SCREEN_BRIGHT_WAKE_LOCK or
                        PowerManager.ACQUIRE_CAUSES_WAKEUP or
                        PowerManager.ON_AFTER_RELEASE,
                    "peanutfamily:babywake"
                )
                wl.acquire(5_000L)
            }
        }

        val intent = BabyWakeActivity.intentFor(ctx, preview = false, wakeId = wakeId)
        val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val pendingIntent = PendingIntent.getActivity(ctx, 8301, intent, piFlags)

        runCatching {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                nm.getNotificationChannel(BabyWakeActivity.CHANNEL_BABY_WAKE_ID) == null
            ) {
                nm.createNotificationChannel(
                    NotificationChannel(
                        BabyWakeActivity.CHANNEL_BABY_WAKE_ID,
                        "삐용삐용 짱짱님 기상 비상",
                        NotificationManager.IMPORTANCE_HIGH
                    ).apply {
                        setSound(null, null)
                        enableVibration(false)
                        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    }
                )
            }
            val notifBuilder = NotificationCompat.Builder(ctx, BabyWakeActivity.CHANNEL_BABY_WAKE_ID)
                .setSmallIcon(R.drawable.ic_stat_peanut)
                .setContentTitle("🚨 삐용삐용 짱짱님 기상!")
                .setContentText("비상발생! 아기 땅콩이 깨서 울고 있어요!")
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setSilent(true)
                .setAutoCancel(true)
                .setOngoing(true)
                .setContentIntent(pendingIntent)
                .setFullScreenIntent(pendingIntent, true)
            runCatching {
                val bmp = BitmapFactory.decodeResource(ctx.resources, R.drawable.baby_wake_widget)
                if (bmp != null) notifBuilder.setLargeIcon(bmp)
            }
            nm.notify(BabyWakeActivity.NOTIF_BABY_WAKE_ID, notifBuilder.build())
        }

        val sent = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                val opts = ActivityOptions.makeBasic().apply {
                    setPendingIntentBackgroundActivityStartMode(
                        ActivityOptions.MODE_BACKGROUND_ACTIVITY_START_ALLOWED
                    )
                }
                pendingIntent.send(ctx, 0, null, null, null, null, opts.toBundle())
            } else {
                ctx.startActivity(intent)
            }
            true
        }.getOrDefault(false)
        if (!sent) {
            runCatching { ctx.startActivity(intent) }
        }
    }
}
