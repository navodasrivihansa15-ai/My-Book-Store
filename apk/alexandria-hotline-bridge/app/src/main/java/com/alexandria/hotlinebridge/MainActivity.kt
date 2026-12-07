package com.alexandria.hotlinebridge

import android.Manifest
import android.annotation.SuppressLint
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.widget.TextView
import android.widget.Toast
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import com.google.android.material.button.MaterialButton
import com.google.android.material.switchmaterial.SwitchMaterial
import com.google.android.material.textfield.TextInputEditText
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

class MainActivity : AppCompatActivity() {

    private val uiScope = CoroutineScope(SupervisorJob() + Dispatchers.Main)

    private lateinit var tvStatusBadge: TextView
    private lateinit var tvStatusSubtitle: TextView
    private lateinit var btnToggleBridge: MaterialButton

    private lateinit var tvPermSummary: TextView
    private lateinit var btnRequestPermissions: MaterialButton
    private lateinit var btnBatteryOptimization: MaterialButton

    private lateinit var etSupabaseUrl: TextInputEditText
    private lateinit var etSupabaseKey: TextInputEditText
    private lateinit var etWebhookSecret: TextInputEditText
    private lateinit var etVoicemailUrl: TextInputEditText
    private lateinit var switchAutoSms: SwitchMaterial
    private lateinit var etSmsTemplate: TextInputEditText
    private lateinit var btnSaveConfig: MaterialButton

    private lateinit var btnTestRing: MaterialButton
    private lateinit var btnClearLogs: MaterialButton
    private lateinit var tvEventLogs: TextView

    private val logUpdateReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            refreshLogs()
        }
    }

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) {
        updatePermissionSummary()
        val missing = getMissingPermissions()
        if (missing.isEmpty()) {
            Toast.makeText(this, "✅ All required permissions granted!", Toast.LENGTH_SHORT).show()
        } else {
            Toast.makeText(
                this,
                "⚠️ ${missing.size} permission(s) still missing. Some features may not work.",
                Toast.LENGTH_LONG
            ).show()
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        bindViews()
        loadSavedConfig()
        setupListeners()
        updateBridgeUi()
        updatePermissionSummary()
        refreshLogs()

        // Ensure service stays running if user previously enabled Bridge
        if (HotlinePrefs.isBridgeActive(this)) {
            HotlineForegroundService.start(this)
        }
    }

    override fun onResume() {
        super.onResume()
        ContextCompat.registerReceiver(
            this,
            logUpdateReceiver,
            IntentFilter(SupabaseWebhookClient.ACTION_LOG_UPDATED),
            ContextCompat.RECEIVER_NOT_EXPORTED
        )
        updateBridgeUi()
        updatePermissionSummary()
        refreshLogs()
    }

    override fun onPause() {
        super.onPause()
        try {
            unregisterReceiver(logUpdateReceiver)
        } catch (_: Exception) {
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        uiScope.cancel()
    }

    private fun bindViews() {
        tvStatusBadge = findViewById(R.id.tvStatusBadge)
        tvStatusSubtitle = findViewById(R.id.tvStatusSubtitle)
        btnToggleBridge = findViewById(R.id.btnToggleBridge)

        tvPermSummary = findViewById(R.id.tvPermSummary)
        btnRequestPermissions = findViewById(R.id.btnRequestPermissions)
        btnBatteryOptimization = findViewById(R.id.btnBatteryOptimization)

        etSupabaseUrl = findViewById(R.id.etSupabaseUrl)
        etSupabaseKey = findViewById(R.id.etSupabaseKey)
        etWebhookSecret = findViewById(R.id.etWebhookSecret)
        etVoicemailUrl = findViewById(R.id.etVoicemailUrl)
        switchAutoSms = findViewById(R.id.switchAutoSms)
        etSmsTemplate = findViewById(R.id.etSmsTemplate)
        btnSaveConfig = findViewById(R.id.btnSaveConfig)

        btnTestRing = findViewById(R.id.btnTestRing)
        btnClearLogs = findViewById(R.id.btnClearLogs)
        tvEventLogs = findViewById(R.id.tvEventLogs)
    }

    private fun loadSavedConfig() {
        etSupabaseUrl.setText(HotlinePrefs.getSupabaseUrl(this))
        etSupabaseKey.setText(HotlinePrefs.getSupabaseAnonKey(this))
        etWebhookSecret.setText(HotlinePrefs.getWebhookSecret(this))
        etVoicemailUrl.setText(HotlinePrefs.getVoicemailBaseUrl(this))
        switchAutoSms.isChecked = HotlinePrefs.isAutoSmsEnabled(this)
        etSmsTemplate.setText(HotlinePrefs.getSmsTemplate(this))
    }

    private fun setupListeners() {
        btnToggleBridge.setOnClickListener {
            val currentlyActive = HotlinePrefs.isBridgeActive(this)
            if (!currentlyActive) {
                saveConfigValues(showToast = false)
                if (HotlinePrefs.getSupabaseUrl(this).isEmpty() || HotlinePrefs.getSupabaseAnonKey(this).isEmpty()) {
                    Toast.makeText(
                        this,
                        "⚠️ Please enter Supabase URL and Anon Key first!",
                        Toast.LENGTH_LONG
                    ).show()
                    return@setOnClickListener
                }
                HotlinePrefs.setBridgeActive(this, true)
                HotlinePrefs.setLastCallState(this, "IDLE")
                HotlineForegroundService.start(this)
                HotlinePrefs.appendLog(this, "🟢 Hotline Bridge started (24/7 foreground active)")
            } else {
                HotlinePrefs.setBridgeActive(this, false)
                HotlinePrefs.setLastCallState(this, "IDLE")
                HotlineForegroundService.stop(this)
                HotlinePrefs.appendLog(this, "🔴 Hotline Bridge stopped by operator")
            }
            updateBridgeUi()
            refreshLogs()
        }

        btnRequestPermissions.setOnClickListener {
            val missing = getMissingPermissions()
            if (missing.isEmpty()) {
                Toast.makeText(this, "✅ All permissions are already granted!", Toast.LENGTH_SHORT).show()
            } else {
                permissionLauncher.launch(missing.toTypedArray())
            }
        }

        btnBatteryOptimization.setOnClickListener {
            requestBatteryExemption()
        }

        btnSaveConfig.setOnClickListener {
            saveConfigValues(showToast = true)
        }

        btnTestRing.setOnClickListener {
            saveConfigValues(showToast = false)
            btnTestRing.isEnabled = false
            btnTestRing.text = "⏳ Sending Test Ring..."
            uiScope.launch {
                val ok = SupabaseWebhookClient.sendEvent(
                    context = this@MainActivity,
                    eventType = "RINGING",
                    phone = "0771234567",
                    callerName = "Test Caller (Android Bridge)"
                )
                btnTestRing.isEnabled = true
                btnTestRing.text = "📞 Test Ring"
                refreshLogs()
                Toast.makeText(
                    this@MainActivity,
                    if (ok) "✅ Test RINGING sent! Check your PC Admin Dashboard."
                    else "❌ Test failed — check Event Log & Supabase credentials.",
                    Toast.LENGTH_LONG
                ).show()
            }
        }

        btnClearLogs.setOnClickListener {
            HotlinePrefs.clearLogs(this)
            refreshLogs()
        }
    }

    private fun saveConfigValues(showToast: Boolean) {
        HotlinePrefs.setSupabaseUrl(this, etSupabaseUrl.text?.toString().orEmpty())
        HotlinePrefs.setSupabaseAnonKey(this, etSupabaseKey.text?.toString().orEmpty())
        HotlinePrefs.setWebhookSecret(
            this,
            etWebhookSecret.text?.toString().orEmpty().ifBlank { HotlinePrefs.DEFAULT_WEBHOOK_SECRET }
        )
        HotlinePrefs.setVoicemailBaseUrl(
            this,
            etVoicemailUrl.text?.toString().orEmpty().ifBlank { HotlinePrefs.DEFAULT_VOICEMAIL_URL }
        )
        HotlinePrefs.setAutoSmsEnabled(this, switchAutoSms.isChecked)
        HotlinePrefs.setSmsTemplate(
            this,
            etSmsTemplate.text?.toString().orEmpty().ifBlank { HotlinePrefs.DEFAULT_SMS_TEMPLATE }
        )
        if (showToast) {
            HotlinePrefs.appendLog(this, "💾 Configuration saved")
            refreshLogs()
            Toast.makeText(this, "💾 Configuration saved!", Toast.LENGTH_SHORT).show()
        }
    }

    private fun updateBridgeUi() {
        val active = HotlinePrefs.isBridgeActive(this)
        if (active) {
            tvStatusBadge.text = "🟢 Bridge Running 24/7"
            tvStatusBadge.setTextColor(ContextCompat.getColor(this, R.color.status_online))
            tvStatusSubtitle.text = "Listening for phone calls & syncing live to Alexandria Admin Dashboard."
            btnToggleBridge.text = "⏹️ Stop Hotline Bridge"
            btnToggleBridge.setBackgroundColor(ContextCompat.getColor(this, R.color.status_danger))
        } else {
            tvStatusBadge.text = "🔴 Bridge Stopped"
            tvStatusBadge.setTextColor(ContextCompat.getColor(this, R.color.status_danger))
            tvStatusSubtitle.text = "Tap Start Bridge below to begin 24/7 live Caller ID & Auto-SMS."
            btnToggleBridge.text = "▶️ Start Hotline Bridge (24/7)"
            btnToggleBridge.setBackgroundColor(ContextCompat.getColor(this, R.color.royal_blue))
        }
    }

    private fun requiredPermissions(): List<String> {
        val perms = mutableListOf(
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.READ_CONTACTS,
            Manifest.permission.SEND_SMS
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            perms.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        return perms
    }

    private fun getMissingPermissions(): List<String> =
        requiredPermissions().filter {
            ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED
        }

    private fun updatePermissionSummary() {
        val missing = getMissingPermissions()
        val pm = getSystemService(PowerManager::class.java)
        val ignoringBattery = pm?.isIgnoringBatteryOptimizations(packageName) == true

        val permText = if (missing.isEmpty()) {
            "✅ Permissions: All Granted"
        } else {
            "⚠️ Missing ${missing.size} permission(s): ${missing.joinToString(", ") { it.substringAfterLast('.') }}"
        }
        val battText = if (ignoringBattery) {
            "✅ Battery: Unrestricted (24/7 Safe)"
        } else {
            "⚠️ Battery: Optimized (Tap Exempt Battery)"
        }
        tvPermSummary.text = "$permText\n$battText"
    }

    @SuppressLint("BatteryLife")
    private fun requestBatteryExemption() {
        try {
            val pm = getSystemService(PowerManager::class.java)
            if (pm?.isIgnoringBatteryOptimizations(packageName) == true) {
                Toast.makeText(this, "✅ Battery optimization is already disabled!", Toast.LENGTH_SHORT).show()
                return
            }
            val intent = Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS).apply {
                data = Uri.parse("package:$packageName")
            }
            startActivity(intent)
        } catch (_: Exception) {
            startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS))
        }
    }

    private fun refreshLogs() {
        val logs = HotlinePrefs.getLogs(this)
        tvEventLogs.text = if (logs.isEmpty()) {
            "No events logged yet. Tap '📞 Test Ring' to verify your Supabase connection."
        } else {
            logs.joinToString("\n")
        }
    }
}
