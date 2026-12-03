package org.whatszepp.companion

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.text.InputType
import android.view.WindowManager
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

class MainActivity : Activity() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var status: TextView
    private lateinit var code: TextView
    private lateinit var copyCode: Button
    private val refresh = object : Runnable {
        override fun run() {
            val state = WhatsAppDirectClient.state
            status.setText(when (state.phase) {
                "connected" -> R.string.status_connected
                "loading" -> R.string.status_loading
                "connecting" -> R.string.status_connecting
                "number_required" -> R.string.status_number
                "pairing" -> R.string.status_pairing
                "pairing_error" -> R.string.status_pairing_error
                "session_error" -> R.string.status_session_error
                "engine_error" -> R.string.status_engine_error
                "disconnected" -> R.string.status_disconnected
                else -> R.string.status_stopped
            })
            code.text = state.pairingCode.orEmpty()
            copyCode.isEnabled = state.pairingCode != null
            handler.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        val panel = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            val margin = (24 * resources.displayMetrics.density).toInt()
            setPadding(margin, margin, margin, margin)
        }
        panel.addView(TextView(this).apply { text = "WhatsZepp Companion"; textSize = 26f })
        val number = EditText(this).apply {
            setHint(R.string.status_number)
            inputType = InputType.TYPE_CLASS_PHONE
            isSaveEnabled = false
        }
        panel.addView(number)
        fun button(label: Int, action: () -> Unit): Button = Button(this).apply {
            setText(label)
            setOnClickListener { action() }
            panel.addView(this)
        }
        button(R.string.connect) {
            val phone = number.text.toString().trim().replace(Regex("[\\s()-]"), "").removePrefix("+")
            if (!phone.matches(Regex("[1-9]\\d{6,14}"))) number.error = getString(R.string.status_number)
            else startBridge(phone)
        }
        button(R.string.resume_session) { startBridge(null) }
        status = TextView(this).also(panel::addView)
        code = TextView(this).apply { textSize = 29f }.also(panel::addView)
        copyCode = button(R.string.copy_code) {
            WhatsAppDirectClient.state.pairingCode?.let { copy(getString(R.string.pairing_code), it) }
        }
        button(R.string.copy_token) { copy(getString(R.string.copy_token), BridgeToken.get(this)) }
        button(R.string.contacts_access) { requestPermissions(arrayOf(Manifest.permission.READ_CONTACTS), 3) }
        button(R.string.gallery_access) {
            val permissions = when {
                Build.VERSION.SDK_INT >= 34 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES,
                    Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
                Build.VERSION.SDK_INT >= 33 -> arrayOf(Manifest.permission.READ_MEDIA_IMAGES)
                else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
            }
            requestPermissions(permissions, 2)
        }
        button(R.string.stop_service) { stopService(Intent(this, WhatsAppBridgeService::class.java)) }
        setContentView(ScrollView(this).apply { addView(panel) })
    }
    private fun startBridge(phone: String?) {
        val intent = Intent(this, WhatsAppBridgeService::class.java)
        if (phone != null) intent.putExtra("phone", phone)
        startForegroundService(intent)
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 1)
    }
    private fun copy(label: String, value: String) {
        val clip = ClipData.newPlainText(label, value)
        clip.description.extras = android.os.PersistableBundle().apply {
            putBoolean("android.content.extra.IS_SENSITIVE", true)
        }
        getSystemService(ClipboardManager::class.java)?.setPrimaryClip(clip)
    }
    override fun onStart() { super.onStart(); handler.post(refresh) }
    override fun onStop() { handler.removeCallbacks(refresh); super.onStop() }
}
