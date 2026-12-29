package me.synology.syngha.peanutfamily

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.location.Location
import android.location.LocationManager
import android.media.MediaRecorder
import android.os.Build
import android.os.CancellationSignal
import android.os.IBinder
import android.os.SystemClock
import android.widget.Toast
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.Executors

/**
 * 「킹」 위젯 녹음 및 업로드 Foreground Service.
 * - 시작 시점 날짜/시각과 현재 위치(권한 있을 때만)를 기록
 * - MediaRecorder(.m4a, AAC 44.1kHz 96kbps)로 녹음
 * - 정지 요청 시 /api/king/recordings 로 업로드하고 완료 알림(탭하면 /king 열림)
 */
class KingRecordService : Service() {

    private var recorder: MediaRecorder? = null
    private var outputFile: File? = null
    private var startedElapsedMs = 0L
    private var recordedAtStr = ""
    @Volatile private var bestLat: Double? = null
    @Volatile private var bestLng: Double? = null
    private var locationCancel: CancellationSignal? = null
    private var isStopping = false
    private val io = Executors.newSingleThreadExecutor()

    companion object {
        private const val ACTION_START = "me.synology.syngha.peanutfamily.KING_START"
        private const val ACTION_STOP = "me.synology.syngha.peanutfamily.KING_STOP"
        private const val PREF_NAME = "peanut_king_widget"
        private const val KEY_RECORDING = "recording"

        private const val CHANNEL_REC = "peanut_king_recording"
        private const val CHANNEL_DONE = "peanut_king_done"
        private const val NOTIF_REC_ID = 71
        private const val NOTIF_DONE_ID = 72

        @Volatile
        private var recordingActive = false

        fun isRecordingNow(ctx: Context): Boolean =
            recordingActive || ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE).getBoolean(KEY_RECORDING, false)

        fun resetStaleRecordingFlag(ctx: Context) {
            if (!recordingActive) {
                ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_RECORDING, false)
                    .apply()
            }
        }

        private fun setRecordingFlag(ctx: Context, active: Boolean) {
            recordingActive = active
            ctx.getSharedPreferences(PREF_NAME, Context.MODE_PRIVATE).edit().putBoolean(KEY_RECORDING, active).apply()
            KingRecordWidgetProvider.updateAll(ctx, active)
        }

        fun startIntent(ctx: Context): Intent =
            Intent(ctx, KingRecordService::class.java).apply { action = ACTION_START }

        fun stopIntent(ctx: Context): Intent =
            Intent(ctx, KingRecordService::class.java).apply { action = ACTION_STOP }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> stopAndUpload()
            ACTION_START, null -> {
                if (recorder != null) {
                    stopAndUpload()
                } else {
                    startRecording()
                }
            }
        }
        return START_NOT_STICKY
    }

    private fun startRecording() {
        if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
            Toast.makeText(this, "마이크 권한이 필요해요", Toast.LENGTH_SHORT).show()
            setRecordingFlag(this, false)
            stopSelf()
            return
        }

        ensureChannels()
        val notif = buildRecordingNotification()
        val okFg = runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                var fgType = ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                if (hasLocationPermission()) {
                    fgType = fgType or ServiceInfo.FOREGROUND_SERVICE_TYPE_LOCATION
                }
                startForeground(NOTIF_REC_ID, notif, fgType)
            } else {
                startForeground(NOTIF_REC_ID, notif)
            }
        }.isSuccess
        if (!okFg) {
            Toast.makeText(this, "녹음 서비스를 시작하지 못했어요", Toast.LENGTH_SHORT).show()
            setRecordingFlag(this, false)
            stopSelf()
            return
        }

        // 오래된 임시 파일 정리(1일 지난 것)
        val dir = File(cacheDir, "king").apply { mkdirs() }
        val cutoff = System.currentTimeMillis() - 24 * 60 * 60 * 1000L
        dir.listFiles()?.forEach { f ->
            if (f.lastModified() < cutoff) runCatching { f.delete() }
        }

        val now = Date()
        recordedAtStr = SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(now)
        val fileName = "king_${SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(now)}.m4a"
        val file = File(dir, fileName)
        outputFile = file
        bestLat = null
        bestLng = null
        isStopping = false

        grabLocation()

        val started = runCatching {
            val r = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                MediaRecorder(this)
            } else {
                @Suppress("DEPRECATION")
                MediaRecorder()
            }
            r.setAudioSource(MediaRecorder.AudioSource.MIC)
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4)
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC)
            r.setAudioSamplingRate(44100)
            r.setAudioEncodingBitRate(96000)
            r.setOutputFile(file.absolutePath)
            r.prepare()
            r.start()
            recorder = r
            startedElapsedMs = SystemClock.elapsedRealtime()
        }.isSuccess

        if (!started) {
            runCatching { recorder?.release() }
            recorder = null
            runCatching { file.delete() }
            setRecordingFlag(this, false)
            Toast.makeText(this, "녹음 시작에 실패했어요", Toast.LENGTH_SHORT).show()
            stopSelf()
            return
        }

        setRecordingFlag(this, true)

        io.execute {
            runCatching {
                val refresh = BackupPrefs.refreshToken(applicationContext) ?: return@runCatching
                val api = BackupApi(BackupPrefs.baseUrl(applicationContext), contentResolver)
                val access = api.refreshAccessToken(refresh) ?: return@runCatching
                api.sendKingAlert(access)
            }
        }
    }

    private fun stopAndUpload() {
        if (isStopping) return
        isStopping = true
        runCatching { locationCancel?.cancel() }
        locationCancel = null

        val r = recorder
        recorder = null
        val file = outputFile
        outputFile = null
        val durationSec = if (startedElapsedMs > 0L) {
            ((SystemClock.elapsedRealtime() - startedElapsedMs) / 100.0).toLong() / 10.0
        } else {
            0.0
        }
        val recordedAt = recordedAtStr.ifEmpty {
            SimpleDateFormat("yyyy-MM-dd HH:mm:ss", Locale.US).format(Date())
        }
        val lat = bestLat
        val lng = bestLng

        setRecordingFlag(this, false)

        val stoppedOk = if (r != null) {
            val ok = runCatching {
                r.stop()
                true
            }.getOrDefault(false)
            runCatching { r.reset() }
            runCatching { r.release() }
            ok
        } else {
            false
        }

        if (!stoppedOk || file == null || !file.exists() || file.length() <= 0L) {
            runCatching { file?.delete() }
            notifyDone("킹 녹음 취소됨", "녹음이 너무 짧아 저장하지 않았어요", false)
            stopSelf()
            return
        }

        // 업로드 중 알림으로 전환(DATA_SYNC)
        val uploadingNotif = buildUploadingNotification()
        runCatching {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIF_REC_ID, uploadingNotif, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                startForeground(NOTIF_REC_ID, uploadingNotif)
            }
        }

        io.execute {
            try {
                val refresh = BackupPrefs.refreshToken(applicationContext)
                if (refresh == null) {
                    notifyDone("킹 녹음 업로드 실패", "앱을 한 번 열어 로그인해 주세요", false)
                    return@execute
                }
                val api = BackupApi(BackupPrefs.baseUrl(applicationContext), contentResolver)
                val access = api.refreshAccessToken(refresh)
                if (access == null) {
                    notifyDone("킹 녹음 업로드 실패", "네트워크를 확인해 주세요", false)
                    return@execute
                }
                val code = api.uploadKingRecording(access, file, recordedAt, durationSec, lat, lng)
                if (code in 200..299) {
                    runCatching { file.delete() }
                    val locText = if (lat != null && lng != null) " · 위치 포함" else ""
                    val durText = if (durationSec > 0) "${durationSec}초" else "저장됨"
                    notifyDone("킹 녹음 저장 완료", "$durText$locText · 글자 변환 대기 중", true)
                } else {
                    notifyDone("킹 녹음 업로드 실패", "서버 응답 오류(HTTP $code)", false)
                }
            } catch (_: Exception) {
                notifyDone("킹 녹음 업로드 실패", "업로드 중 오류가 났어요", false)
            } finally {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
        }
    }

    private fun grabLocation() {
        if (!hasLocationPermission()) return
        val lm = getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return
        runCatching {
            val providers = listOfNotNull(
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) LocationManager.FUSED_PROVIDER else null,
                LocationManager.GPS_PROVIDER,
                LocationManager.NETWORK_PROVIDER
            )
            var freshest: Location? = null
            for (p in providers) {
                val loc = runCatching { lm.getLastKnownLocation(p) }.getOrNull() ?: continue
                if (freshest == null || loc.time > freshest.time) freshest = loc
            }
            if (freshest != null) {
                bestLat = freshest.latitude
                bestLng = freshest.longitude
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                val signal = CancellationSignal()
                locationCancel = signal
                val provider = if (lm.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    LocationManager.GPS_PROVIDER
                } else {
                    LocationManager.NETWORK_PROVIDER
                }
                lm.getCurrentLocation(provider, signal, mainExecutor) { loc ->
                    if (loc != null) {
                        bestLat = loc.latitude
                        bestLng = loc.longitude
                    }
                }
            }
        }
    }

    private fun hasPermission(perm: String): Boolean =
        ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED

    private fun hasLocationPermission(): Boolean =
        hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
            hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)

    private fun ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
        val nm = getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL_REC) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_REC, "킹 녹음 중", NotificationManager.IMPORTANCE_LOW)
            )
        }
        if (nm.getNotificationChannel(CHANNEL_DONE) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_DONE, "킹 녹음 완료", NotificationManager.IMPORTANCE_DEFAULT)
            )
        }
    }

    private fun buildRecordingNotification(): Notification {
        val stopPending = PendingIntent.getService(
            this,
            3101,
            stopIntent(this),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        return NotificationCompat.Builder(this, CHANNEL_REC)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle("킹 녹음 중")
            .setContentText("위젯이나 아래 버튼을 누르면 끝내고 저장해요")
            .setOngoing(true)
            .setUsesChronometer(true)
            .setOnlyAlertOnce(true)
            .addAction(0, "녹음 끝", stopPending)
            .setContentIntent(stopPending)
            .build()
    }

    private fun buildUploadingNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_REC)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle("킹 녹음 올리는 중")
            .setContentText("날짜·위치와 함께 저장하고 있어요")
            .setOngoing(true)
            .setProgress(0, 0, true)
            .setOnlyAlertOnce(true)
            .build()

    private fun notifyDone(title: String, message: String, openKing: Boolean) {
        ensureChannels()
        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            if (openKing) putExtra("open_path", "/king")
        }
        val pi = PendingIntent.getActivity(
            this,
            3102,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val n = NotificationCompat.Builder(this, CHANNEL_DONE)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle(title)
            .setContentText(message)
            .setContentIntent(pi)
            .setAutoCancel(true)
            .build()
        runCatching {
            getSystemService(NotificationManager::class.java).notify(NOTIF_DONE_ID, n)
        }
    }

    override fun onDestroy() {
        runCatching { locationCancel?.cancel() }
        runCatching { recorder?.release() }
        recorder = null
        setRecordingFlag(this, false)
        io.shutdown()
        super.onDestroy()
    }
}
