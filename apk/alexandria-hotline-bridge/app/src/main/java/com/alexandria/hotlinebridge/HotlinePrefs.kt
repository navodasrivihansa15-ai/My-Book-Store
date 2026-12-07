package com.alexandria.hotlinebridge

import android.content.Context
import android.content.SharedPreferences
import org.json.JSONArray
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

object HotlinePrefs {
    private const val PREFS_NAME = "alexandria_hotline_bridge_prefs"

    private const val KEY_SUPABASE_URL = "supabase_url"
    private const val KEY_SUPABASE_ANON_KEY = "supabase_anon_key"
    private const val KEY_WEBHOOK_SECRET = "webhook_secret"
    private const val KEY_VOICEMAIL_BASE_URL = "voicemail_base_url"
    private const val KEY_AUTO_SMS_ENABLED = "auto_sms_enabled"
    private const val KEY_BRIDGE_ACTIVE = "bridge_active"
    private const val KEY_SMS_TEMPLATE = "sms_template"

    private const val KEY_LAST_CALL_STATE = "last_call_state"
    private const val KEY_LAST_PHONE_NUMBER = "last_phone_number"
    private const val KEY_LAST_CALLER_NAME = "last_caller_name"
    private const val KEY_EVENT_LOGS = "event_logs"

    const val DEFAULT_WEBHOOK_SECRET = "ALEXANDRIA-PHONE-2026"
    const val DEFAULT_VOICEMAIL_URL = "https://your-alexandria-site.vercel.app/voicemail"
    const val DEFAULT_SMS_TEMPLATE =
        "Alexandria Bookshop ඇමතුවාට ස්තූතියි! අපි දැන් කාර්යබහුලයි. ඔබේ Voice Message එකක් තබන්න මෙතන click කරන්න: {voicemail_url}"

    private const val MAX_LOGS = 20

    private fun prefs(context: Context): SharedPreferences =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    fun getSupabaseUrl(context: Context): String =
        prefs(context).getString(KEY_SUPABASE_URL, "")?.trim().orEmpty()

    fun setSupabaseUrl(context: Context, value: String) {
        prefs(context).edit().putString(KEY_SUPABASE_URL, value.trim()).apply()
    }

    fun getSupabaseAnonKey(context: Context): String =
        prefs(context).getString(KEY_SUPABASE_ANON_KEY, "")?.trim().orEmpty()

    fun setSupabaseAnonKey(context: Context, value: String) {
        prefs(context).edit().putString(KEY_SUPABASE_ANON_KEY, value.trim()).apply()
    }

    fun getWebhookSecret(context: Context): String =
        prefs(context).getString(KEY_WEBHOOK_SECRET, DEFAULT_WEBHOOK_SECRET)?.trim()
            .takeUnless { it.isNullOrEmpty() } ?: DEFAULT_WEBHOOK_SECRET

    fun setWebhookSecret(context: Context, value: String) {
        prefs(context).edit().putString(KEY_WEBHOOK_SECRET, value.trim()).apply()
    }

    fun getVoicemailBaseUrl(context: Context): String =
        prefs(context).getString(KEY_VOICEMAIL_BASE_URL, DEFAULT_VOICEMAIL_URL)?.trim()
            .takeUnless { it.isNullOrEmpty() } ?: DEFAULT_VOICEMAIL_URL

    fun setVoicemailBaseUrl(context: Context, value: String) {
        prefs(context).edit().putString(KEY_VOICEMAIL_BASE_URL, value.trim()).apply()
    }

    fun isAutoSmsEnabled(context: Context): Boolean =
        prefs(context).getBoolean(KEY_AUTO_SMS_ENABLED, true)

    fun setAutoSmsEnabled(context: Context, enabled: Boolean) {
        prefs(context).edit().putBoolean(KEY_AUTO_SMS_ENABLED, enabled).apply()
    }

    fun isBridgeActive(context: Context): Boolean =
        prefs(context).getBoolean(KEY_BRIDGE_ACTIVE, false)

    fun setBridgeActive(context: Context, active: Boolean) {
        prefs(context).edit().putBoolean(KEY_BRIDGE_ACTIVE, active).apply()
    }

    fun getSmsTemplate(context: Context): String =
        prefs(context).getString(KEY_SMS_TEMPLATE, DEFAULT_SMS_TEMPLATE)?.trim()
            .takeUnless { it.isNullOrEmpty() } ?: DEFAULT_SMS_TEMPLATE

    fun setSmsTemplate(context: Context, template: String) {
        prefs(context).edit().putString(KEY_SMS_TEMPLATE, template.trim()).apply()
    }

    // --- Persistent Call State Machine Tracking ---
    fun getLastCallState(context: Context): String =
        prefs(context).getString(KEY_LAST_CALL_STATE, "IDLE") ?: "IDLE"

    fun setLastCallState(context: Context, state: String) {
        prefs(context).edit().putString(KEY_LAST_CALL_STATE, state).commit()
    }

    fun getLastPhoneNumber(context: Context): String =
        prefs(context).getString(KEY_LAST_PHONE_NUMBER, "") ?: ""

    fun setLastPhoneNumber(context: Context, phone: String) {
        prefs(context).edit().putString(KEY_LAST_PHONE_NUMBER, phone).commit()
    }

    fun getLastCallerName(context: Context): String =
        prefs(context).getString(KEY_LAST_CALLER_NAME, "") ?: ""

    fun setLastCallerName(context: Context, name: String) {
        prefs(context).edit().putString(KEY_LAST_CALLER_NAME, name).commit()
    }

    // --- Timestamped Rolling Event Logs (Last 20) ---
    @Synchronized
    fun appendLog(context: Context, entry: String) {
        val ts = SimpleDateFormat("HH:mm:ss", Locale.getDefault()).format(Date())
        val line = "[$ts] $entry"
        val current = getLogs(context).toMutableList()
        current.add(0, line)
        while (current.size > MAX_LOGS) {
            current.removeAt(current.lastIndex)
        }
        val arr = JSONArray()
        current.forEach { arr.put(it) }
        prefs(context).edit().putString(KEY_EVENT_LOGS, arr.toString()).apply()
    }

    @Synchronized
    fun getLogs(context: Context): List<String> {
        val raw = prefs(context).getString(KEY_EVENT_LOGS, null) ?: return emptyList()
        return try {
            val arr = JSONArray(raw)
            List(arr.length()) { idx -> arr.optString(idx, "") }.filter { it.isNotEmpty() }
        } catch (_: Exception) {
            emptyList()
        }
    }

    @Synchronized
    fun clearLogs(context: Context) {
        prefs(context).edit().remove(KEY_EVENT_LOGS).apply()
    }
}
