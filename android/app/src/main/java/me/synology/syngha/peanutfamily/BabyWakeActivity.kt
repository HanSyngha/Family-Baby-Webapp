package me.synology.syngha.peanutfamily

import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.graphics.Color
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.VibrationAttributes
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.util.concurrent.Executors

/**
 * 아기가 깼을 때 승하가 보내는 「삐용삐용 짱짱님 기상! 비상발생」 전체 화면 경광등 알람.
 * - 잠금화면 위에 표시 + 화면 강제 깨우기 + 화면 꺼짐 방지
 * - 350ms 간격 빨강↔주황 경광등 점멸 + USAGE_ALARM 사이렌 반복 + 강한 진동
 * - 60초 안전 타이머로 소리·진동 자동 정지(화면은 해제 버튼 누를 때까지 유지)
 */
class BabyWakeActivity : AppCompatActivity() {

    private var preview = false
    private var wakeId = ""
    private var dismissed = false
    private var flashOn = false
    private var alarmPlaying = false
    private var mediaPlayer: MediaPlayer? = null
    private var vibrator: Vibrator? = null
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var rootView: View
    private lateinit var gifCard: View
    private lateinit var gifView: ImageView
    private var animatedGif: AnimatedImageDrawable? = null
    private lateinit var muteBtn: Button

    private val flashRunnable = object : Runnable {
        override fun run() {
            if (dismissed) return
            flashOn = !flashOn
            rootView.setBackgroundColor(if (flashOn) Color.parseColor("#DC2626") else Color.parseColor("#EA580C"))
            gifCard.rotation = if (flashOn) -3f else 3f
            gifCard.scaleX = if (flashOn) 1.03f else 0.98f
            gifCard.scaleY = if (flashOn) 1.03f else 0.98f
            handler.postDelayed(this, 350L)
        }
    }

    private val autoSilenceRunnable = Runnable {
        stopAlarmAndVibration()
    }

    companion object {
        const val NOTIF_BABY_WAKE_ID = 83
        const val CHANNEL_BABY_WAKE_ID = "peanut_baby_wake"
        private const val EXTRA_PREVIEW = "baby_wake_preview"
        private const val EXTRA_WAKE_ID = "baby_wake_id"
        private const val AUTO_SILENCE_MS = 60_000L

        fun cancelNotification(ctx: Context) {
            runCatching {
                ctx.getSystemService(NotificationManager::class.java)?.cancel(NOTIF_BABY_WAKE_ID)
            }
        }

        fun intentFor(ctx: Context, preview: Boolean, wakeId: String = ""): Intent =
            Intent(ctx, BabyWakeActivity::class.java).apply {
                putExtra(EXTRA_PREVIEW, preview)
                putExtra(EXTRA_WAKE_ID, wakeId)
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TOP or
                        Intent.FLAG_ACTIVITY_SINGLE_TOP
                )
            }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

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
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        setContentView(R.layout.activity_baby_wake)
        rootView = findViewById(R.id.baby_wake_root)
        gifCard = findViewById(R.id.baby_wake_gif_card)
        gifView = findViewById(R.id.baby_wake_gif)
        muteBtn = findViewById(R.id.baby_wake_mute_btn)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val loaded = runCatching {
                val src = ImageDecoder.createSource(resources, R.drawable.baby_wake_crying)
                val drawable = ImageDecoder.decodeDrawable(src)
                gifView.setImageDrawable(drawable)
                if (drawable is AnimatedImageDrawable) {
                    animatedGif = drawable
                    drawable.start()
                }
                true
            }.getOrDefault(false)
            if (!loaded) gifView.setImageResource(R.drawable.baby_wake_crying)
        } else {
            gifView.setImageResource(R.drawable.baby_wake_crying)
        }
        val hintView = findViewById<TextView>(R.id.baby_wake_hint)
        val comingBtn = findViewById<Button>(R.id.baby_wake_coming_btn)
        val pleaseBtn = findViewById<Button>(R.id.baby_wake_please_btn)

        preview = intent?.getBooleanExtra(EXTRA_PREVIEW, false) ?: false
        wakeId = intent?.getStringExtra(EXTRA_WAKE_ID).orEmpty()
        if (preview) {
            hintView.text = "미리보기 모드 · 실제 알림은 발송되지 않아요"
        }

        cancelNotification(this)
        applyImmersiveMode()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (preview) {
                    dismissNow("preview")
                }
            }
        })

        comingBtn.setOnClickListener { v ->
            runCatching { v.performHapticFeedback(HapticFeedbackConstants.CONFIRM) }
            dismissNow("coming")
        }

        pleaseBtn.setOnClickListener { v ->
            runCatching { v.performHapticFeedback(HapticFeedbackConstants.CONFIRM) }
            dismissNow("please")
        }

        muteBtn.setOnClickListener {
            if (alarmPlaying) {
                stopAlarmAndVibration()
            } else {
                startAlarmAndVibration()
            }
        }

        handler.post(flashRunnable)
        startAlarmAndVibration()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        preview = intent.getBooleanExtra(EXTRA_PREVIEW, false)
        wakeId = intent.getStringExtra(EXTRA_WAKE_ID).orEmpty()
        dismissed = false
        cancelNotification(this)
        applyImmersiveMode()
        startAlarmAndVibration()
    }

    override fun onResume() {
        super.onResume()
        cancelNotification(this)
        applyImmersiveMode()
    }

    private fun applyImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(
            WindowInsetsCompat.Type.statusBars() or WindowInsetsCompat.Type.navigationBars()
        )
    }

    private fun startAlarmAndVibration() {
        stopAlarmAndVibration()
        handler.removeCallbacks(autoSilenceRunnable)
        alarmPlaying = true
        updateMuteButton()

        runCatching {
            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_ALARM)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                val afd = resources.openRawResourceFd(R.raw.baby_wake_siren)
                setDataSource(afd.fileDescriptor, afd.startOffset, afd.length)
                afd.close()
                isLooping = true
                prepare()
                start()
            }
            mediaPlayer = mp
        }

        runCatching {
            val vib = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                getSystemService(VibratorManager::class.java)?.defaultVibrator
            } else {
                @Suppress("DEPRECATION")
                getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
            }
            vibrator = vib
            val pattern = longArrayOf(0, 450, 220, 450, 220)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && vib != null) {
                val effect = VibrationEffect.createWaveform(pattern, 0)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    val attrs = VibrationAttributes.createForUsage(VibrationAttributes.USAGE_ALARM)
                    vib.vibrate(effect, attrs)
                } else {
                    @Suppress("DEPRECATION")
                    vib.vibrate(effect)
                }
            } else {
                @Suppress("DEPRECATION")
                vib?.vibrate(pattern, 0)
            }
        }

        handler.postDelayed(autoSilenceRunnable, AUTO_SILENCE_MS)
    }

    private fun stopAlarmAndVibration() {
        handler.removeCallbacks(autoSilenceRunnable)
        alarmPlaying = false
        val mp = mediaPlayer
        mediaPlayer = null
        if (mp != null) {
            runCatching { if (mp.isPlaying) mp.stop() }
            runCatching { mp.release() }
        }
        runCatching { vibrator?.cancel() }
        if (::muteBtn.isInitialized) updateMuteButton()
    }

    private fun updateMuteButton() {
        muteBtn.text = if (alarmPlaying) "🔇 소리만 먼저 끄기" else "🔊 삐용삐용 다시 울리기"
    }

    private fun dismissNow(choice: String = "coming") {
        if (dismissed) return
        dismissed = true
        handler.removeCallbacks(flashRunnable)
        stopAlarmAndVibration()
        cancelNotification(this)

        if (!preview) {
            val idToAck = wakeId
            val appCtx = applicationContext
            io.execute {
                runCatching {
                    val refresh = BackupPrefs.refreshToken(appCtx) ?: return@runCatching
                    val api = BackupApi(BackupPrefs.baseUrl(appCtx), appCtx.contentResolver)
                    val access = api.refreshAccessToken(refresh) ?: return@runCatching
                    api.ackBabyWake(access, idToAck, choice)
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

    override fun onDestroy() {
        dismissed = true
        handler.removeCallbacks(flashRunnable)
        runCatching { animatedGif?.stop() }
        animatedGif = null
        stopAlarmAndVibration()
        cancelNotification(this)
        io.shutdown()
        super.onDestroy()
    }
}
