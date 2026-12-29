package me.synology.syngha.peanutfamily

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * 화면을 켤 때 잠금화면 위에 띄우는 전체 화면 「땅콩 기분」 선택창.
 * 5단계 땅콩 캐릭터(킹콩 → 뾰루퉁콩 → 시무룩콩 → 땅콩 → 싱싱난콩) 중 하나를 눌러야 닫힌다.
 */
class MoodLockActivity : AppCompatActivity() {

    private var preview = false
    private var answered = false
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var clockView: TextView
    private lateinit var dateView: TextView

    private val tick = object : Runnable {
        override fun run() {
            updateClock()
            handler.postDelayed(this, 15_000L)
        }
    }

    companion object {
        private const val EXTRA_PREVIEW = "mood_preview"

        fun intentFor(ctx: Context, preview: Boolean): Intent =
            Intent(ctx, MoodLockActivity::class.java).apply {
                putExtra(EXTRA_PREVIEW, preview)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        preview = intent?.getBooleanExtra(EXTRA_PREVIEW, false) ?: false

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                    WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            )
        }

        setContentView(R.layout.activity_mood_lock)
        clockView = findViewById(R.id.mood_clock)
        dateView = findViewById(R.id.mood_date)
        val hintView = findViewById<TextView>(R.id.mood_hint)
        if (preview) {
            hintView.text = "미리보기 모드 · 저장되지 않아요 (아무 땅콩이나 눌러 닫기)"
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (preview) finishAndRemoveTask()
                // 실제 잠금화면 모드에서는 땅콩 캐릭터를 눌러야 닫힘
            }
        })

        val buttons = listOf(
            R.id.mood_btn_kingkong to "kingkong",
            R.id.mood_btn_pout to "pout",
            R.id.mood_btn_gloomy to "gloomy",
            R.id.mood_btn_happy to "happy",
            R.id.mood_btn_excited to "excited"
        )
        for ((id, moodKey) in buttons) {
            findViewById<View>(id).setOnClickListener { v ->
                onMoodPicked(v, moodKey)
            }
        }

        updateClock()
        handler.postDelayed(tick, 15_000L)
    }

    private fun updateClock() {
        val now = Date()
        clockView.text = SimpleDateFormat("HH:mm", Locale.KOREA).format(now)
        dateView.text = SimpleDateFormat("M월 d일 E요일", Locale.KOREA).format(now)
    }

    private fun onMoodPicked(view: View, moodKey: String) {
        if (answered) return
        answered = true
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.CONFIRM) }

        if (!preview) {
            val now = Date()
            val recordedAt = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(now)
            val coords = getLastCoordsBestEffort()
            MoodLockPrefs.markAnswered(applicationContext, now.time)

            val appCtx = applicationContext
            io.execute {
                runCatching {
                    val refresh = BackupPrefs.refreshToken(appCtx)
                    if (refresh == null) {
                        MoodLockPrefs.enqueuePending(appCtx, moodKey, recordedAt, coords?.first, coords?.second)
                        return@runCatching
                    }
                    val api = BackupApi(BackupPrefs.baseUrl(appCtx), appCtx.contentResolver)
                    val access = api.refreshAccessToken(refresh)
                    if (access == null) {
                        MoodLockPrefs.enqueuePending(appCtx, moodKey, recordedAt, coords?.first, coords?.second)
                        return@runCatching
                    }
                    val code = api.uploadMoodLog(access, moodKey, recordedAt, coords?.first, coords?.second)
                    if (code !in 200..299 && code != 400) {
                        MoodLockPrefs.enqueuePending(appCtx, moodKey, recordedAt, coords?.first, coords?.second)
                    }
                }
            }

            runCatching {
                val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && km != null) {
                    km.requestDismissKeyguard(this, null)
                }
            }
        }

        finishAndRemoveTask()
    }

    private fun getLastCoordsBestEffort(): Pair<Double, Double>? {
        val fine = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
        val coarse = ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED
        if (!fine && !coarse) return null
        return runCatching {
            val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return null
            val providers = listOfNotNull(
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) LocationManager.FUSED_PROVIDER else null,
                LocationManager.NETWORK_PROVIDER,
                LocationManager.GPS_PROVIDER
            )
            var freshest: Location? = null
            for (p in providers) {
                val loc = runCatching { lm.getLastKnownLocation(p) }.getOrNull() ?: continue
                if (freshest == null || loc.time > freshest.time) freshest = loc
            }
            freshest?.let { Pair(it.latitude, it.longitude) }
        }.getOrNull()
    }

    override fun onDestroy() {
        handler.removeCallbacks(tick)
        io.shutdown()
        super.onDestroy()
    }
}
