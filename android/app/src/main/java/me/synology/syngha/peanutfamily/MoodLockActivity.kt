package me.synology.syngha.peanutfamily

import android.Manifest
import android.app.KeyguardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.ImageDecoder
import android.graphics.drawable.AnimatedImageDrawable
import android.location.Location
import android.location.LocationManager
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.view.HapticFeedbackConstants
import android.view.View
import android.view.WindowManager
import android.widget.Button
import android.widget.ImageView
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import java.io.File
import java.lang.ref.WeakReference
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * 화면을 켤 때 잠금화면 위에 띄우는 전체 화면(몰입 모드) 「땅콩 기분」 선택창.
 * 5단계 땅콩 캐릭터(킹콩 → 뾰루퉁콩 → 시무룩콩 → 땅콩 → 싱싱난콩) 중 하나를 눌러야 닫힌다.
 * ACTION_SCREEN_OFF 선표시를 지원하므로 turnScreenOn/FLAG_TURN_SCREEN_ON은 사용하지 않는다.
 * 화해쏭은 화면이 실제로 켜져(isInteractive) 포커스를 받았을 때만 재생한다.
 */
class MoodLockActivity : AppCompatActivity() {

    private var preview = false
    private var showMood = true
    private var cardId = -1
    private var cardKey: String? = null
    private var cardMessage: String? = null
    private var withSong = false
    private var songWho = "namkong"
    private var songMutedByUser = false
    private var songPlaying = false
    private var songDownloading = false
    private var mediaPlayer: MediaPlayer? = null
    private var answered = false
    private var cardHandled = false
    private val io = Executors.newSingleThreadExecutor()
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var clockView: TextView
    private lateinit var dateView: TextView
    private lateinit var hintView: TextView
    private lateinit var songBtn: Button

    private val tick = object : Runnable {
        override fun run() {
            updateClock()
            handler.postDelayed(this, 15_000L)
        }
    }

    companion object {
        private const val EXTRA_PREVIEW = "mood_preview"
        private const val EXTRA_SHOW_MOOD = "mood_show_picker"
        private const val EXTRA_CARD_ID = "namkong_card_id"
        private const val EXTRA_CARD_KEY = "namkong_card_key"
        private const val EXTRA_CARD_MESSAGE = "namkong_card_message"
        private const val EXTRA_WITH_SONG = "namkong_with_song"
        private const val EXTRA_SONG_WHO = "namkong_song_who"

        @Volatile
        var isActive: Boolean = false
        @Volatile
        var activeCardId: Int = -1
        @Volatile
        private var activeInstance: WeakReference<MoodLockActivity>? = null

        fun deliverCardIfActive(card: MoodLockPrefs.PendingCard): Boolean {
            val act = activeInstance?.get() ?: return false
            if (!isActive || act.isFinishing || act.isDestroyed || act.preview) return false
            if (activeCardId == card.id) return true
            act.handler.post {
                if (!act.isFinishing && !act.isDestroyed && !act.preview) {
                    act.applyIncomingCard(card)
                }
            }
            return true
        }

        private val CARD_MESSAGES = mapOf(
            "apology" to "남콩 님께서 사과를 보내셨습니다",
            "heart" to "남콩 님께서 하트를 보내셨습니다",
            "spine" to "남콩 님께서 등꼴을 내 놓았습니다",
            "bow" to "남콩 님께서 엉덩이를 하늘 높이 들어 머리의 상대적 낮음을 표현하셨습니다",
            "bored" to "땅콩이 심심풀이 땅콩을 자처했습니다.",
            "lookup" to "짜리몽땅콩이 남콩을 올려다봅니다.",
            "massage" to "땅콩이 다리를 주물러달라고 내밉니다.",
            "lost" to "땅콩이 남콩이 없어 길을 잃었습니다."
        )

        private val CARD_BUTTON_LABELS = mapOf(
            "apology" to "🍎 남콩의 사과 받기",
            "heart" to "💗 남콩의 하트 받기",
            "spine" to "🦴 남콩의 등골 빨아먹기",
            "bow" to "🙇 남콩의 그랜절 받아주기",
            "bored" to "🥜 심심한 땅콩 놀아주기",
            "lookup" to "🥺 짜리몽땅콩 쓰담쓰담",
            "massage" to "💆 땅콩 다리 주물러주기",
            "lost" to "🏃 길 잃은 땅콩 데리러 가기"
        )

        fun intentFor(
            ctx: Context,
            preview: Boolean,
            showMood: Boolean = true,
            cardId: Int = -1,
            cardKey: String? = null,
            cardMessage: String? = null,
            withSong: Boolean = false,
            songWho: String = "namkong"
        ): Intent =
            Intent(ctx, MoodLockActivity::class.java).apply {
                putExtra(EXTRA_PREVIEW, preview)
                putExtra(EXTRA_SHOW_MOOD, showMood)
                putExtra(EXTRA_CARD_ID, cardId)
                putExtra(EXTRA_WITH_SONG, withSong)
                putExtra(EXTRA_SONG_WHO, songWho)
                if (!cardKey.isNullOrEmpty()) putExtra(EXTRA_CARD_KEY, cardKey)
                val resolvedMsg = cardMessage ?: cardKey?.let { CARD_MESSAGES[it] }
                if (!resolvedMsg.isNullOrEmpty()) putExtra(EXTRA_CARD_MESSAGE, resolvedMsg)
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
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        }

        setContentView(R.layout.activity_mood_lock)
        activeInstance = WeakReference(this)
        clockView = findViewById(R.id.mood_clock)
        dateView = findViewById(R.id.mood_date)
        hintView = findViewById(R.id.mood_hint)
        songBtn = findViewById(R.id.namkong_song_btn)

        applyIntentState(intent)
        applyImmersiveMode()

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (preview) {
                    stopSong()
                    finishAndRemoveTask()
                }
                // 실제 잠금화면 모드에서는 버튼/땅콩을 눌러야 닫힘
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

        handler.postDelayed(tick, 15_000L)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        stopSong()
        applyIntentState(intent)
        applyImmersiveMode()
        maybeStartSongOnScreenOn()
    }

    override fun onStart() {
        super.onStart()
        isActive = true
        activeInstance = WeakReference(this)
    }

    override fun onResume() {
        super.onResume()
        MoodLockService.cancelFullScreenNotification(this)
        updateClock()
        applyImmersiveMode()
        maybeStartSongOnScreenOn()
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyImmersiveMode()
            maybeStartSongOnScreenOn()
        }
    }

    override fun onStop() {
        isActive = false
        stopSong()
        super.onStop()
    }

    private fun applyIntentState(src: Intent?) {
        preview = src?.getBooleanExtra(EXTRA_PREVIEW, false) ?: false
        showMood = src?.getBooleanExtra(EXTRA_SHOW_MOOD, true) ?: true
        cardId = src?.getIntExtra(EXTRA_CARD_ID, -1) ?: -1
        cardKey = src?.getStringExtra(EXTRA_CARD_KEY)
        cardMessage = src?.getStringExtra(EXTRA_CARD_MESSAGE)
            ?: cardKey?.let { CARD_MESSAGES[it] }
        withSong = src?.getBooleanExtra(EXTRA_WITH_SONG, false) ?: false
        val rawWho = src?.getStringExtra(EXTRA_SONG_WHO)
        songWho = if (rawWho == "ddangkong" || rawWho == "namkong") {
            rawWho
        } else {
            MoodLockPrefs.inferSongWho(cardKey)
        }
        songMutedByUser = false
        answered = false
        cardHandled = false
        activeCardId = cardId

        hintView.text = when {
            preview -> "미리보기 모드 · 저장되지 않아요 (아무 버튼이나 눌러 닫기)"
            !showMood && !cardKey.isNullOrEmpty() -> "위 [확인했어요]를 누르거나 기분을 남겨 닫을 수 있어요"
            else -> "땅콩이를 눌러 잠금을 풀어주세요"
        }

        setupNamkongCard()
        updateClock()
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

    private fun updateClock() {
        val now = Date()
        clockView.text = SimpleDateFormat("HH:mm", Locale.KOREA).format(now)
        dateView.text = SimpleDateFormat("M월 d일 E요일", Locale.KOREA).format(now)
    }

    private fun setupNamkongCard() {
        val box = findViewById<View>(R.id.namkong_card_box)
        val img = findViewById<ImageView>(R.id.namkong_gif)
        val msg = findViewById<TextView>(R.id.namkong_message)
        val okBtn = findViewById<Button>(R.id.namkong_ok_btn)
        val moodSection = findViewById<View>(R.id.mood_picker_section)

        val key = cardKey
        if (key.isNullOrEmpty()) {
            box.visibility = View.GONE
            okBtn.visibility = View.GONE
            songBtn.visibility = View.GONE
            moodSection.visibility = View.VISIBLE
            activeCardId = -1
            return
        }
        val resId = when (key) {
            "apology" -> R.drawable.namkong_apology
            "heart" -> R.drawable.namkong_heart
            "spine" -> R.drawable.namkong_spine
            "bow" -> R.drawable.namkong_bow
            "bored" -> R.drawable.namkong_bored
            "lookup" -> R.drawable.namkong_lookup
            "massage" -> R.drawable.namkong_massage
            "lost" -> R.drawable.namkong_lost
            else -> {
                box.visibility = View.GONE
                okBtn.visibility = View.GONE
                songBtn.visibility = View.GONE
                moodSection.visibility = View.VISIBLE
                activeCardId = -1
                return
            }
        }

        // 남콩 카드가 도착한 경우 기분 선택 구역을 숨기고 카드 + 전용 버튼만 보여준다.
        moodSection.visibility = View.GONE
        box.visibility = View.VISIBLE
        msg.text = cardMessage ?: CARD_MESSAGES[key].orEmpty()

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            val loaded = runCatching {
                val src = ImageDecoder.createSource(resources, resId)
                val drawable = ImageDecoder.decodeDrawable(src)
                img.setImageDrawable(drawable)
                if (drawable is AnimatedImageDrawable) drawable.start()
                true
            }.getOrDefault(false)
            if (!loaded) img.setImageResource(resId)
        } else {
            img.setImageResource(resId)
        }

        if (withSong) {
            songBtn.visibility = View.VISIBLE
            updateSongButton()
            songBtn.setOnClickListener {
                if (songPlaying) {
                    songMutedByUser = true
                    stopSong()
                } else {
                    songMutedByUser = false
                    startSongIfNeeded()
                }
            }
        } else {
            songBtn.visibility = View.GONE
            songBtn.setOnClickListener(null)
        }

        okBtn.text = CARD_BUTTON_LABELS[key] ?: "확인했어요"
        okBtn.visibility = View.VISIBLE
        okBtn.setOnClickListener { v ->
            if (answered) return@setOnClickListener
            answered = true
            stopSong()
            runCatching { v.performHapticFeedback(HapticFeedbackConstants.CONFIRM) }
            consumeCardIfNeeded()
            dismissKeyguardAndFinish()
        }
    }

    private fun updateSongButton() {
        val label = if (songWho == "ddangkong") "오 슉슉남콩" else "화해쏭"
        songBtn.text = if (songPlaying) "🔊 $label 끄기" else "🔇 $label 다시 듣기"
    }

    private fun isScreenInteractive(): Boolean {
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return true
        return pm.isInteractive
    }

    private fun maybeStartSongOnScreenOn() {
        if (!withSong || songMutedByUser || answered || songPlaying) return
        if (!isScreenInteractive()) return
        startSongIfNeeded()
    }

    private fun startSongIfNeeded() {
        if (!withSong || answered || songPlaying || cardKey.isNullOrEmpty()) return
        val safeWho = if (songWho == "ddangkong") "ddangkong" else "namkong"
        val songFile = File(filesDir, "song-$safeWho.m4a")
        if (songFile.exists() && songFile.length() > 0L) {
            playSongFile(songFile)
            return
        }
        if (songDownloading) return
        songDownloading = true
        val appCtx = applicationContext
        io.execute {
            val ok = runCatching {
                val refresh = BackupPrefs.refreshToken(appCtx) ?: return@runCatching false
                val api = BackupApi(BackupPrefs.baseUrl(appCtx), appCtx.contentResolver)
                val access = api.refreshAccessToken(refresh) ?: return@runCatching false
                api.downloadNamkongSong(access, songFile, safeWho)
            }.getOrDefault(false)
            handler.post {
                songDownloading = false
                if (ok && isActive && !answered && !songMutedByUser && isScreenInteractive() && withSong) {
                    playSongFile(songFile)
                }
            }
        }
    }

    private fun playSongFile(file: File) {
        stopSong()
        runCatching {
            val mp = MediaPlayer().apply {
                setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                        .build()
                )
                setDataSource(file.absolutePath)
                isLooping = true
                prepare()
                start()
            }
            mediaPlayer = mp
            songPlaying = true
            updateSongButton()
        }
    }

    private fun stopSong() {
        val mp = mediaPlayer
        mediaPlayer = null
        songPlaying = false
        if (mp != null) {
            runCatching { if (mp.isPlaying) mp.stop() }
            runCatching { mp.release() }
        }
        if (::songBtn.isInitialized && withSong) {
            updateSongButton()
        }
    }

    private fun applyIncomingCard(card: MoodLockPrefs.PendingCard) {
        stopSong()
        showMood = false
        cardId = card.id
        cardKey = card.cardKey
        cardMessage = card.message
        withSong = card.withSong
        songWho = card.songWho
        songMutedByUser = false
        answered = false
        cardHandled = false
        activeCardId = card.id
        hintView.text = "위 버튼을 눌러 카드를 확인해 주세요"
        setupNamkongCard()
        applyImmersiveMode()
        maybeStartSongOnScreenOn()
    }

    private fun consumeCardIfNeeded() {
        if (preview || cardHandled || cardId <= 0) return
        cardHandled = true
        val idToMark = cardId
        val appCtx = applicationContext
        MoodLockPrefs.markCardConsumed(appCtx, idToMark)
        io.execute {
            try {
                runCatching {
                    val refresh = BackupPrefs.refreshToken(appCtx)
                    if (refresh == null) {
                        MoodLockPrefs.enqueueSeenCardId(appCtx, idToMark)
                        return@runCatching
                    }
                    val api = BackupApi(BackupPrefs.baseUrl(appCtx), appCtx.contentResolver)
                    val access = api.refreshAccessToken(refresh)
                    if (access == null) {
                        MoodLockPrefs.enqueueSeenCardId(appCtx, idToMark)
                        return@runCatching
                    }
                    val code = api.markNamkongCardSeen(access, idToMark)
                    if (code !in 200..299 && code != 400 && code != 404) {
                        MoodLockPrefs.enqueueSeenCardId(appCtx, idToMark)
                    }
                }
            } finally {
                MoodLockService.stopIfIdle(appCtx)
            }
        }
    }

    private fun dismissKeyguardAndFinish() {
        if (!preview) {
            runCatching {
                val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && km != null) {
                    km.requestDismissKeyguard(this, null)
                }
            }
        }
        finishAndRemoveTask()
    }

    private fun onMoodPicked(view: View, moodKey: String) {
        if (answered) return
        answered = true
        stopSong()
        runCatching { view.performHapticFeedback(HapticFeedbackConstants.CONFIRM) }

        if (!preview) {
            consumeCardIfNeeded()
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
        }

        dismissKeyguardAndFinish()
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
        isActive = false
        activeCardId = -1
        if (activeInstance?.get() === this) activeInstance = null
        MoodLockService.cancelFullScreenNotification(this)
        stopSong()
        handler.removeCallbacks(tick)
        io.shutdown()
        super.onDestroy()
    }
}
