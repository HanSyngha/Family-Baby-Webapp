package me.synology.syngha.peanutfamily

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.Manifest
import android.content.ContentUris
import android.content.pm.PackageManager
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import android.net.Uri
import android.os.Build
import android.provider.OpenableColumns
import androidx.core.app.NotificationCompat
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.OutOfQuotaPolicy
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import androidx.work.workDataOf
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.util.UUID

/**
 * 홈 화면 위젯에서 선택한 사진/영상을 백그라운드로 올리는 워커.
 * - TARGET_FAMILY: 땅콩패밀리 공유(visibility='shared')로 업로드
 * - TARGET_PEANUT: 땅콩패밀리 공유로 올린 뒤 처리 완료(check-duplicate로 id 획득)를 기다렸다가
 *   POST /api/media/copy-to-peanut (100개씩)으로 땅콩땅콩에도 게시.
 */
class WidgetUploadWorker(ctx: Context, params: WorkerParameters) : CoroutineWorker(ctx, params) {

    private val ctx get() = applicationContext
    private val chunkResume get() = ctx.getSharedPreferences("peanut_widget_chunks", Context.MODE_PRIVATE)

    companion object {
        const val TARGET_FAMILY = "family"
        const val TARGET_PEANUT = "peanut"

        private const val KEY_JOB_ID = "job_id"
        private const val KEY_TARGET = "target"
        private const val UNIQUE_WORK = "peanut_widget_upload"
        private const val JOBS_DIR = "widget_upload_jobs"

        private const val CHANNEL_PROGRESS = "peanut_widget_upload"
        private const val CHANNEL_RESULT = "peanut_widget_upload_done"
        private const val NOTIF_PROGRESS_ID = 43
        private const val NOTIF_LOGIN_ID = 44

        private const val POLL_INTERVAL_MS = 3_000L
        private const val POLL_TIMEOUT_MS = 5 * 60 * 1000L

        fun enqueue(ctx: Context, target: String, uris: List<Uri>) {
            val jobId = UUID.randomUUID().toString()
            val dir = File(ctx.filesDir, JOBS_DIR).apply { mkdirs() }
            val arr = JSONArray()
            for (u in uris) arr.put(u.toString())
            File(dir, "$jobId.json").writeText(arr.toString())

            val req = OneTimeWorkRequestBuilder<WidgetUploadWorker>()
                .setInputData(workDataOf(KEY_JOB_ID to jobId, KEY_TARGET to target))
                .setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST)
                .setConstraints(
                    Constraints.Builder()
                        .setRequiredNetworkType(NetworkType.CONNECTED)
                        .build()
                )
                .build()

            WorkManager.getInstance(ctx).enqueueUniqueWork(
                UNIQUE_WORK,
                ExistingWorkPolicy.APPEND_OR_REPLACE,
                req
            )
        }

        fun targetLabel(target: String): String =
            if (target == TARGET_PEANUT) "땅콩땅콩" else "땅콩패밀리"

        fun notifyNeedLogin(ctx: Context) {
            ensureChannels(ctx)
            val openApp = PendingIntent.getActivity(
                ctx,
                1001,
                Intent(ctx, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val n = NotificationCompat.Builder(ctx, CHANNEL_RESULT)
                .setSmallIcon(R.drawable.ic_stat_peanut)
                .setContentTitle("땅콩패밀리")
                .setContentText("앱을 한 번 열어 로그인해 주세요")
                .setContentIntent(openApp)
                .setAutoCancel(true)
                .build()
            runCatching {
                ctx.getSystemService(NotificationManager::class.java).notify(NOTIF_LOGIN_ID, n)
            }
        }

        private fun ensureChannels(ctx: Context) {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL_PROGRESS) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_PROGRESS, "위젯 올리기 진행", NotificationManager.IMPORTANCE_LOW)
                )
            }
            if (nm.getNotificationChannel(CHANNEL_RESULT) == null) {
                nm.createNotificationChannel(
                    NotificationChannel(CHANNEL_RESULT, "위젯 올리기 결과", NotificationManager.IMPORTANCE_DEFAULT)
                )
            }
        }

        private fun notifyResult(ctx: Context, title: String, message: String) {
            ensureChannels(ctx)
            val openApp = PendingIntent.getActivity(
                ctx,
                1002,
                Intent(ctx, MainActivity::class.java).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                },
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val n = NotificationCompat.Builder(ctx, CHANNEL_RESULT)
                .setSmallIcon(R.drawable.ic_stat_peanut)
                .setContentTitle(title)
                .setContentText(message)
                .setStyle(NotificationCompat.BigTextStyle().bigText(message))
                .setContentIntent(openApp)
                .setAutoCancel(true)
                .build()
            val notifId = 45 + ((System.currentTimeMillis() / 1000) % 1000).toInt()
            runCatching {
                ctx.getSystemService(NotificationManager::class.java).notify(notifId, n)
            }
        }
    }

    override suspend fun getForegroundInfo(): ForegroundInfo {
        val target = inputData.getString(KEY_TARGET) ?: TARGET_FAMILY
        return buildForegroundInfo("${targetLabel(target)}에 올리는 중", "", 0, 0, true)
    }

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val jobId = inputData.getString(KEY_JOB_ID) ?: return@withContext Result.success()
        val target = inputData.getString(KEY_TARGET) ?: TARGET_FAMILY
        val isPeanut = target == TARGET_PEANUT
        val label = targetLabel(target)
        val jobFile = File(File(ctx.filesDir, JOBS_DIR), "$jobId.json")

        val uris = try {
            if (!jobFile.exists()) emptyList()
            else {
                val arr = JSONArray(jobFile.readText())
                List(arr.length()) { Uri.parse(arr.getString(it)) }
            }
        } catch (_: Exception) {
            emptyList()
        }
        if (uris.isEmpty()) {
            jobFile.delete()
            return@withContext Result.success()
        }

        try {
            val refresh = BackupPrefs.refreshToken(ctx)
            if (refresh == null) {
                notifyNeedLogin(ctx)
                return@withContext Result.success()
            }

            val api = BackupApi(BackupPrefs.baseUrl(ctx), ctx.contentResolver)
            var access = api.refreshAccessToken(refresh)
            if (access == null) {
                if (api.lastRefreshStatus == 401) {
                    BackupPrefs.setRefreshToken(ctx, null)
                    notifyNeedLogin(ctx)
                } else {
                    notifyResult(ctx, "$label 올리기 실패", "서버에 연결할 수 없어요(네트워크를 확인해 주세요)")
                }
                return@withContext Result.success()
            }

            fun refreshToken(): String? {
                val next = api.refreshAccessToken(refresh)
                if (next == null && api.lastRefreshStatus == 401) {
                    BackupPrefs.setRefreshToken(ctx, null)
                    notifyNeedLogin(ctx)
                }
                access = next
                return next
            }

            val total = uris.size
            updateProgress("${label}에 올리는 중 0/$total", "", 0, total, false)

            var uploaded = 0
            var alreadyInFamily = 0
            var failed = 0
            var firstError: String? = null
            var authLost = false

            val readyIds = LinkedHashSet<Long>()
            val pendingHashes = LinkedHashMap<String, String>()

            for ((index, uri) in uris.withIndex()) {
                if (isStopped) break
                val token = access
                if (token == null) {
                    authLost = true
                    break
                }

                updateProgress("${label}에 올리는 중 ${index + 1}/$total", "", index, total, false)

                var tempFile: File? = null
                try {
                    // 사진 고르기 화면이 주는 uri는 위치(GPS)를 지운 사본이라, 같은 사진인데 해시가 달라져
                    // 이미 백업된 사진을 못 알아보고 위치도 빠진다. 권한이 있으면 같은 사진의 원본을 읽는다.
                    val uri = originalUri(uri)
                    val meta = resolveMeta(uri)
                    val workUri: Uri
                    val workSize: Long
                    if (meta.size != null && meta.size > 0L) {
                        workUri = uri
                        workSize = meta.size
                    } else {
                        val copied = copyToTemp(uri, meta.displayName)
                        if (copied == null || copied.length() <= 0L) {
                            failed++
                            if (firstError == null) firstError = "파일을 읽을 수 없어요"
                            continue
                        }
                        tempFile = copied
                        workUri = Uri.fromFile(copied)
                        workSize = copied.length()
                    }

                    val hash = QuickHash.compute(ctx.contentResolver, workUri, workSize)

                    var dup = api.checkDuplicate(token, hash, share = true)
                    if (dup?.httpCode == 401) {
                        val renewed = refreshToken()
                        if (renewed == null) {
                            authLost = true
                            break
                        }
                        dup = api.checkDuplicate(renewed, hash, share = true)
                    }

                    val dupId = dup?.existingId
                    if (dup != null && dup.httpCode in 200..299 && dup.duplicate && !dup.tombstone && dupId != null) {
                        if (dup.shared) uploaded++ else alreadyInFamily++
                        if (isPeanut) readyIds.add(dupId)
                        continue
                    }

                    val activeToken = access
                    if (activeToken == null) {
                        authLost = true
                        break
                    }
                    var code = api.uploadSmart(
                        activeToken, workUri, meta.displayName, meta.mimeType,
                        workSize, hash, chunkResume, { isStopped }, visibility = "shared"
                    )
                    if (code == 401) {
                        val renewed = refreshToken()
                        if (renewed == null) {
                            authLost = true
                            break
                        }
                        code = api.uploadSmart(
                            renewed, workUri, meta.displayName, meta.mimeType,
                            workSize, hash, chunkResume, { isStopped }, visibility = "shared"
                        )
                    }

                    when {
                        code in 200..299 -> {
                            uploaded++
                            chunkResume.edit().remove(BackupApi.resumeKey(hash, workSize)).apply()
                            if (isPeanut) {
                                val t = access
                                val immediate = t?.let { api.checkDuplicate(it, hash, share = false) }
                                if (immediate != null && immediate.httpCode in 200..299 &&
                                    immediate.duplicate && !immediate.tombstone && immediate.existingId != null
                                ) {
                                    readyIds.add(immediate.existingId)
                                } else {
                                    pendingHashes[hash] = meta.displayName
                                }
                            }
                        }
                        code == BackupApi.STOPPED -> break
                        else -> {
                            failed++
                            if (firstError == null) {
                                firstError = if (code == 0) "네트워크 오류" else "HTTP $code"
                            }
                        }
                    }
                } catch (e: Exception) {
                    failed++
                    if (firstError == null) firstError = e.message ?: "읽기 오류"
                } finally {
                    tempFile?.delete()
                }
            }

            if (authLost) {
                if (BackupPrefs.refreshToken(ctx) != null) {
                    notifyResult(ctx, "$label 올리기 실패", "인증 갱신에 실패했어요")
                }
                return@withContext Result.success()
            }

            if (!isPeanut) {
                val msg = buildFamilySummary(uploaded, alreadyInFamily, failed, firstError)
                val title = if (uploaded == 0 && alreadyInFamily == 0) "$label 올리기 실패" else "$label 올리기 완료"
                notifyResult(ctx, title, msg)
                return@withContext Result.success()
            }

            // 땅콩땅콩: 패밀리 처리 큐가 끝나 DB에 media id가 생길 때까지 대기 후 copy-to-peanut(100개씩)
            if (readyIds.isEmpty() && pendingHashes.isEmpty()) {
                notifyResult(ctx, "$label 올리기 실패", "올리지 못했어요(${firstError ?: "오류"})")
                return@withContext Result.success()
            }

            if (pendingHashes.isNotEmpty()) {
                val totalExpected = readyIds.size + pendingHashes.size
                val deadline = System.currentTimeMillis() + POLL_TIMEOUT_MS
                while (pendingHashes.isNotEmpty() && !isStopped && System.currentTimeMillis() < deadline) {
                    updateProgress(
                        "${label}에 올리는 중",
                        "서버 처리 기다리는 중 (${readyIds.size}/$totalExpected)",
                        readyIds.size, totalExpected, false
                    )
                    for (hash in pendingHashes.keys.toList()) {
                        if (isStopped) break
                        val t = access
                        if (t == null) {
                            authLost = true
                            break
                        }
                        var chk = api.checkDuplicate(t, hash, share = false)
                        if (chk?.httpCode == 401) {
                            val renewed = refreshToken()
                            if (renewed == null) {
                                authLost = true
                                break
                            }
                            chk = api.checkDuplicate(renewed, hash, share = false)
                        }
                        val foundId = chk?.existingId
                        if (chk != null && chk.httpCode in 200..299 &&
                            chk.duplicate && !chk.tombstone && foundId != null
                        ) {
                            readyIds.add(foundId)
                            pendingHashes.remove(hash)
                        }
                    }
                    if (authLost || pendingHashes.isEmpty()) break
                    delay(POLL_INTERVAL_MS)
                }
            }

            if (authLost) {
                if (BackupPrefs.refreshToken(ctx) != null) {
                    notifyResult(ctx, "$label 올리기 실패", "인증 갱신에 실패했어요")
                }
                return@withContext Result.success()
            }

            var copied = 0
            var peanutDupes = 0
            val copyErrors = ArrayList<String>()

            if (readyIds.isNotEmpty() && !isStopped) {
                updateProgress("${label}에 올리는 중", "땅콩땅콩에 게시하는 중...", 0, 0, true)
                for (batch in readyIds.toList().chunked(100)) {
                    if (isStopped) break
                    val t = access
                    if (t == null) {
                        authLost = true
                        break
                    }
                    var res = api.copyToPeanut(t, batch)
                    if (res.httpCode == 401) {
                        val renewed = refreshToken()
                        if (renewed == null) {
                            authLost = true
                            break
                        }
                        res = api.copyToPeanut(renewed, batch)
                    }
                    if (res.httpCode in 200..299) {
                        copied += res.copied
                        peanutDupes += res.duplicates
                        copyErrors.addAll(res.errors)
                    } else {
                        copyErrors.add(res.errorMessage ?: "HTTP ${res.httpCode}")
                    }
                }
            }

            if (authLost) {
                if (BackupPrefs.refreshToken(ctx) != null) {
                    notifyResult(ctx, "$label 올리기 실패", "인증 갱신에 실패했어요")
                }
                return@withContext Result.success()
            }

            val unresolved = pendingHashes.size
            val msg = buildPeanutSummary(copied, peanutDupes, failed, firstError, unresolved, copyErrors)
            val title = if (copied == 0 && peanutDupes == 0) "$label 올리기 실패" else "$label 올리기 완료"
            notifyResult(ctx, title, msg)
            Result.success()
        } finally {
            jobFile.delete()
        }
    }

    private fun buildFamilySummary(uploaded: Int, already: Int, failed: Int, firstError: String?): String {
        val parts = ArrayList<String>()
        when {
            uploaded > 0 && already > 0 -> parts.add("${uploaded}장 올렸어요(이미 있던 ${already}장)")
            uploaded > 0 -> parts.add("${uploaded}장 올렸어요")
            already > 0 -> parts.add("이미 모두 올라가 있어요(${already}장)")
            else -> parts.add("올리지 못했어요(${firstError ?: "오류"})")
        }
        if (failed > 0 && (uploaded > 0 || already > 0)) {
            parts.add("실패 ${failed}장(${firstError ?: "오류"})")
        }
        return parts.joinToString(" · ")
    }

    private fun buildPeanutSummary(
        copied: Int,
        peanutDupes: Int,
        uploadFailed: Int,
        firstError: String?,
        unresolved: Int,
        copyErrors: List<String>
    ): String {
        val parts = ArrayList<String>()
        when {
            copied > 0 && peanutDupes > 0 -> parts.add("${copied}장 올렸어요(이미 있던 ${peanutDupes}장)")
            copied > 0 -> parts.add("${copied}장 올렸어요")
            peanutDupes > 0 -> parts.add("이미 모두 올라가 있어요(${peanutDupes}장)")
            else -> parts.add("올리지 못했어요")
        }
        if (unresolved > 0) {
            parts.add("${unresolved}장은 처리가 오래 걸려 패밀리에만 올랐어요")
        }
        if (uploadFailed > 0) {
            parts.add("업로드 실패 ${uploadFailed}장(${firstError ?: "오류"})")
        }
        if (copyErrors.isNotEmpty()) {
            parts.add(copyErrors.first())
        }
        return parts.joinToString(" · ")
    }

    /**
     * 고른 사진의 원본(GPS 포함) uri. 사진 고르기(content://media/picker/…/<id>)·문서 고르기(…media.documents/image:<id>)·
     * MediaStore uri에서 MediaStore id를 꺼내, 사진·영상 읽기 + ACCESS_MEDIA_LOCATION 권한이 있으면
     * setRequireOriginal uri를 돌려준다. 하나라도 안 되면(권한 없음·클라우드 사진 등) 받은 uri 그대로.
     */
    private fun originalUri(uri: Uri): Uri {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return uri
        return try {
            fun granted(p: String) = ContextCompat.checkSelfPermission(ctx, p) == PackageManager.PERMISSION_GRANTED
            if (!granted(Manifest.permission.ACCESS_MEDIA_LOCATION)) return uri
            val mime = ctx.contentResolver.getType(uri) ?: ""
            val isVideo = mime.startsWith("video/") || uri.toString().contains("video")
            val readOk = if (Build.VERSION.SDK_INT >= 33) {
                granted(if (isVideo) Manifest.permission.READ_MEDIA_VIDEO else Manifest.permission.READ_MEDIA_IMAGES)
            } else granted(Manifest.permission.READ_EXTERNAL_STORAGE)
            if (!readOk) return uri
            val last = uri.lastPathSegment ?: return uri
            val id = last.substringAfterLast(':').toLongOrNull() ?: return uri
            val isMediaUri = uri.authority == MediaStore.AUTHORITY || uri.authority == "com.android.providers.media.documents"
            if (!isMediaUri) return uri
            val base = if (isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI
            val direct = ContentUris.withAppendedId(base, id)
            val orig = MediaStore.setRequireOriginal(direct)
            // 실제로 열리는지 확인(클라우드 사진이면 MediaStore에 없다)
            ctx.contentResolver.openFileDescriptor(orig, "r")?.use { } ?: return uri
            orig
        } catch (_: Exception) {
            uri
        }
    }

    private data class PickedMeta(val displayName: String, val mimeType: String, val size: Long?)

    private fun resolveMeta(uri: Uri): PickedMeta {
        var name: String? = null
        var queriedSize: Long? = null
        runCatching {
            ctx.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
                null, null, null
            )?.use { c ->
                if (c.moveToFirst()) {
                    val nameIdx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = c.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) name = c.getString(nameIdx)
                    if (sizeIdx >= 0 && !c.isNull(sizeIdx)) queriedSize = c.getLong(sizeIdx)
                }
            }
        }
        val mime = ctx.contentResolver.getType(uri) ?: guessMime(name)
        val displayName = name?.takeIf { it.isNotBlank() } ?: defaultNameFor(mime)
        val realSize = MediaScanner.sizeOf(ctx.contentResolver, uri) ?: queriedSize
        return PickedMeta(displayName, mime, realSize)
    }

    private fun guessMime(name: String?): String {
        val lower = name?.lowercase() ?: ""
        return when {
            lower.endsWith(".mp4") -> "video/mp4"
            lower.endsWith(".mov") -> "video/quicktime"
            lower.endsWith(".webm") -> "video/webm"
            lower.endsWith(".mkv") -> "video/x-matroska"
            lower.endsWith(".png") -> "image/png"
            lower.endsWith(".webp") -> "image/webp"
            lower.endsWith(".heic") || lower.endsWith(".heif") -> "image/heic"
            lower.endsWith(".gif") -> "image/gif"
            else -> "image/jpeg"
        }
    }

    private fun defaultNameFor(mime: String): String {
        val ts = System.currentTimeMillis()
        return if (mime.startsWith("video/")) "VID_$ts.mp4" else "IMG_$ts.jpg"
    }

    private fun copyToTemp(uri: Uri, displayName: String): File? {
        return try {
            val ext = displayName.substringAfterLast('.', "").takeIf { it.length in 1..6 } ?: "bin"
            val tmp = File.createTempFile("wup_", ".$ext", ctx.cacheDir)
            ctx.contentResolver.openInputStream(uri)?.use { input ->
                FileOutputStream(tmp).use { output -> input.copyTo(output) }
            } ?: run { tmp.delete(); return null }
            tmp
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun updateProgress(title: String, text: String, done: Int, total: Int, indeterminate: Boolean) {
        runCatching {
            setForeground(buildForegroundInfo(title, text, done, total, indeterminate))
        }
    }

    private fun buildForegroundInfo(
        title: String,
        text: String,
        done: Int,
        total: Int,
        indeterminate: Boolean
    ): ForegroundInfo {
        ensureChannels(ctx)
        val builder = NotificationCompat.Builder(ctx, CHANNEL_PROGRESS)
            .setSmallIcon(R.drawable.ic_stat_peanut)
            .setContentTitle(title)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
        if (text.isNotEmpty()) builder.setContentText(text)
        if (indeterminate) {
            builder.setProgress(0, 0, true)
        } else if (total > 0) {
            builder.setProgress(total, done, false)
        }
        val notification = builder.build()
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(NOTIF_PROGRESS_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(NOTIF_PROGRESS_ID, notification)
        }
    }
}
