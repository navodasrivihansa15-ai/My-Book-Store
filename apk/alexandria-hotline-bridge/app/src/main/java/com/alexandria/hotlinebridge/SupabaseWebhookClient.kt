package com.alexandria.hotlinebridge

import android.content.Context
import android.content.Intent
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object SupabaseWebhookClient {
    const val ACTION_LOG_UPDATED = "com.alexandria.hotlinebridge.LOG_UPDATED"
    private const val TIMEOUT_MS = 10_000

    fun notifyLogUpdated(context: Context) {
        val intent = Intent(ACTION_LOG_UPDATED).apply {
            setPackage(context.packageName)
        }
        context.sendBroadcast(intent)
    }

    suspend fun sendEvent(
        context: Context,
        eventType: String,
        phone: String,
        callerName: String
    ): Boolean = withContext(Dispatchers.IO) {
        val baseUrl = HotlinePrefs.getSupabaseUrl(context).trimEnd('/')
        val anonKey = HotlinePrefs.getSupabaseAnonKey(context)
        val secret = HotlinePrefs.getWebhookSecret(context)

        if (baseUrl.isEmpty() || anonKey.isEmpty()) {
            HotlinePrefs.appendLog(context, "⚠️ $eventType skipped — Supabase URL / Anon Key not configured.")
            notifyLogUpdated(context)
            return@withContext false
        }

        val endpoint = "$baseUrl/rest/v1/rpc/handle_android_hotline_event"
        var conn: HttpURLConnection? = null

        try {
            val payload = JSONObject().apply {
                put("p_webhook_secret", secret)
                put("p_event_type", eventType)
                put("p_phone", phone.ifBlank { "Unknown" })
                put("p_caller_name", callerName.ifBlank { "Phone Caller" })
            }

            conn = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = TIMEOUT_MS
                readTimeout = TIMEOUT_MS
                doOutput = true
                setRequestProperty("apikey", anonKey)
                setRequestProperty("Authorization", "Bearer $anonKey")
                setRequestProperty("Content-Type", "application/json; charset=UTF-8")
                setRequestProperty("Accept", "application/json")
            }

            OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use { writer ->
                writer.write(payload.toString())
                writer.flush()
            }

            val statusCode = conn.responseCode
            val stream = if (statusCode in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.let {
                BufferedReader(InputStreamReader(it, Charsets.UTF_8)).use { br -> br.readText() }
            }.orEmpty()

            if (statusCode in 200..299) {
                HotlinePrefs.appendLog(context, "✅ $eventType sent ($phone) [HTTP $statusCode]")
                notifyLogUpdated(context)
                true
            } else {
                val snippet = body.take(140).replace('\n', ' ')
                HotlinePrefs.appendLog(context, "❌ $eventType failed [HTTP $statusCode]: $snippet")
                notifyLogUpdated(context)
                false
            }
        } catch (e: Exception) {
            HotlinePrefs.appendLog(context, "❌ $eventType error: ${e.message ?: e.javaClass.simpleName}")
            notifyLogUpdated(context)
            false
        } finally {
            conn?.disconnect()
        }
    }
}
