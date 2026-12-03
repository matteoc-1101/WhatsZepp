package org.whatszepp.companion

import android.annotation.SuppressLint
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import com.google.gson.Gson
import java.util.UUID
import java.util.concurrent.CompletableFuture
import java.util.concurrent.ConcurrentHashMap

object WhatsAppDirectClient {
    data class Chat(val id: String, val name: String, val lastMessage: String, val timestamp: Long,
        val phoneJid: String? = null, val unread: Int = 0)
    data class Message(val sender: String, val text: String, val fromMe: Boolean, val timestamp: Long,
        val status: Int = 0, val id: String? = null, val media: com.google.gson.JsonObject? = null)
    data class State(val connected: Boolean = false, val pairingCode: String? = null, val phase: String = "stopped")
    private data class Snapshot(val chats: List<Chat>, val messages: Map<String, List<Message>>)
    private data class Send(val id: String, val chatId: String, val text: String?,
        val latitude: Double?, val longitude: Double?, val media: String?, val mime: String?, val kind: String?)

    private val gson = Gson()
    private val main = Handler(Looper.getMainLooper())
    private val sends = ConcurrentHashMap<String, CompletableFuture<Boolean>>()
    private val avatarRequests = ConcurrentHashMap<String, CompletableFuture<String?>>()
    private val photoRequests = ConcurrentHashMap<String, CompletableFuture<String?>>()
    @Volatile private var snapshot = Snapshot(emptyList(), emptyMap())
    @Volatile var state = State()
        private set
    @Volatile private var generation = 0
    private var browser: WebView? = null
    private var ready = false
    private var phone: String? = null
    private const val HOST = "engine.whatszepp.invalid"
    private const val ORIGIN = "https://engine.whatszepp.invalid"

    fun getChats(limit: Int): List<Chat> = snapshot.chats.take(limit.coerceIn(1, 50))

    internal fun markRead(chatId: String, messageIds: List<String>) {
        main.post {
            if (!state.connected) return@post
            browser?.evaluateJavascript("window.WhatsZepp.markRead(" +
                gson.toJson(mapOf("chatId" to chatId, "messageIds" to messageIds)) + ")", null)
        }
    }

    internal fun react(chatId: String, messageId: String, text: String): CompletableFuture<Boolean> {
        val id = UUID.randomUUID().toString()
        val result = CompletableFuture<Boolean>()
        main.post {
            val view = browser
            if (view == null || !state.connected || sends.size >= 8) {
                result.complete(false)
                return@post
            }
            sends[id] = result
            view.evaluateJavascript("window.WhatsZepp.react(" +
                gson.toJson(mapOf("id" to id, "chatId" to chatId, "messageId" to messageId, "text" to text)) + ")", null)
            main.postDelayed({ sends.remove(id)?.complete(false) }, 11_000)
        }
        return result
    }

    internal fun avatarUrl(chatId: String): CompletableFuture<String?> {
        val result = CompletableFuture<String?>()
        val id = UUID.randomUUID().toString()
        main.post {
            val view = browser
            if (view == null || !state.connected || avatarRequests.size >= 4) {
                result.complete(null)
                return@post
            }
            avatarRequests[id] = result
            view.evaluateJavascript("window.WhatsZepp.avatar(" + gson.toJson(mapOf("id" to id, "chatId" to chatId)) + ")", null)
            main.postDelayed({ avatarRequests.remove(id)?.complete(null) }, 2100)
        }
        return result
    }

    internal fun photo(chatId: String, messageId: String, small: Boolean, audio: Boolean = false): CompletableFuture<String?> {
        val result = CompletableFuture<String?>()
        val id = UUID.randomUUID().toString()
        main.post {
            val view = browser
            if (view == null || !state.connected || photoRequests.size >= 2) {
                result.complete(null)
                return@post
            }
            photoRequests[id] = result
            view.evaluateJavascript("window.WhatsZepp.photo(" +
                gson.toJson(mapOf("id" to id, "chatId" to chatId, "messageId" to messageId,
                    "small" to small, "audio" to audio)) + ")", null)
            main.postDelayed({ photoRequests.remove(id)?.complete(null) }, 13500)
        }
        return result
    }
    fun getMessages(chatId: String, limit: Int): List<Message> =
        snapshot.messages[chatId].orEmpty().takeLast(limit.coerceIn(1, 50))

    fun sendMessage(chatId: String, text: String): CompletableFuture<Boolean> {
        val body = text.trim()
        require(body.isNotEmpty() && body.length <= 2048)
        return send(chatId, body, null, null)
    }

    fun sendLocation(chatId: String, latitude: Double, longitude: Double): CompletableFuture<Boolean> {
        require(latitude in -90.0..90.0 && longitude in -180.0..180.0)
        return send(chatId, null, latitude, longitude)
    }

    internal fun sendMedia(chatId: String, kind: String, mime: String, bytes: ByteArray): CompletableFuture<Boolean> {
        require(kind in setOf("image", "sticker", "audio") && bytes.size in 1..(2 * 1024 * 1024))
        val media = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
        return send(chatId, null, null, null, media, mime, kind)
    }

    private fun send(chatId: String, text: String?, latitude: Double?, longitude: Double?,
        media: String? = null, mime: String? = null, kind: String? = null): CompletableFuture<Boolean> {
        val raw = chatId.trim()
        val jid = if (raw.matches(Regex("\\+?[1-9]\\d{6,14}"))) raw.removePrefix("+") + "@s.whatsapp.net" else raw
        require(jid.matches(Regex("[0-9][0-9-]{0,40}@(s\\.whatsapp\\.net|lid|g\\.us)")))
        val result = CompletableFuture<Boolean>()
        val send = Send(UUID.randomUUID().toString(), jid, text, latitude, longitude, media, mime, kind)
        main.post {
            val view = browser
            if (view == null || !state.connected || sends.size >= 8) {
                result.complete(false)
                return@post
            }
            sends[send.id] = result
            view.evaluateJavascript("window.WhatsZepp.send(" + gson.toJson(send) + ")", null)
            main.postDelayed({ sends.remove(send.id)?.complete(false) }, if (media == null) 11_000 else 60_000)
        }
        return result
    }

    @SuppressLint("SetJavaScriptEnabled")
    internal fun start(context: Context, requestedPhone: String?) {
        check(Looper.myLooper() == Looper.getMainLooper())
        phone = requestedPhone
        if (browser != null) {
            if (ready && !state.connected) openEngine()
            return
        }
        val storage = SessionStorage(context)
        val current = ++generation
        state = State(phase = "loading")
        val view = WebView(context)
        browser = view
        view.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW
        }
        view.addJavascriptInterface(Host(storage, SessionStorage(context, "wa-inbox-v1"), current), "AndroidBridge")
        view.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
                val url = request.url
                if (url.scheme == "https" && url.host == HOST && url.port == -1 && url.query == null) {
                    return when (url.path) {
                        "/index.html" -> WebResourceResponse("text/html", "UTF-8", context.assets.open("index.html"))
                        "/engine.js" -> WebResourceResponse("application/javascript", "UTF-8", context.assets.open("engine.js"))
                        else -> blocked()
                    }
                }
                val domain = url.host.orEmpty()
                if (!request.isForMainFrame && url.scheme == "https" &&
                    (domain.endsWith(".whatsapp.com") || domain.endsWith(".whatsapp.net"))) return null
                return blocked()
            }

            override fun onRenderProcessGone(view: WebView, detail: android.webkit.RenderProcessGoneDetail): Boolean {
                stop()
                state = State(phase = "engine_error")
                return true
            }
        }
        view.loadUrl(ORIGIN + "/index.html")
        main.postDelayed({
            if (generation == current && !ready) state = State(phase = "engine_error")
        }, 12_000)
    }

    private fun blocked() = WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", emptyMap(), byteArrayOf().inputStream())

    private fun openEngine() {
        browser?.evaluateJavascript("window.WhatsZepp.open(" + gson.toJson(phone) + ")", null)
        phone = null
    }

    internal fun stop() {
        ++generation
        ready = false
        phone = null
        state = State()
        snapshot = Snapshot(emptyList(), emptyMap())
        sends.values.forEach { it.complete(false) }
        sends.clear()
        avatarRequests.values.forEach { it.complete(null) }
        avatarRequests.clear()
        photoRequests.values.forEach { it.complete(null) }
        photoRequests.clear()
        browser?.let { view ->
            view.removeJavascriptInterface("AndroidBridge")
            view.stopLoading()
            view.destroy()
        }
        browser = null
    }

    internal class Host(private val storage: SessionStorage, private val history: SessionStorage, private val current: Int) {
        @JavascriptInterface fun ready() {
            main.post {
                if (current == generation) {
                    ready = true
                    openEngine()
                }
            }
        }

        @JavascriptInterface fun readSession(): String? =
            if (current == generation) runCatching { storage.read() }.getOrNull() else null

        @JavascriptInterface fun commitSession(snapshot: String): Boolean =
            current == generation && runCatching { storage.write(snapshot) }.isSuccess

        @JavascriptInterface fun publishState(phase: String, code: String?) {
            if (current == generation && phase in setOf("number_required", "connecting", "pairing", "connected",
                    "disconnected", "session_error", "engine_error", "pairing_error")) {
                state = State(phase == "connected", code?.takeIf { it.matches(Regex("[A-Za-z0-9-]{8,10}")) }, phase)
            }
        }

        @JavascriptInterface fun restoreSnapshot(): String? =
            if (current == generation) runCatching { history.read() }.getOrNull() else null

        @JavascriptInterface fun publishSnapshot(json: String) {
            if (current != generation || json.length > 2_500_000) return
            runCatching { gson.fromJson(json, Snapshot::class.java) }.getOrNull()?.let { value ->
                snapshot = value
                runCatching { history.write(json) }
            }
        }

        @JavascriptInterface fun sent(id: String, success: Boolean) {
            if (current == generation) sends.remove(id)?.complete(success)
        }
        @JavascriptInterface fun avatarResult(id: String, url: String?) {
            if (current == generation) avatarRequests.remove(id)?.complete(url?.takeIf { it.length <= 2048 })
        }
        @JavascriptInterface fun photoResult(id: String, base64: String?) {
            if (current == generation) photoRequests.remove(id)?.complete(base64?.takeIf { it.length <= 10_700_000 })
        }
    }
}
