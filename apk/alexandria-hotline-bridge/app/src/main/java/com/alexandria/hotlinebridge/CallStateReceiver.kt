package com.alexandria.hotlinebridge

import android.Manifest
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.ContactsContract
import android.telephony.SmsManager
import android.telephony.TelephonyManager
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import java.net.URLEncoder

class CallStateReceiver : BroadcastReceiver() {

    @Suppress("DEPRECATION")
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != TelephonyManager.ACTION_PHONE_STATE_CHANGED) return
        if (!HotlinePrefs.isBridgeActive(context)) return

        val state = intent.getStringExtra(TelephonyManager.EXTRA_STATE) ?: return

        // CRITICAL FIX (Android 9+): ACTION_PHONE_STATE_CHANGED fires twice — once without/with null
        // EXTRA_INCOMING_NUMBER, and once with the actual number. Ignore the null-number broadcast.
        if (!intent.hasExtra(TelephonyManager.EXTRA_INCOMING_NUMBER)) return
        val incomingNumber = intent.getStringExtra(TelephonyManager.EXTRA_INCOMING_NUMBER) ?: return

        val normalizedPhone = normalizePhone(incomingNumber)
        val prevState = HotlinePrefs.getLastCallState(context)

        val pendingResult = goAsync()
        CoroutineScope(Dispatchers.IO).launch {
            try {
                when (state) {
                    TelephonyManager.EXTRA_STATE_RINGING -> {
                        if (prevState != "RINGING") {
                            val phone = normalizedPhone.ifBlank { "Unknown" }
                            val callerName = resolveContactName(context, phone) ?: "Phone Caller"

                            HotlinePrefs.setLastCallState(context, "RINGING")
                            HotlinePrefs.setLastPhoneNumber(context, phone)
                            HotlinePrefs.setLastCallerName(context, callerName)

                            SupabaseWebhookClient.sendEvent(
                                context = context,
                                eventType = "RINGING",
                                phone = phone,
                                callerName = callerName
                            )
                        }
                    }

                    TelephonyManager.EXTRA_STATE_OFFHOOK -> {
                        if (prevState == "RINGING") {
                            val phone = normalizedPhone.ifBlank {
                                HotlinePrefs.getLastPhoneNumber(context).ifBlank { "Unknown" }
                            }
                            val callerName = HotlinePrefs.getLastCallerName(context).ifBlank { "Phone Caller" }

                            HotlinePrefs.setLastCallState(context, "OFFHOOK")

                            SupabaseWebhookClient.sendEvent(
                                context = context,
                                eventType = "ANSWERED",
                                phone = phone,
                                callerName = callerName
                            )
                        }
                    }

                    TelephonyManager.EXTRA_STATE_IDLE -> {
                        val phone = normalizedPhone.ifBlank {
                            HotlinePrefs.getLastPhoneNumber(context).ifBlank { "Unknown" }
                        }
                        val callerName = HotlinePrefs.getLastCallerName(context).ifBlank { "Phone Caller" }

                        if (prevState == "RINGING") {
                            // Caller hung up before answer -> MISSED CALL
                            HotlinePrefs.setLastCallState(context, "IDLE")

                            SupabaseWebhookClient.sendEvent(
                                context = context,
                                eventType = "MISSED",
                                phone = phone,
                                callerName = callerName
                            )

                            if (HotlinePrefs.isAutoSmsEnabled(context) && isValidSmsNumber(phone)) {
                                sendMissedCallAutoSms(context, phone)
                            }
                        } else if (prevState == "OFFHOOK") {
                            // Answered call finished -> ENDED
                            HotlinePrefs.setLastCallState(context, "IDLE")

                            SupabaseWebhookClient.sendEvent(
                                context = context,
                                eventType = "ENDED",
                                phone = phone,
                                callerName = callerName
                            )
                        }
                    }
                }
            } finally {
                pendingResult.finish()
            }
        }
    }

    private fun normalizePhone(raw: String): String {
        val cleaned = raw.trim().replace(" ", "").replace("-", "")
        return cleaned
    }

    private fun isValidSmsNumber(phone: String): Boolean {
        if (phone.isBlank()) return false
        if (phone.equals("Unknown", ignoreCase = true)) return false
        if (phone.equals("Private", ignoreCase = true)) return false
        val digits = phone.count { it.isDigit() }
        return digits >= 7
    }

    private fun resolveContactName(context: Context, phone: String): String? {
        if (phone.isBlank() || phone == "Unknown") return null
        val hasContactsPerm = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.READ_CONTACTS
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasContactsPerm) return null

        return try {
            val lookupUri = Uri.withAppendedPath(
                ContactsContract.PhoneLookup.CONTENT_FILTER_URI,
                Uri.encode(phone)
            )
            context.contentResolver.query(
                lookupUri,
                arrayOf(ContactsContract.PhoneLookup.DISPLAY_NAME),
                null,
                null,
                null
            )?.use { cursor ->
                if (cursor.moveToFirst()) cursor.getString(0)?.takeIf { it.isNotBlank() } else null
            }
        } catch (_: Exception) {
            null
        }
    }

    @Suppress("DEPRECATION")
    private fun sendMissedCallAutoSms(context: Context, phone: String) {
        val hasSmsPerm = ContextCompat.checkSelfPermission(
            context,
            Manifest.permission.SEND_SMS
        ) == PackageManager.PERMISSION_GRANTED

        if (!hasSmsPerm) {
            HotlinePrefs.appendLog(context, "⚠️ Auto-SMS skipped (SEND_SMS permission not granted)")
            SupabaseWebhookClient.notifyLogUpdated(context)
            return
        }

        try {
            val baseUrl = HotlinePrefs.getVoicemailBaseUrl(context).trimEnd('/')
            val voicemailUrl = "$baseUrl?phone=${URLEncoder.encode(phone, "UTF-8")}"
            val template = HotlinePrefs.getSmsTemplate(context)
            val finalSmsText = template.replace("{voicemail_url}", voicemailUrl)

            val smsManager: SmsManager = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                context.getSystemService(SmsManager::class.java)
            } else {
                SmsManager.getDefault()
            }

            // Multipart SMS guarantees Sinhala Unicode messages are never truncated or dropped
            val parts = smsManager.divideMessage(finalSmsText)
            smsManager.sendMultipartTextMessage(phone, null, parts, null, null)

            HotlinePrefs.appendLog(context, "📩 Auto-SMS sent to $phone")
            SupabaseWebhookClient.notifyLogUpdated(context)
        } catch (e: Exception) {
            HotlinePrefs.appendLog(context, "❌ Auto-SMS failed for $phone: ${e.message}")
            SupabaseWebhookClient.notifyLogUpdated(context)
        }
    }
}
