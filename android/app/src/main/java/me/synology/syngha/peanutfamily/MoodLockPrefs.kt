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
}
