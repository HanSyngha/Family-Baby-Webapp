package me.synology.syngha.peanutfamily

import android.content.ContentResolver
import android.content.SharedPreferences
import android.net.Uri
import okhttp3.ConnectionPool
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import okio.BufferedSink
import okio.source
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileInputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.util.concurrent.ConcurrentLinkedQueue
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/** 서버 통신: 토큰 갱신 / 중복 체크 / 업로드. */
class BackupApi(private val baseUrl: String, private val resolver: ContentResolver) {
    private val client = OkHttpClient.Builder()
        .connectTimeout(30, TimeUnit.SECONDS)
        // writeTimeout은 '개별 write IO' 단위라(전체 업로드 시간 X) 60s면 느린-정상 업로드는 안 끊고
        // 죽은 커넥션의 영구 멈춤만 끊는다. 0(무제한)이면 한 번 멈춘 업로드가 워커를 영영 붙잡아
        // (단일실행 가드의) 모든 백업을 막을 수 있어 유한값 필수.
        .writeTimeout(60, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .build()

    private val jsonType = "application/json".toMediaType()

    companion object {
        /**
         * 조각 올리기 전용(앱 전체에서 하나). HTTP/1.1로 고정해 조각 요청마다 TCP 연결을 따로 쓴다.
         * 싱가포르→한국 구간은 패킷 유실 때문에 연결 하나가 초당 0.2~0.5MB에 묶이고(2026-12-09 실측),
         * HTTP/2는 요청을 한 연결에 겹쳐 보내 그대로 느리다. 연결 수에 비례해 빨라지므로 PARALLEL개로 나눠 보낸다.
         */
        private val chunkClient: OkHttpClient by lazy {
            OkHttpClient.Builder()
                .protocols(listOf(Protocol.HTTP_1_1))
                .connectionPool(ConnectionPool(PARALLEL, 1, TimeUnit.MINUTES))
                .connectTimeout(30, TimeUnit.SECONDS)
                .writeTimeout(60, TimeUnit.SECONDS)
                .readTimeout(120, TimeUnit.SECONDS)
                .build()
        }
        private val octetType = "application/octet-stream".toMediaType()

        /**
         * 앱 화면(WebView)에서 손으로 올릴 때의 조각 하나. WebView는 HTTP/2라 조각을 한 연결에 겹쳐 보내므로,
         * 화면이 조각을 넘겨주면 여기서 연결을 따로 써서 보낸다. 로그인은 WebView의 쿠키 그대로. 반환: HTTP 코드.
         */
        fun putChunkWithCookie(url: String, cookie: String?, appMode: String?, bytes: ByteArray): Int {
            val req = Request.Builder().url(url).put(bytes.toRequestBody(octetType))
                .header("X-Chunk-Sha256", sha256Hex(bytes, bytes.size))
            if (!cookie.isNullOrEmpty()) req.header("Cookie", cookie)
            if (!appMode.isNullOrEmpty()) req.header("X-App-Mode", appMode)
            return chunkClient.newCall(req.build()).execute().use { it.code }
        }

        /** 손으로 올리는 조각을 올리기 중계 주소로(앱 2.9+): 로그인 쿠키 대신 그 올리기의 조각 열쇠로 인증한다. */
        fun putChunkWithKey(url: String, key: String, bytes: ByteArray): Int {
            val req = Request.Builder().url(url).put(bytes.toRequestBody(octetType))
                .header("X-Chunk-Sha256", sha256Hex(bytes, bytes.size))
                .header("X-Upload-Key", key)
            return chunkClient.newCall(req.build()).execute().use { it.code }
        }

        /** 조각 체크섬: 서버가 받은 바이트와 대조해 다르면 그 조각을 받지 않는다 */
        fun sha256Hex(buf: ByteArray, len: Int): String {
            val md = java.security.MessageDigest.getInstance("SHA-256")
            md.update(buf, 0, len)
            return md.digest().joinToString("") { "%02x".format(it) }
        }

        /** 이어 올리기 기록의 이름 */
        fun resumeKey(hash: String, size: Long) = "$hash:$size"

        /** 동시에 쓰는 연결 수 */
        const val PARALLEL = 16
        /** 이보다 작으면 조각내지 않고 한 번에 보낸다 */
        const val CHUNKED_MIN = 1L * 1024 * 1024
        /** uploadSmart 반환값: 중지 요청으로 멈춤(실패가 아님 — 다음 회차에 이어 보낸다) */
        const val STOPPED = -2
        // 서버(server/routes/media.ts upload/init)의 한도: 조각 512KB~16MB, 6000개까지
        private const val MAX_CHUNKS = 6000
        private const val MAX_CHUNK_SIZE = 16 * 1024 * 1024
        private const val READ_ERROR = -3

        /**
         * 작은 파일일수록 잘게 나눠야 연결을 여러 개 쓴다(4MB 사진 = 512KB × 8, 24MB 영상 = 512KB × 47).
         * 조각 수가 연결 수의 몇 배는 돼야 끝부분에서 연결이 놀지 않는다.
         */
        fun chunkSizeFor(size: Long): Int {
            var c = when {
                size <= 64L * 1024 * 1024 -> 512 * 1024
                size <= 1024L * 1024 * 1024 -> 1024 * 1024
                else -> 2 * 1024 * 1024
            }
            while ((size + c - 1) / c > MAX_CHUNKS && c < MAX_CHUNK_SIZE) c *= 2
            return c
        }
    }

    /** 마지막 refreshAccessToken 호출의 HTTP 상태(네트워크 오류면 0). 401이면 refresh token 자체가 폐기된 것. */
    var lastRefreshStatus = 0
        private set

    /** refresh token → access token. 실패 시 null. */
    fun refreshAccessToken(refreshToken: String): String? {
        val body = JSONObject().put("refreshToken", refreshToken).toString().toRequestBody(jsonType)
        val req = Request.Builder().url("$baseUrl/api/auth/token").post(body).build()
        lastRefreshStatus = 0
        client.newCall(req).execute().use { res ->
            lastRefreshStatus = res.code
            if (!res.isSuccessful) return null
            val s = res.body?.string() ?: return null
            val token = JSONObject(s).optString("accessToken")
            return if (token.isNullOrEmpty()) null else token
        }
    }

    /** check-duplicate 응답. */
    data class DuplicateCheck(
        val duplicate: Boolean,
        val shared: Boolean,
        val tombstone: Boolean,
        val existingId: Long?,
        val httpCode: Int
    )

    /** copy-to-peanut 응답. */
    data class CopyToPeanutResult(
        val httpCode: Int,
        val copied: Int = 0,
        val duplicates: Int = 0,
        val errors: List<String> = emptyList(),
        val errorMessage: String? = null
    )

    /**
     * 해시 중복 체크. share=true면 공유 자리(땅땅&콩콩) 기준으로 확인하며,
     * 이미 있는 본인 개인 사진이면 서버가 즉시 공유로 전환한다.
     * 네트워크 오류면 null, HTTP 응답이 왔으면 DuplicateCheck(httpCode 포함) 반환.
     */
    fun checkDuplicate(accessToken: String, hash: String, share: Boolean = false): DuplicateCheck? {
        return try {
            val payload = JSONObject().put("hash", hash)
            if (share) payload.put("share", JSONObject())
            val req = Request.Builder().url("$baseUrl/api/media/check-duplicate")
                .header("Authorization", "Bearer $accessToken")
                .post(payload.toString().toRequestBody(jsonType)).build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return DuplicateCheck(false, false, false, null, res.code)
                val o = JSONObject(res.body?.string() ?: "{}")
                val existingId = if (o.isNull("existingId")) null else o.optLong("existingId")
                DuplicateCheck(
                    duplicate = o.optBoolean("duplicate", false),
                    shared = o.optBoolean("shared", false),
                    tombstone = o.optBoolean("tombstone", false),
                    existingId = existingId,
                    httpCode = res.code
                )
            }
        } catch (e: Exception) { null }
    }

    /**
     * 해시 중복 체크. 중복이면 true, 없으면 false, 확인 실패(네트워크·서버 오류)면 null.
     * 실패를 false로 돌려주면 전체 대조가 '서버에 없음'으로 오인한다.
     */
    fun isDuplicate(accessToken: String, hash: String): Boolean? {
        val r = checkDuplicate(accessToken, hash, share = false) ?: return null
        return if (r.httpCode in 200..299) r.duplicate else null
    }

    /** 땅콩땅콩(구앱)으로 미디어 게시(최대 100개씩 호출). */
    fun copyToPeanut(accessToken: String, ids: List<Long>): CopyToPeanutResult {
        return try {
            val arr = JSONArray()
            for (id in ids) arr.put(id)
            val body = JSONObject().put("ids", arr).toString().toRequestBody(jsonType)
            val req = Request.Builder().url("$baseUrl/api/media/copy-to-peanut")
                .header("Authorization", "Bearer $accessToken")
                .post(body).build()
            client.newCall(req).execute().use { res ->
                val raw = res.body?.string() ?: "{}"
                val o = runCatching { JSONObject(raw) }.getOrNull() ?: JSONObject()
                if (!res.isSuccessful) {
                    return CopyToPeanutResult(
                        httpCode = res.code,
                        errorMessage = o.optString("error").ifEmpty { "HTTP ${res.code}" }
                    )
                }
                val errArr = o.optJSONArray("errors")
                val errors = if (errArr != null) List(errArr.length()) { errArr.optString(it) } else emptyList()
                CopyToPeanutResult(
                    httpCode = res.code,
                    copied = o.optInt("copied", 0),
                    duplicates = o.optInt("duplicates", 0),
                    errors = errors
                )
            }
        } catch (e: Exception) {
            CopyToPeanutResult(0, errorMessage = e.message ?: "네트워크 오류")
        }
    }

    /**
     * (파일명, 바이트 크기) 일괄 대조. 서버에 같은 원본이 있는 항목의 인덱스를 돌려준다. 실패 시 null.
     * 한 장씩 해싱·질의하는 대조보다 수천 배 빠르다 — 재설치 직후 수만 장을 한 번에 확인할 때 쓴다.
     */
    fun matchByNameSize(accessToken: String, items: List<MediaItem>): List<Int>? {
        val arr = JSONArray()
        for (it in items) arr.put(JSONObject().put("name", it.displayName).put("size", it.size))
        val body = JSONObject().put("items", arr).toString().toRequestBody(jsonType)
        val req = Request.Builder().url("$baseUrl/api/backup/match")
            .header("Authorization", "Bearer $accessToken").post(body).build()
        client.newCall(req).execute().use { res ->
            if (!res.isSuccessful) return null
            val found = JSONObject(res.body?.string() ?: "{}").optJSONArray("found") ?: return null
            return List(found.length()) { found.getInt(it) }
        }
    }

    /**
     * 백업 진행률 보고.
     *
     * 폰에만 있는 숫자(로컬 총 개수)를 서버가 갖고 있어야 웹 홈에서도 진행률을 볼 수 있다.
     * 실패해도 백업 자체와는 무관하므로 조용히 무시한다.
     */
    fun reportProgress(
        accessToken: String,
        photoTotal: Int, photoDone: Int,
        videoTotal: Int, videoDone: Int,
        deviceName: String,
        diag: JSONObject
    ): Boolean {
        return try {
            val json = JSONObject()
                .put("photoTotal", photoTotal).put("photoDone", photoDone)
                .put("videoTotal", videoTotal).put("videoDone", videoDone)
                .put("deviceName", deviceName)
                // 진단용(서버 로그에만 남김): 앱 버전·대조 상태·마지막 대조 결과. 폰 안에서 조용히
                // 실패하던 대조를 서버 쪽에서 볼 수 없어 원인 찾는 데 폰을 직접 연결해야 했다.
                .put("diag", diag)
                .toString().toRequestBody(jsonType)
            val req = Request.Builder().url("$baseUrl/api/backup/progress")
                .header("Authorization", "Bearer $accessToken").post(json).build()
            client.newCall(req).execute().use { it.isSuccessful }
        } catch (e: Exception) { false }
    }

    /** 업로드(기본값 visibility=private). HTTP 상태코드 반환(401=토큰만료). */
    fun upload(
        accessToken: String, uri: Uri, displayName: String, mimeType: String,
        visibility: String = "private"
    ): Int {
        val fileBody = object : RequestBody() {
            override fun contentType() = mimeType.toMediaTypeOrNull()
            // -1 = 청크 전송. statSize와 실제 스트림 길이가 달라도(redacted URI 등)
            // Content-Length 불일치로 인한 "unexpected end of stream" 실패가 나지 않는다.
            override fun contentLength() = -1L
            override fun writeTo(sink: BufferedSink) {
                resolver.openInputStream(uri)?.use { input -> sink.writeAll(input.source()) }
            }
        }
        val multipart = MultipartBody.Builder().setType(MultipartBody.FORM)
            .addFormDataPart("file", displayName, fileBody)
            .build()
        val req = Request.Builder()
            .url("$baseUrl/api/media/upload?visibility=$visibility")
            .header("Authorization", "Bearer $accessToken")
            .post(multipart).build()
        client.newCall(req).execute().use { res -> return res.code }
    }

    /**
     * 미디어 업로드(기본값 visibility=private). 1MB 넘는 파일은 조각내 여러 연결로 동시에 보내고(끊겨도 다음 회차에 빠진 조각만 이어 보냄),
     * 작은 파일이나 조각 올리기가 없는 서버에는 예전처럼 한 번에 보낸다.
     * 반환: HTTP 상태코드(2xx 성공, 401 토큰 만료), STOPPED(중지 요청), 0(네트워크 오류 — 다음 회차에 다시).
     */
    fun uploadSmart(
        accessToken: String, uri: Uri, displayName: String, mimeType: String,
        size: Long, hash: String, resume: SharedPreferences?, shouldStop: () -> Boolean,
        visibility: String = "private"
    ): Int {
        if (size <= CHUNKED_MIN) return upload(accessToken, uri, displayName, mimeType, visibility)
        return try {
            uploadChunked(accessToken, uri, displayName, mimeType, size, hash, resume, shouldStop, visibility)
        } catch (e: UnsupportedOperationException) {
            upload(accessToken, uri, displayName, mimeType, visibility)
        }
    }

    private class CompleteResult(val code: Int, val missing: List<Int>?)

    /** 올리기 중계(Cloudflare 터널): 서버 init이 준 조각 전용 주소와 열쇠. server/routes/media.ts uploadRelayBase 참고. */
    private class Relay(val base: String, val key: String)

    /** 중계 주소에 '한국 밖에서 올리는 중인지'를 묻는다(Cloudflare가 접속 국가를 안다). 실패하면 직통. */
    private fun relayWanted(base: String): Boolean = try {
        val req = Request.Builder().url("$base/api/media/upload/relay").get().build()
        client.newBuilder().callTimeout(6, TimeUnit.SECONDS).build().newCall(req).execute().use { res ->
            res.isSuccessful && JSONObject(res.body?.string() ?: "{}").optBoolean("use", false)
        }
    } catch (e: Exception) { false }

    private fun uploadChunked(
        token: String, uri: Uri, displayName: String, mimeType: String,
        size: Long, hash: String, resume: SharedPreferences?, shouldStop: () -> Boolean,
        visibility: String = "private"
    ): Int {
        val key = resumeKey(hash, size)
        fun forget() { resume?.edit()?.remove(key)?.apply() }

        var chunkSize = chunkSizeFor(size)
        var uploadId: String? = null
        var pending: List<Int> = emptyList()
        var relay: Relay? = null    // 한국 밖에서 올릴 때 조각을 보낼 중계 주소(이어 올리기 회차에는 직통)

        // 이어 올리기: 지난 회차의 세션이 서버에 남아 있으면(2시간) 빠진 조각만 보낸다
        val saved = resume?.getString(key, null)?.split('|')
        val savedChunk = saved?.getOrNull(1)?.toIntOrNull()
        if (saved != null && saved.size == 2 && savedChunk != null) {
            val r = completeWaiting(token, saved[0], shouldStop) ?: return STOPPED
            when {
                r.code in 200..299 -> { forget(); return r.code }
                r.code == 401 -> return 401
                r.code == 0 || r.code >= 500 -> return 0    // 서버에 못 닿음 → 기록은 두고 다음 회차에 다시
                r.code == 400 && r.missing != null -> { uploadId = saved[0]; chunkSize = savedChunk; pending = r.missing }
                else -> forget()    // 404 등: 세션이 사라짐 → 처음부터
            }
        }

        if (uploadId == null) {
            val total = ((size + chunkSize - 1) / chunkSize).toInt()
            val init = JSONObject()
                .put("filename", displayName).put("mimeType", mimeType).put("size", size)
                .put("totalChunks", total).put("chunkSize", chunkSize)
                .put("hash", hash).put("visibility", visibility)
            val req = Request.Builder().url("$baseUrl/api/media/upload/init")
                .header("Authorization", "Bearer $token")
                .post(init.toString().toRequestBody(jsonType)).build()
            client.newCall(req).execute().use { res ->
                if (res.code == 404 || res.code == 405) throw UnsupportedOperationException()
                if (!res.isSuccessful) return res.code
                val o = JSONObject(res.body?.string() ?: "{}")
                if (o.optBoolean("duplicate", false)) return res.code   // 서버에 이미 있음
                uploadId = o.optString("uploadId").takeIf { it.isNotEmpty() } ?: return 0
                val r = o.optJSONObject("relay")
                val rb = r?.optString("base").orEmpty(); val rk = r?.optString("key").orEmpty()
                if (rb.startsWith("https://") && rk.isNotEmpty() && relayWanted(rb)) relay = Relay(rb, rk)
            }
            resume?.edit()?.putString(key, "$uploadId|$chunkSize")?.apply()
            pending = List(total) { it }
        }
        val id = uploadId ?: return 0

        // 조각 보내기 → 마무리. 마무리에서 빠진 조각이 나오면 그것만 한 번 더 보낸다.
        var result = CompleteResult(0, null)
        for (round in 0 until 2) {
            var stop = sendChunks(token, uri, id, chunkSize, size, pending, shouldStop, relay)
            if (relay != null && stop != 0 && stop != STOPPED && stop != READ_ERROR) {
                // 중계로 안 되면 직통으로 한 번 더(받은 조각은 서버에 남아 있어 마무리 때 빠진 것만 다시 간다)
                relay = null
                stop = sendChunks(token, uri, id, chunkSize, size, pending, shouldStop, null)
            }
            when (stop) {
                0 -> {}
                STOPPED -> return STOPPED
                404 -> { forget(); return 0 }       // 세션 만료 → 다음 회차에 처음부터
                // 파일을 위치 지정으로 못 읽는 경우(드묾) → 예전 방식(통째로 한 번에)으로 보낸다
                READ_ERROR -> { forget(); throw UnsupportedOperationException() }
                -1 -> return 0                       // 네트워크 오류 → 다음 회차에 이어서
                else -> return stop                  // 401 등
            }
            result = completeWaiting(token, id, shouldStop) ?: return STOPPED
            val missing = result.missing
            if (result.code == 400 && !missing.isNullOrEmpty()) pending = missing else break
        }
        return when {
            result.code in 200..299 -> { forget(); result.code }
            result.code == 401 -> 401
            result.code == 0 || result.code >= 500 -> 0                 // 응답을 못 받음 → 기록을 두고 다음 회차에 마무리부터
            result.code == 400 && !result.missing.isNullOrEmpty() -> 0  // 아직 빠진 조각이 있음 → 다음 회차에 이어서
            else -> { forget(); 0 }                                     // 세션 없음 등 → 다음 회차에 처음부터
        }
    }

    /**
     * 마무리를 부르고 답을 기다린다. 큰 파일은 서버가 조각을 붙이는 동안 프록시 제한(60초)에 걸려 응답만 끊길 수 있는데,
     * 다시 물으면 서버가 같은 작업을 또 하지 않고 진행 중인(끝난) 결과를 돌려준다. 중지 요청이면 null.
     */
    private fun completeWaiting(token: String, uploadId: String, shouldStop: () -> Boolean): CompleteResult? {
        var result = complete(token, uploadId)
        var asked = 0
        while ((result.code == 0 || result.code >= 500) && asked < 10) {
            if (shouldStop()) return null
            try { Thread.sleep(3_000) } catch (e: InterruptedException) { return null }
            result = complete(token, uploadId)
            asked++
        }
        return result
    }

    /** 조각들을 PARALLEL개 연결로 동시에 보낸다. 0=다 보냄, STOPPED, -1=네트워크 오류, READ_ERROR, 그 외=멈춘 HTTP 코드. */
    private fun sendChunks(
        token: String, uri: Uri, uploadId: String, chunkSize: Int, size: Long,
        indexes: List<Int>, shouldStop: () -> Boolean, relay: Relay?
    ): Int {
        if (indexes.isEmpty()) return 0
        val queue = ConcurrentLinkedQueue(indexes)
        val stop = AtomicInteger(0)
        val pfd = resolver.openFileDescriptor(uri, "r") ?: throw IOException("파일을 열 수 없음")
        pfd.use {
            FileInputStream(pfd.fileDescriptor).channel.use { ch ->
                val workers = minOf(PARALLEL, indexes.size)
                val pool = Executors.newFixedThreadPool(workers)
                try {
                    val jobs = (0 until workers).map {
                        pool.submit {
                            val buf = ByteArray(chunkSize)
                            while (stop.get() == 0) {
                                if (shouldStop()) { stop.compareAndSet(0, STOPPED); break }
                                val idx = queue.poll() ?: break
                                val offset = idx.toLong() * chunkSize
                                val len = minOf(chunkSize.toLong(), size - offset).toInt()
                                val code = try {
                                    readAt(ch, buf, len, offset)
                                    putChunk(token, uploadId, idx, buf, len, relay)
                                } catch (e: IOException) { READ_ERROR } catch (e: Exception) { 0 }
                                if (code !in 200..299) stop.compareAndSet(0, if (code == 0) -1 else code)
                            }
                        }
                    }
                    jobs.forEach { runCatching { it.get() } }
                } finally {
                    pool.shutdownNow()
                }
            }
        }
        return stop.get()
    }

    /** 파일의 offset부터 len바이트를 읽는다(위치 지정 읽기라 여러 스레드가 한 채널을 같이 써도 된다). */
    private fun readAt(ch: FileChannel, buf: ByteArray, len: Int, offset: Long) {
        val bb = ByteBuffer.wrap(buf, 0, len)
        var pos = offset
        while (bb.hasRemaining()) {
            val n = ch.read(bb, pos)
            if (n < 0) throw IOException("파일이 예상보다 짧음")
            pos += n
        }
    }

    /** 조각 하나. 실패하면 두 번 더 시도한다. 반환: HTTP 코드(네트워크 오류면 0). */
    private fun putChunk(token: String, uploadId: String, idx: Int, buf: ByteArray, len: Int, relay: Relay?): Int {
        var last = 0
        val sha = sha256Hex(buf, len)
        for (attempt in 0 until 3) {
            last = try {
                val req = Request.Builder().url("${relay?.base ?: baseUrl}/api/media/upload/chunk/$uploadId/$idx")
                    .header(if (relay != null) "X-Upload-Key" else "Authorization", relay?.key ?: "Bearer $token")
                    .header("X-Chunk-Sha256", sha)
                    .put(buf.toRequestBody(octetType, 0, len)).build()
                chunkClient.newCall(req).execute().use { it.code }
            } catch (e: Exception) { 0 }
            if (last in 200..299 || last == 401 || last == 403 || last == 404) return last
            try { Thread.sleep(1000L * (attempt + 1)) } catch (e: InterruptedException) { return 0 }
        }
        return last
    }

    private fun complete(token: String, uploadId: String): CompleteResult {
        return try {
            val req = Request.Builder().url("$baseUrl/api/media/upload/complete/$uploadId")
                .header("Authorization", "Bearer $token")
                .post("{}".toRequestBody(jsonType)).build()
            client.newCall(req).execute().use { res ->
                var missing: List<Int>? = null
                if (res.code == 400) {
                    val arr = runCatching { JSONObject(res.body?.string() ?: "{}").optJSONArray("missing") }.getOrNull()
                    if (arr != null) missing = List(arr.length()) { arr.getInt(it) }
                }
                CompleteResult(res.code, missing)
            }
        } catch (e: Exception) { CompleteResult(0, null) }
    }

    /** 킹 위젯 음성 녹음 파일 업로드. HTTP 상태코드 반환(네트워크 오류면 0). */
    fun uploadKingRecording(
        accessToken: String,
        file: java.io.File,
        recordedAt: String,
        durationSec: Double,
        lat: Double?,
        lng: Double?
    ): Int {
        return try {
            val bodyBuilder = MultipartBody.Builder().setType(MultipartBody.FORM)
                .addFormDataPart("recordedAt", recordedAt)
                .addFormDataPart("durationSec", String.format(java.util.Locale.US, "%.1f", durationSec))
            if (lat != null && lng != null) {
                bodyBuilder.addFormDataPart("lat", String.format(java.util.Locale.US, "%.6f", lat))
                bodyBuilder.addFormDataPart("lng", String.format(java.util.Locale.US, "%.6f", lng))
            }
            val audioBody = object : RequestBody() {
                override fun contentType() = "audio/mp4".toMediaTypeOrNull()
                override fun contentLength() = file.length()
                override fun writeTo(sink: BufferedSink) {
                    FileInputStream(file).use { input -> sink.writeAll(input.source()) }
                }
            }
            bodyBuilder.addFormDataPart("file", file.name, audioBody)
            val req = Request.Builder()
                .url("$baseUrl/api/king/recordings")
                .header("Authorization", "Bearer $accessToken")
                .post(bodyBuilder.build())
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }

    /** 킹 비상 알림 발송(상대방 앱 푸시). HTTP 상태코드 반환(네트워크 오류면 0). */
    fun sendKingAlert(accessToken: String): Int {
        return try {
            val req = Request.Builder()
                .url("$baseUrl/api/king/alert")
                .header("Authorization", "Bearer $accessToken")
                .post("{}".toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }

    /** 땅콩 기분 기록 전송. HTTP 상태코드 반환(네트워크 오류면 0). */
    fun uploadMoodLog(
        accessToken: String,
        mood: String,
        recordedAt: String,
        lat: Double?,
        lng: Double?
    ): Int {
        return try {
            val obj = JSONObject()
                .put("mood", mood)
                .put("recordedAt", recordedAt)
            if (lat != null && lng != null) {
                obj.put("lat", lat).put("lng", lng)
            }
            val req = Request.Builder()
                .url("$baseUrl/api/mood/logs")
                .header("Authorization", "Bearer $accessToken")
                .post(obj.toString().toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }

    data class NamkongCardData(
        val id: Int,
        val cardKey: String,
        val message: String,
        val withSong: Boolean = false,
        val songWho: String = "namkong"
    )

    /** 대기 중인 남콩·땅콩 카드 1건 조회. 없거나 오류면 null. */
    fun fetchPendingNamkongCard(accessToken: String): NamkongCardData? {
        return try {
            val req = Request.Builder()
                .url("$baseUrl/api/mood/cards/pending")
                .header("Authorization", "Bearer $accessToken")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return null
                val root = JSONObject(res.body?.string() ?: "{}")
                val card = root.optJSONObject("card") ?: return null
                val id = card.optInt("id", -1)
                val key = card.optString("cardKey", "")
                val msg = card.optString("message", "")
                val withSong = card.optBoolean("withSong", false) || card.optInt("withSong", 0) == 1
                val rawWho = card.optString("songWho", "")
                val songWho = if (rawWho == "ddangkong" || rawWho == "namkong") {
                    rawWho
                } else {
                    MoodLockPrefs.inferSongWho(key)
                }
                if (id <= 0 || key.isEmpty() || msg.isEmpty()) null else NamkongCardData(id, key, msg, withSong, songWho)
            }
        } catch (e: Exception) { null }
    }

    /** 남콩 화해쏭 / 땅콩 오 슉슉남콩 음원 내려받기(원자적 교체). 성공 시 true. */
    fun downloadNamkongSong(accessToken: String, destFile: File, songWho: String = "namkong"): Boolean {
        val safeWho = if (songWho == "ddangkong") "ddangkong" else "namkong"
        val tmp = File("${destFile.path}.tmp")
        return try {
            val req = Request.Builder()
                .url("$baseUrl/api/mood/song?who=$safeWho")
                .header("Authorization", "Bearer $accessToken")
                .get()
                .build()
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return false
                val body = res.body ?: return false
                body.byteStream().use { input ->
                    tmp.outputStream().use { output ->
                        input.copyTo(output)
                    }
                }
            }
            if (tmp.length() <= 0L) {
                tmp.delete()
                return false
            }
            if (destFile.exists()) destFile.delete()
            tmp.renameTo(destFile)
        } catch (e: Exception) {
            runCatching { tmp.delete() }
            false
        }
    }

    /** 남콩 카드 확인 처리. HTTP 상태코드 반환(네트워크 오류면 0). */
    fun markNamkongCardSeen(accessToken: String, cardId: Int): Int {
        return try {
            val req = Request.Builder()
                .url("$baseUrl/api/mood/cards/$cardId/seen")
                .header("Authorization", "Bearer $accessToken")
                .post("{}".toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }

    /** 삐용삐용 짱짱님 기상 비상 알림 발송(승하 전용). HTTP 상태코드 반환. */
    fun sendBabyWake(accessToken: String): Int {
        return try {
            val req = Request.Builder()
                .url("$baseUrl/api/mood/baby-wake")
                .header("Authorization", "Bearer $accessToken")
                .post("{}".toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }

    /** 삐용삐용 짱짱님 기상 해제 확인(ack). choice: "coming" | "please". HTTP 상태코드 반환. */
    fun ackBabyWake(accessToken: String, wakeId: String, choice: String = "coming"): Int {
        return try {
            val body = JSONObject()
                .put("wakeId", wakeId)
                .put("choice", choice)
                .toString()
            val req = Request.Builder()
                .url("$baseUrl/api/mood/baby-wake/ack")
                .header("Authorization", "Bearer $accessToken")
                .post(body.toRequestBody(jsonType))
                .build()
            client.newCall(req).execute().use { it.code }
        } catch (e: Exception) { 0 }
    }
}
