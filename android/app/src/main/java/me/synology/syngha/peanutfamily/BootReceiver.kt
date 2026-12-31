package me.synology.syngha.peanutfamily

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 재부팅·앱 업데이트 후 백업 주기 작업 및 땅콩 기분 잠금화면 서비스 재등록. */
class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val action = intent.action
        if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
            if (BackupPrefs.enabled(context)) {
                BackupScheduler.schedule(context)
            }
            if (MoodLockService.shouldRun(context)) {
                MoodLockService.start(context)
            }
            KingRecordService.resetStaleRecordingFlag(context)
            KingRecordWidgetProvider.updateAll(context, KingRecordService.isRecordingNow(context))
            BabyWakeWidgetProvider.updateAll(context)
        }
    }
}
