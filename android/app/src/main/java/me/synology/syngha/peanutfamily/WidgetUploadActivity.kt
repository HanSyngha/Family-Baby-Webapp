package me.synology.syngha.peanutfamily

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.widget.Toast
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity

/**
 * 홈 화면 위젯을 눌렀을 때 WebView(MainActivity)를 열지 않고
 * 안드로이드 사진/영상 다중 선택기만 띄운 뒤 백그라운드 업로드 워커에 넘기고 바로 닫히는 투명 Activity.
 */
class WidgetUploadActivity : AppCompatActivity() {

    companion object {
        const val EXTRA_TARGET = "widget_upload_target"

        fun intentFor(ctx: Context, target: String): Intent =
            Intent(ctx, WidgetUploadActivity::class.java).apply {
                putExtra(EXTRA_TARGET, target)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            }
    }

    private var target: String = WidgetUploadWorker.TARGET_FAMILY
    private var launched = false

    private val pickVisualMedia =
        registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia()) { uris ->
            handleResult(uris)
        }

    private val pickLegacy =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { res ->
            val uris = ArrayList<Uri>()
            val data = res.data
            if (res.resultCode == RESULT_OK && data != null) {
                val clip = data.clipData
                if (clip != null) {
                    for (i in 0 until clip.itemCount) {
                        clip.getItemAt(i)?.uri?.let { uris.add(it) }
                    }
                } else {
                    data.data?.let { uris.add(it) }
                }
            }
            handleResult(uris)
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        target = intent?.getStringExtra(EXTRA_TARGET) ?: WidgetUploadWorker.TARGET_FAMILY
        launched = savedInstanceState?.getBoolean("launched", false) ?: false

        if (BackupPrefs.refreshToken(this) == null) {
            WidgetUploadWorker.notifyNeedLogin(this)
            Toast.makeText(this, "앱을 한 번 열어 로그인해 주세요", Toast.LENGTH_LONG).show()
            finish()
            return
        }

        if (!launched) {
            launched = true
            launchPicker()
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean("launched", launched)
    }

    private fun launchPicker() {
        try {
            pickVisualMedia.launch(
                PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)
            )
        } catch (_: ActivityNotFoundException) {
            launchLegacyPicker()
        } catch (_: Exception) {
            launchLegacyPicker()
        }
    }

    private fun launchLegacyPicker() {
        val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
            type = "*/*"
            putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("image/*", "video/*"))
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addCategory(Intent.CATEGORY_OPENABLE)
        }
        try {
            pickLegacy.launch(intent)
        } catch (_: Exception) {
            Toast.makeText(this, "사진 선택 화면을 열 수 없어요", Toast.LENGTH_SHORT).show()
            finish()
        }
    }

    private fun handleResult(uris: List<Uri>) {
        if (uris.isNotEmpty()) {
            for (uri in uris) {
                runCatching {
                    contentResolver.takePersistableUriPermission(
                        uri, Intent.FLAG_GRANT_READ_URI_PERMISSION
                    )
                }
            }
            WidgetUploadWorker.enqueue(applicationContext, target, uris)
        }
        finish()
    }
}
