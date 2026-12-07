package com.alexandria.hotlinebridge

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

class BootReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Intent.ACTION_BOOT_COMPLETED) return
        if (HotlinePrefs.isBridgeActive(context)) {
            HotlinePrefs.setLastCallState(context, "IDLE")
            HotlinePrefs.appendLog(context, "🔁 Device rebooted — auto-restarted Hotline Bridge")
            HotlineForegroundService.start(context)
        }
    }
}
