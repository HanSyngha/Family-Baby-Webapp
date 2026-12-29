package me.synology.syngha.peanutfamily

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** 땅콩 기분 잠금화면 설정 및 오프라인 대기열 저장소. */
object MoodLockPrefs {
    private const val PREF = "peanut_mood_lock"
    private const val KEY_ENABLED = "enabled"
    private const val KEY_COOLDOWN = "cooldownMinutes"
    private const val KEY_LAST_SHOWN = "lastShownAt"
    private const val KEY_LAST_ANSWERED = "lastAnsweredAt"
    private const val KEY_PENDING = "pendingMoods"
    private const val KEY_PENDING_CARD = "pendingNamkongCard"
    private const val KEY_LAST_CONSUMED_CARD_ID = "lastConsumedCardId"
    private const val KEY_SEEN_CARDS = "pendingSeenCardIds"
    private const val KEY_LAST_CARD_FETCH = "lastCardFetchAt"

    data class PendingCard(
        val id: Int,
        val cardKey: String,
        val message: String,
        val withSong: Boolean = false,
        val songWho: String = "namkong"
    )

    private val DDANGKONG_KEYS = setOf("bored", "lookup", "massage", "lost")

    fun inferSongWho(cardKey: String?): String =
        if (cardKey != null && cardKey in DDANGKONG_KEYS) "ddangkong" else "namkong"

    private fun p(ctx: Context) = ctx.getSharedPreferences(PREF, Context.MODE_PRIVATE)

    fun enabled(ctx: Context): Boolean = p(ctx).getBoolean(KEY_ENABLED, false)
    fun cooldownMinutes(ctx: Context): Int = p(ctx).getInt(KEY_COOLDOWN, 180)
    fun lastShownAt(ctx: Context): Long = p(ctx).getLong(KEY_LAST_SHOWN, 0L)
    fun lastAnsweredAt(ctx: Context): Long = p(ctx).getLong(KEY_LAST_ANSWERED, 0L)

    fun setConfig(ctx: Context, enabled: Boolean, cooldownMinutes: Int) {
        val safeCooldown = cooldownMinutes.coerceIn(0, 24 * 60)
        p(ctx).edit()
            .putBoolean(KEY_ENABLED, enabled)
            .putInt(KEY_COOLDOWN, safeCooldown)
            .apply()
    }

    fun markShown(ctx: Context, nowMs: Long = System.currentTimeMillis()) {
        p(ctx).edit().putLong(KEY_LAST_SHOWN, nowMs).apply()
    }

    fun markAnswered(ctx: Context, nowMs: Long = System.currentTimeMillis()) {
        p(ctx).edit().putLong(KEY_LAST_ANSWERED, nowMs).apply()
    }

    fun enqueuePending(ctx: Context, mood: String, recordedAt: String, lat: Double?, lng: Double?) {
        val arr = runCatching { JSONArray(p(ctx).getString(KEY_PENDING, "[]")) }.getOrDefault(JSONArray())
        val item = JSONObject().put("mood", mood).put("recordedAt", recordedAt)
        if (lat != null && lng != null) {
            item.put("lat", lat).put("lng", lng)
        }
        arr.put(item)
        // 최대 50건까지만 유지
        val trimmed = if (arr.length() > 50) {
            JSONArray().also { next ->
                for (i in arr.length() - 50 until arr.length()) next.put(arr.get(i))
            }
        } else arr
        p(ctx).edit().putString(KEY_PENDING, trimmed.toString()).apply()
    }

    fun drainPending(ctx: Context): List<JSONObject> {
        val raw = p(ctx).getString(KEY_PENDING, "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
        if (arr.length() == 0) return emptyList()
        p(ctx).edit().putString(KEY_PENDING, "[]").apply()
        return List(arr.length()) { arr.getJSONObject(it) }
    }

    fun lastCardFetchAt(ctx: Context): Long = p(ctx).getLong(KEY_LAST_CARD_FETCH, 0L)

    fun markCardFetched(ctx: Context, nowMs: Long = System.currentTimeMillis()) {
        p(ctx).edit().putLong(KEY_LAST_CARD_FETCH, nowMs).apply()
    }

    fun pendingCard(ctx: Context): PendingCard? {
        val raw = p(ctx).getString(KEY_PENDING_CARD, null) ?: return null
        return runCatching {
            val o = JSONObject(raw)
            val id = o.optInt("id", -1)
            val key = o.optString("cardKey", "")
            val msg = o.optString("message", "")
            val withSong = o.optBoolean("withSong", false) || o.optInt("withSong", 0) == 1
            val rawWho = o.optString("songWho", "")
            val songWho = if (rawWho == "ddangkong" || rawWho == "namkong") rawWho else inferSongWho(key)
            if (id <= 0 || key.isEmpty() || msg.isEmpty()) null else PendingCard(id, key, msg, withSong, songWho)
        }.getOrNull()
    }

    fun lastConsumedCardId(ctx: Context): Int = p(ctx).getInt(KEY_LAST_CONSUMED_CARD_ID, -1)

    fun setPendingCard(ctx: Context, card: PendingCard) {
        if (card.id == lastConsumedCardId(ctx)) return
        val o = JSONObject()
            .put("id", card.id)
            .put("cardKey", card.cardKey)
            .put("message", card.message)
            .put("withSong", card.withSong)
            .put("songWho", card.songWho)
        p(ctx).edit().putString(KEY_PENDING_CARD, o.toString()).apply()
    }

    fun markCardConsumed(ctx: Context, cardId: Int) {
        val editor = p(ctx).edit().remove(KEY_PENDING_CARD)
        if (cardId > 0) editor.putInt(KEY_LAST_CONSUMED_CARD_ID, cardId)
        editor.apply()
    }

    fun clearPendingCard(ctx: Context) {
        p(ctx).edit().remove(KEY_PENDING_CARD).apply()
    }

    fun enqueueSeenCardId(ctx: Context, cardId: Int) {
        if (cardId <= 0) return
        val arr = runCatching { JSONArray(p(ctx).getString(KEY_SEEN_CARDS, "[]")) }.getOrDefault(JSONArray())
        for (i in 0 until arr.length()) {
            if (arr.optInt(i) == cardId) return
        }
        arr.put(cardId)
        p(ctx).edit().putString(KEY_SEEN_CARDS, arr.toString()).apply()
    }

    fun drainSeenCardIds(ctx: Context): List<Int> {
        val raw = p(ctx).getString(KEY_SEEN_CARDS, "[]") ?: "[]"
        val arr = runCatching { JSONArray(raw) }.getOrDefault(JSONArray())
        if (arr.length() == 0) return emptyList()
        p(ctx).edit().putString(KEY_SEEN_CARDS, "[]").apply()
        return List(arr.length()) { arr.optInt(it, -1) }.filter { it > 0 }
    }
}
