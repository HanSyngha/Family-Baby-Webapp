package me.synology.syngha.peanutfamily

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.ContentUris
import android.content.Context
import android.provider.MediaStore
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import androidx.core.content.pm.PackageInfoCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

/**
 * 백그라운드 백업 워커.
 * 신규 미디어(커서 이후) → 해시 → 중복 체크 → 개인공간 업로드. 진행률은 Foreground 알림.
 */
class BackupWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    private val ctx get() = applicationContext

    // 조각 올리기를 이어 보내기 위한 기록(해시:크기 → 서버 세션). 서버가 세션을 2시간 보관한다.
    private val chunkResume get() = ctx.getSharedPreferences("peanut_backup_chunks", Context.MODE_PRIVATE)
    private val shouldStop: () -> Boolean = { isStopped || BackupPrefs.stopRequested(ctx) }

    // 올렸지만 서버 갤러리에 등록됐는지 아직 확인 못 한 항목("v:<id>"/"p:<id>" → "보낸 시각|이름|형식").
    // 서버는 파일을 받으면 바로 '받았다'고 답하고 등록(썸네일·영상 처리)은 그 뒤에 한다. 그 사이 처리 실패나
    // 서버 재시작이 있으면 파일이 갤러리에 없는데 폰은 백업된 줄 알게 된다 → 등록을 확인한 뒤에만 '백업됨'으로 적는다.
    private val sent get() = ctx.getSharedPreferences("peanut_backup_sent", Context.MODE_PRIVATE)
    private fun sentKey(id: Long, isVideo: Boolean) = (if (isVideo) "v:" else "p:") + id
    private fun rememberSent(item: MediaItem) {
        sent.edit().putString(sentKey(item.id, item.isVideo), "${now()}|${item.displayName}|${item.mimeType}").apply()
    }

    /**
     * 지난 회차에 올린 항목이 서버에 등록됐는지 확인한다. 등록됐으면 '백업됨'으로 적고,
     * 30분이 지나도 없으면(처리 실패·서버 재시작으로 유실) 다시 올린다.
     */
    private fun confirmSent(api: BackupApi, token: String, hasLocation: Boolean) {
        for ((key, raw) in sent.all) {
            if (shouldStop()) return
            val parts = (raw as? String)?.split('|', limit = 3) ?: continue
            val at = parts.getOrNull(0)?.toLongOrNull() ?: continue
            if (now() - at < CONFIRM_AFTER_MS) continue
            val isVideo = key.startsWith("v:")
            val id = key.substring(2).toLongOrNull() ?: continue
            try {
                val base = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
                val readUri = MediaScanner.readUri(ContentUris.withAppendedId(base, id), hasLocation)
                val size = MediaScanner.sizeOf(ctx.contentResolver, readUri)
                if (size == null) { sent.edit().remove(key).apply(); continue }    // 폰에서 지워진 파일
                val hash = QuickHash.compute(ctx.contentResolver, readUri, size)
                when (api.isDuplicate(token, hash)) {
                    true -> { VerifiedStore.mark(ctx, id, isVideo); sent.edit().remove(key).apply() }
                    false -> {
                        val code = api.uploadSmart(token, readUri, parts.getOrElse(1) { "file" }, parts.getOrElse(2) { if (isVideo) "video/mp4" else "image/jpeg" }, size, hash, chunkResume, shouldStop)
                        if (code in 200..299) sent.edit().putString(key, "${now()}|${parts.getOrElse(1) { "file" }}|${parts.getOrElse(2) { "" }}").apply()
                    }
                    null -> {}   // 확인 실패 → 다음 회차에 다시
                }
            } catch (e: Exception) { /* 다음 회차에 다시 */ }
        }
    }

    companion object {
        // 주기(periodic) 작업과 '지금 백업'(oneshot)은 유니크 이름이 달라 동시에 돌 수 있다.
        // 둘 다 같은 포그라운드 알림 id(42)로 setForeground를 호출하면, 한쪽이 끝날 때 공유 알림/
        // 포그라운드 상태가 내려가며 다른 쪽 워커가 OS에 의해 중단된다(=백업 멈춤, 토글해야 재개).
        // → 프로세스 전역 플래그로 한 번에 하나만 루프를 돌게 직렬화한다.
        private val running = java.util.concurrent.atomic.AtomicBoolean(false)

        // 전체 대조 스윕의 회차당 시간 예산. WorkManager 포그라운드 작업은 10분 근처에서
        // 잘리므로, 업로드 루프가 쓴 시간까지 감안해 넉넉히 남긴다.
        private const val SWEEP_BUDGET_MS = 4 * 60 * 1000L
        /** 올린 뒤 이만큼 지나도 서버에 없으면 유실로 보고 다시 올린다(영상 처리 시간 여유) */
        private const val CONFIRM_AFTER_MS = 30 * 60 * 1000L
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        if (!BackupPrefs.enabled(ctx)) return@withContext Result.success()

        // 이미 다른 백업 워커가 실행 중이면 충돌 방지를 위해 즉시 종료(다음 주기에 이어서).
        if (!running.compareAndSet(false, true)) return@withContext Result.success()
        try {
            return@withContext runBackup()
        } finally {
            running.set(false)
        }
    }

    private suspend fun runBackup(): Result = withContext(Dispatchers.IO) {
        BackupPrefs.resetStaleSweepOnce(ctx)

        val refresh = BackupPrefs.refreshToken(ctx)
        if (refresh == null) {
            BackupPrefs.setState(ctx, now(), 0, false, "로그인 필요")
            return@withContext Result.success()
        }

        val api = BackupApi(BackupPrefs.baseUrl(ctx), ctx.contentResolver)
        var access = api.refreshAccessToken(refresh)
        if (access == null) {
            if (api.lastRefreshStatus == 401) {
                // 서버가 refresh token을 거부(폐기/무효). 지워 두면 다음 앱 실행 때 WebView가 새로 등록한다.
                BackupPrefs.setRefreshToken(ctx, null)
                BackupPrefs.setState(ctx, now(), 0, false, "로그인 필요(앱을 한 번 열어주세요)")
                return@withContext Result.success()
            }
            // 토큰 갱신 실패(네트워크 등). retry()의 백오프 무한루프 대신 종료 — 다음 주기(15분)에 재시도.
            BackupPrefs.setState(ctx, now(), 0, false, "토큰 갱신 실패(네트워크)")
            return@withContext Result.success()
        }

        confirmSent(api, access, hasLocationPermission())

        // 커서 최초 초기화: 기존 전체 백업 옵션이 아니면 '지금'부터
        if (!BackupPrefs.cursorInitialized(ctx)) {
            BackupPrefs.setCursor(ctx, if (BackupPrefs.backupExisting(ctx)) 0L else now() / 1000)
        }

        val items = MediaScanner.newItems(
            ctx.contentResolver,
            BackupPrefs.folders(ctx),
            BackupPrefs.includeVideos(ctx),
            BackupPrefs.cursor(ctx)
        )
        if (items.isEmpty()) {
            BackupPrefs.setState(ctx, now(), 0, false, null)
            // 올릴 게 없다고 여기서 끝내면 안 된다 — 평소(신규 사진 없음)가 바로 전체 대조를
            // 진행할 수 있는 때다. 예전엔 여기서 반환해 스윕이 영영 돌지 않았다.
            // 위에서 null이면 이미 반환했으므로 여기선 non-null이 보장된다
            verifySweep(api, access, hasLocationPermission())
            reportProgress(api, access)
            return@withContext Result.success()
        }

        try {
            setForeground(foregroundInfo(0, items.size))
        } catch (_: Exception) { /* 권한/상태에 따라 무시 */ }

        val hasLocation = hasLocationPermission()
        val verifiedPhotos = VerifiedStore.idsOf(ctx, false)
        val verifiedVideos = VerifiedStore.idsOf(ctx, true)

        var done = 0
        var advance = true          // 첫 실패 전까지만 커서 전진(실패분은 다음 회차 재시도)
        var lastError: String? = null

        for (item in items) {
            // 사용자가 '중지' 눌렀거나 WorkManager가 취소하면 즉시 중단(다음 회차에 이어서).
            if (isStopped || BackupPrefs.stopRequested(ctx)) {
                BackupPrefs.setStopRequested(ctx, false)
                BackupPrefs.setState(ctx, now(), items.size - done, false, "백업 중지됨")
                return@withContext Result.success()
            }
            // 이미 서버에 있다고 확인된 항목은 파일을 읽지 않고 지나간다. 커서가 0(기존 사진 전부 백업)이면
            // date_added NULL 항목(dateAdded=0)은 커서를 전진시키지 못해 회차마다 처음부터 다시 오는데,
            // 여기서 거르지 않으면 수만 장을 매번 다시 해싱하느라 영영 앞으로 못 간다.
            if ((if (item.isVideo) verifiedVideos else verifiedPhotos).contains(item.id) || sent.contains(sentKey(item.id, item.isVideo))) {
                if (advance) BackupPrefs.setCursor(ctx, item.dateAdded)
                done++
                continue
            }
            try {
                runCatching { setForeground(foregroundInfo(done, items.size)) }
                val token = access ?: break   // 토큰이 사라졌으면(재발급 실패) 중단, 다음 회차 재시도
                val readUri = MediaScanner.readUri(item.uri, hasLocation)
                val realSize = MediaScanner.sizeOf(ctx.contentResolver, readUri) ?: item.size
                val hash = QuickHash.compute(ctx.contentResolver, readUri, realSize)

                val already = api.isDuplicate(token, hash) == true
                if (!already) {
                    var code = api.uploadSmart(token, readUri, item.displayName, item.mimeType, realSize, hash, chunkResume, shouldStop)
                    if (code == 401) {  // access 만료 → 1회 재발급 후 재시도
                        access = api.refreshAccessToken(refresh)
                        val renewed = access
                        code = if (renewed != null) api.uploadSmart(renewed, readUri, item.displayName, item.mimeType, realSize, hash, chunkResume, shouldStop) else 401
                    }
                    if (code == BackupApi.STOPPED) {    // 중지 요청 — 실패가 아니다. 보낸 조각은 다음 회차에 이어서 쓴다
                        BackupPrefs.setStopRequested(ctx, false)
                        BackupPrefs.setState(ctx, now(), items.size - done, false, "백업 중지됨")
                        return@withContext Result.success()
                    }
                    if (code !in 200..299) {
                        lastError = "업로드 실패(HTTP $code): ${item.displayName}"
                        advance = false
                        continue
                    }
                }
                // 이미 존재(중복)면 서버에 원본이 있다는 게 확인된 것 → 바로 남긴다.
                // 방금 올린 것은 서버가 등록을 마쳤는지 다음 회차에 확인한 뒤에 남긴다(confirmSent).
                if (already) VerifiedStore.mark(ctx, item.id, item.isVideo) else rememberSent(item)
                chunkResume.edit().remove(BackupApi.resumeKey(hash, realSize)).apply()
                if (advance) BackupPrefs.setCursor(ctx, item.dateAdded)
                done++
                BackupPrefs.setState(ctx, now(), items.size - done, true, lastError)
            } catch (e: Exception) {
                lastError = "오류: ${e.message}"
                advance = false
            }
        }

        BackupPrefs.setState(ctx, now(), items.size - done, false, lastError)

        access?.let { token ->
            verifySweep(api, token, hasLocation)
            reportProgress(api, token)
        }
        Result.success()
    }

    /**
     * 전체 대조.
     *
     * 백업 커서는 '어디까지 올렸나'만 가리킨다. 앱을 깔기 전부터 폰에 있던 사진은 서버에 있어도
     * 기록이 없어 진행률이 실제보다 낮게 나온다. 그래서 전체를 훑으며 VerifiedStore를 채운다.
     * 서버에 없는 항목은 '기존 사진·영상도 전부 백업'이 켜져 있을 때만 여기서 올린다.
     *
     * - 날짜 커서를 쓰지 않는다: date_added가 NULL인 항목(삼성)은 날짜로 줄 세울 수 없다.
     *   매 회차 전체를 훑되 확인된 건 파일을 읽지 않고 지나가므로 빠르다.
     * - 완료는 '끝까지 훑었고 확인 실패가 하나도 없을 때'만. 네트워크·서버 오류를 '서버에 없음'으로
     *   치고 넘어가면 한 번의 장애가 영구히 낮은 진행률로 굳는다.
     */
    private suspend fun verifySweep(api: BackupApi, accessToken: String, hasLocation: Boolean) {
        if (BackupPrefs.sweepDone(ctx)) return
        val deadline = now() + SWEEP_BUDGET_MS
        val uploadMissing = BackupPrefs.backupExisting(ctx)
        var reachedEnd = true
        var hashMatched = 0
        var uploaded = 0
        var missing = 0      // 서버에 없음(올리지 않음 또는 서버가 거부)
        var errors = 0       // 확인 자체가 실패 → 다음 회차에 다시

        val nameSizeMatched = matchByNameSize(api, accessToken)
        if (nameSizeMatched == null) errors++

        try {
            val all = MediaScanner.newItems(
                ctx.contentResolver, BackupPrefs.folders(ctx), BackupPrefs.includeVideos(ctx), 0L
            )
            // 이미 확인된 항목(이름·크기 대조 포함)은 파일을 읽지 않고 지나간다 — 남은 것만 해시로.
            val verifiedPhotos = VerifiedStore.idsOf(ctx, false)
            val verifiedVideos = VerifiedStore.idsOf(ctx, true)
            for (item in all) {
                if ((if (item.isVideo) verifiedVideos else verifiedPhotos).contains(item.id)) continue
                if (sent.contains(sentKey(item.id, item.isVideo))) { reachedEnd = false; continue }   // 등록 확인 대기 중(confirmSent 담당)
                if (isStopped || BackupPrefs.stopRequested(ctx) || now() > deadline) {
                    reachedEnd = false
                    break
                }
                try {
                    val readUri = MediaScanner.readUri(item.uri, hasLocation)
                    val realSize = MediaScanner.sizeOf(ctx.contentResolver, readUri) ?: item.size
                    val hash = QuickHash.compute(ctx.contentResolver, readUri, realSize)
                    when (api.isDuplicate(accessToken, hash)) {
                        true -> { VerifiedStore.mark(ctx, item.id, item.isVideo); hashMatched++ }
                        null -> errors++
                        false -> if (!uploadMissing) missing++ else {
                            val code = api.uploadSmart(accessToken, readUri, item.displayName, item.mimeType, realSize, hash, chunkResume, shouldStop)
                            when {
                                code in 200..299 -> { rememberSent(item); uploaded++ }
                                // 서버가 받지 않는 형식 등 다시 해도 같은 결과 → 재시도 대상에서 뺀다
                                code in 400..499 && code != 401 && code != 408 && code != 429 -> missing++
                                else -> errors++
                            }
                        }
                    }
                } catch (e: Exception) {
                    errors++
                }
            }
        } catch (e: Exception) {
            errors++
        }
        if (reachedEnd && errors == 0) BackupPrefs.setSweepDone(ctx, true)
        BackupPrefs.setLastSweep(ctx, JSONObject()
            .put("at", now()).put("nameSize", nameSizeMatched ?: -1).put("hash", hashMatched)
            .put("uploaded", uploaded).put("missing", missing).put("errors", errors)
            .put("reachedEnd", reachedEnd).toString())
    }

    /**
     * 빠른 대조: 아직 확인 안 된 항목 전체를 (파일명, 크기)로 서버에 묶음 질의.
     * 재설치하면 대조 기록이 비는데, 한 장씩 해싱·질의하는 스윕은 회차당 4분 예산이라 수만 장이면
     * 며칠이 걸려 홈 진행률이 0%에 멈춘 것처럼 보였다. 여기서 대부분을 몇 초 만에 채우고,
     * 이름·크기가 안 맞는 나머지만 아래 해시 스윕이 확인한다.
     * 확인된 개수를 돌려준다. 실패(네트워크·서버 오류)면 null — 스윕을 완료로 찍지 않게.
     */
    private fun matchByNameSize(api: BackupApi, accessToken: String): Int? {
        return try {
            val verifiedPhotos = VerifiedStore.idsOf(ctx, false)
            val verifiedVideos = VerifiedStore.idsOf(ctx, true)
            val pending = MediaScanner.newItems(
                ctx.contentResolver, BackupPrefs.folders(ctx), BackupPrefs.includeVideos(ctx), 0L
            ).filter { !(if (it.isVideo) verifiedVideos else verifiedPhotos).contains(it.id) }
            var matched = 0
            for (chunk in pending.chunked(500)) {
                if (isStopped) return null
                val found = api.matchByNameSize(accessToken, chunk) ?: return null
                VerifiedStore.markAll(ctx, found.mapNotNull { chunk.getOrNull(it) })
                matched += found.size
            }
            matched
        } catch (e: Exception) {
            null
        }
    }

    /** 폰에만 있는 숫자(로컬 총 개수)를 서버에 올려 웹 홈에서도 진행률을 볼 수 있게. */
    private fun reportProgress(api: BackupApi, accessToken: String) {
        try {
            val p = MediaScanner.progress(
                ctx.contentResolver,
                BackupPrefs.folders(ctx),
                BackupPrefs.includeVideos(ctx),
                VerifiedStore.idsOf(ctx, false),
                VerifiedStore.idsOf(ctx, true)
            )
            val pkg = ctx.packageManager.getPackageInfo(ctx.packageName, 0)
            val diag = JSONObject()
                .put("app", PackageInfoCompat.getLongVersionCode(pkg))
                .put("sweepDone", BackupPrefs.sweepDone(ctx))
                .put("backupExisting", BackupPrefs.backupExisting(ctx))
                .put("lastSweep", BackupPrefs.lastSweep(ctx)?.let { JSONObject(it) } ?: JSONObject.NULL)
            api.reportProgress(
                accessToken,
                p.photos.first, p.photos.second,
                p.videos.first, p.videos.second,
                android.os.Build.MODEL ?: "Android",
                diag
            )
        } catch (e: Exception) { /* 부가 기능 */ }
    }

    private fun hasLocationPermission() = ContextCompat.checkSelfPermission(
        ctx, Manifest.permission.ACCESS_MEDIA_LOCATION
    ) == PackageManager.PERMISSION_GRANTED

    private fun now() = System.currentTimeMillis()

    private fun foregroundInfo(done: Int, total: Int): ForegroundInfo {
        val channelId = "peanut_backup"
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && nm.getNotificationChannel(channelId) == null) {
            nm.createNotificationChannel(
                NotificationChannel(channelId, "백업", NotificationManager.IMPORTANCE_LOW)
            )
        }
        val notification = NotificationCompat.Builder(ctx, channelId)
            .setContentTitle("땅콩페밀리 백업 중")
            .setContentText("$done / $total")
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setOngoing(true)
            .setProgress(total, done, false)
            .build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(42, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(42, notification)
        }
    }
}
