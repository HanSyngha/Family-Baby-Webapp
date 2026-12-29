package me.synology.syngha.peanutfamily

import android.Manifest
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat

/**
 * 「킹」 위젯에서 녹음을 시작할 때 마이크·위치 권한을 확인하고,
 * 즉시 KingRecordService를 foreground로 띄운 뒤 닫히는 투명 Activity.
 * (Android 14+ targetSdk 36에서 microphone/location FGS를 가장 안정적으로 시작하기 위함)
 */
class KingPermissionActivity : AppCompatActivity() {

    companion object {
        fun startIntent(ctx: Context): Intent =
            Intent(ctx, KingPermissionActivity::class.java).apply {
                addFlags(
                    Intent.FLAG_ACTIVITY_NEW_TASK or
                        Intent.FLAG_ACTIVITY_CLEAR_TASK or
                        Intent.FLAG_ACTIVITY_NO_ANIMATION or
                        Intent.FLAG_ACTIVITY_EXCLUDE_FROM_RECENTS
                )
            }
    }

    private var requested = false

    private val requestPerms =
        registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { result ->
            val micOk = result[Manifest.permission.RECORD_AUDIO] == true || hasPermission(Manifest.permission.RECORD_AUDIO)
            if (micOk) {
                startRecording()
            } else {
                Toast.makeText(this, "마이크 권한이 있어야 녹음할 수 있어요", Toast.LENGTH_LONG).show()
            }
            finishSilently()
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_OPEN, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
        requested = savedInstanceState?.getBoolean("requested", false) ?: false

        if (BackupPrefs.refreshToken(this) == null) {
            WidgetUploadWorker.notifyNeedLogin(this)
            Toast.makeText(this, "앱을 한 번 열어 로그인해 주세요", Toast.LENGTH_LONG).show()
            finishSilently()
            return
        }

        if (KingRecordService.isRecordingNow(this)) {
            startService(KingRecordService.stopIntent(this))
            finishSilently()
            return
        }

        val missing = ArrayList<String>()
        if (!hasPermission(Manifest.permission.RECORD_AUDIO)) {
            missing.add(Manifest.permission.RECORD_AUDIO)
        }
        val hasLoc = hasPermission(Manifest.permission.ACCESS_FINE_LOCATION) ||
            hasPermission(Manifest.permission.ACCESS_COARSE_LOCATION)
        if (!hasLoc) {
            missing.add(Manifest.permission.ACCESS_FINE_LOCATION)
            missing.add(Manifest.permission.ACCESS_COARSE_LOCATION)
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !hasPermission(Manifest.permission.POST_NOTIFICATIONS)
        ) {
            missing.add(Manifest.permission.POST_NOTIFICATIONS)
        }

        if (missing.isEmpty()) {
            startRecording()
            finishSilently()
        } else if (!requested) {
            requested = true
            requestPerms.launch(missing.toTypedArray())
        }
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putBoolean("requested", requested)
    }

    private fun hasPermission(perm: String): Boolean =
        ContextCompat.checkSelfPermission(this, perm) == PackageManager.PERMISSION_GRANTED

    private fun finishSilently() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            overrideActivityTransition(OVERRIDE_TRANSITION_CLOSE, 0, 0)
        } else {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
        finishAndRemoveTask()
    }

    private fun startRecording() {
        runCatching {
            ContextCompat.startForegroundService(this, KingRecordService.startIntent(this))
        }.onFailure {
            Toast.makeText(this, "녹음을 시작하지 못했어요", Toast.LENGTH_SHORT).show()
        }
    }
}
