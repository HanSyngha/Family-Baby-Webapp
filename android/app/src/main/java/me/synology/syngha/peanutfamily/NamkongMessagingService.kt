package me.synology.syngha.peanutfamily

import com.capacitorjs.plugins.pushnotifications.MessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * 남콩 카드 무음 고우선 FCM 데이터 푸시를 가로채 잠금화면 카드 대기 모드로 즉시 넘긴다.
 * - type == "namkong_card" 메시지만 처리하고, 나머지 모든 푸시는 Capacitor 기본 로직으로 전달.
 * - onNewToken()은 부모(MessagingService) 구현을 그대로 유지한다.
 */
class NamkongMessagingService : MessagingService() {
    override fun onMessageReceived(remoteMessage: RemoteMessage) {
        val data = remoteMessage.data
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
}
