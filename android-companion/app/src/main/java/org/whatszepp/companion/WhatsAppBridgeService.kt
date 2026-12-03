package org.whatszepp.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.IBinder
import android.util.Base64
import com.google.gson.Gson
import com.google.gson.GsonBuilder
import fi.iki.elonen.NanoHTTPD
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.concurrent.TimeUnit

internal object BridgeToken {
    @Synchronized fun get(context: Context): String {
        val prefs = context.getSharedPreferences("local-bridge", Context.MODE_PRIVATE)
        return prefs.getString("token", null) ?: Base64.encodeToString(ByteArray(32).apply {
            SecureRandom().nextBytes(this)
        }, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP).also {
            check(prefs.edit().putString("token", it).commit())
        }
    }
}

class WhatsAppBridgeService : Service() {
    private var server: LoopbackServer? = null
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == "stop") {
            stopSelf()
            return START_NOT_STICKY
        }
        val manager = requireNotNull(getSystemService(NotificationManager::class.java))
        manager.createNotificationChannel(NotificationChannel("bridge", "WhatsZepp", NotificationManager.IMPORTANCE_LOW))
        val launch = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        startForeground(1, Notification.Builder(this, "bridge")
            .setContentTitle("WhatsZepp Companion").setContentText(getString(R.string.bridge_active))
            .setSmallIcon(android.R.drawable.stat_notify_sync).setContentIntent(launch).setOngoing(true).build())
        try {
            if (server == null) {
                server = LoopbackServer(BridgeToken.get(this), PhoneGallery(applicationContext),
                    ContactNames(applicationContext)).also { it.start(5000, false) }
            }
            WhatsAppDirectClient.start(applicationContext, intent?.getStringExtra("phone"))
        } catch (_: Exception) {
            stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        server?.stop()
        server = null
        WhatsAppDirectClient.stop()
        super.onDestroy()
    }
}

internal class LoopbackServer(private val token: String, private val gallery: PhoneGallery,
    private val contacts: ContactNames) : NanoHTTPD("127.0.0.1", 8080) {
    private data class SendRequest(val chatId: String?, val text: String?, val latitude: Double?, val longitude: Double?)
    private data class MediaRequest(val chatId: String?, val kind: String?, val photo: Long?, val audio: String?)
    private data class ReadRequest(val chatId: String?, val ids: List<String>?)
    private data class ReactionRequest(val chatId: String?, val messageId: String?, val text: String?)
    private val gson: Gson = GsonBuilder().serializeNulls().create()
    private val client = WhatsAppDirectClient
    private val mediaJobs = java.util.concurrent.ConcurrentHashMap<String, java.util.concurrent.CompletableFuture<Boolean>>()
    private val jobExpiry = android.os.Handler(android.os.Looper.getMainLooper())

    override fun serve(session: IHTTPSession): Response {
        val host = session.headers["host"]
        if (host != "127.0.0.1:8080" || session.headers.containsKey("origin") || session.headers.containsKey("transfer-encoding")) {
            return error(Response.Status.FORBIDDEN, "not-local")
        }
        val auth = session.headers["authorization"].orEmpty()
        if (!MessageDigest.isEqual(auth.toByteArray(), ("Bearer " + token).toByteArray())) {
            return error(Response.Status.UNAUTHORIZED, "authentication-required")
        }
        val query = session.parameters
        val limit = query["limit"]?.firstOrNull()?.toIntOrNull()?.coerceIn(1, 50) ?: 20
        return try {
            when {
                session.method == Method.GET && session.uri == "/audio" -> {
                    val chatId = requireNotNull(query["chatId"]?.singleOrNull())
                    val messageId = requireNotNull(query["messageId"]?.singleOrNull())
                    val encoded = client.photo(chatId, messageId, false, true).get(14, TimeUnit.SECONDS)
                        ?: return error(Response.Status.NOT_FOUND, "audio-unavailable")
                    val original = Base64.decode(encoded, Base64.NO_WRAP)
                    val audio = try {
                        if (query["container"]?.singleOrNull() == "ogg") WatchOpus.oggForPlayback(original)
                        else WatchOpus.forPlayback(original)
                    } catch (_: IllegalArgumentException) {
                        return error(Response.Status.BAD_REQUEST, "audio-format")
                    }
                    json(Response.Status.OK, mapOf("preview" to Base64.encodeToString(audio, Base64.NO_WRAP)))
                }
                session.method == Method.POST && session.uri == "/react" -> {
                    if (!client.state.connected) return error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                    val request = gson.fromJson(readJson(session, 4096), ReactionRequest::class.java)
                    val chatId = requireNotNull(request.chatId)
                    val messageId = requireNotNull(request.messageId)
                    val text = requireNotNull(request.text)
                    require(messageId.length in 1..128 && text in setOf("👍", "❤️", "😂", "😮", "😢", "🙏"))
                    json(Response.Status.OK, mapOf("success" to client.react(chatId, messageId, text).get(12, TimeUnit.SECONDS)))
                }
                session.method == Method.POST && session.uri == "/read" -> {
                    if (!client.state.connected) return error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                    val request = gson.fromJson(readJson(session, 4096), ReadRequest::class.java)
                    val chatId = requireNotNull(request.chatId)
                    val ids = requireNotNull(request.ids)
                    require(ids.size in 1..12 && ids.all { it.length in 1..128 })
                    client.markRead(chatId, ids)
                    json(Response.Status.OK, mapOf("success" to true))
                }
                session.method == Method.GET && session.uri == "/gallery" -> {
                    val offset = query["offset"]?.firstOrNull()?.toIntOrNull()?.coerceIn(0, 100000) ?: 0
                    json(Response.Status.OK, mapOf("items" to gallery.recent(offset)))
                }
                session.method == Method.GET && session.uri == "/gallery-preview" -> {
                    val id = requireNotNull(query["id"]?.singleOrNull()?.toLongOrNull())
                    json(Response.Status.OK, mapOf("preview" to gallery.preview(id)))
                }
                session.method == Method.GET && session.uri == "/image" -> {
                    val size = if (query["small"]?.singleOrNull() == "1") 64 else 312
                    val photoId = query["photo"]?.singleOrNull()?.toLongOrNull()
                    val preview = if (photoId != null) gallery.expanded(photoId, size) else {
                        val chatId = requireNotNull(query["chatId"]?.singleOrNull())
                        val messageId = requireNotNull(query["messageId"]?.singleOrNull())
                        val encoded = client.photo(chatId, messageId, size == 64).get(14, TimeUnit.SECONDS)
                            ?: return error(Response.Status.NOT_FOUND, "image-unavailable")
                        val bytes = Base64.decode(encoded, Base64.NO_WRAP)
                        val bounds = android.graphics.BitmapFactory.Options().apply { inJustDecodeBounds = true }
                        android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size, bounds)
                        require(bounds.outWidth > 0 && bounds.outHeight > 0)
                        var sample = 1
                        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > 620) sample *= 2
                        val image = android.graphics.BitmapFactory.decodeByteArray(bytes, 0, bytes.size,
                            android.graphics.BitmapFactory.Options().apply { inSampleSize = sample })
                        image?.let { WatchImage.fit(it, size) }
                    }
                    if (preview == null) error(Response.Status.NOT_FOUND, "image-unavailable")
                    else json(Response.Status.OK, preview)
                }
                session.method == Method.GET && session.uri == "/media-result" -> {
                    val id = query["id"]?.firstOrNull() ?: return error(Response.Status.BAD_REQUEST, "id-required")
                    val job = mediaJobs[id] ?: return error(Response.Status.NOT_FOUND, "media-job-lost")
                    json(Response.Status.OK, if (job.isDone) mapOf("success" to job.getNow(false)) else mapOf("pending" to true))
                }
                session.method == Method.POST && session.uri == "/media" -> {
                    if (!client.state.connected) return error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                    val request = gson.fromJson(readJson(session, 550000), MediaRequest::class.java)
                    val chatId = requireNotNull(request.chatId)
                    val kind = requireNotNull(request.kind)
                    val (bytes, mime) = when (kind) {
                        "image" -> gallery.load(requireNotNull(request.photo), false) to "image/jpeg"
                        "sticker" -> gallery.load(requireNotNull(request.photo), true) to "image/webp"
                        "audio" -> {
                            val audio = Base64.decode(requireNotNull(request.audio), Base64.DEFAULT)
                            WatchOpus.toOgg(audio) to "audio/ogg"
                        }
                        else -> return error(Response.Status.BAD_REQUEST, "invalid-media")
                    }
                    val id = java.util.UUID.randomUUID().toString()
                    synchronized(mediaJobs) {
                        if (mediaJobs.size >= 12) return error(Response.Status.SERVICE_UNAVAILABLE, "media-busy")
                        mediaJobs[id] = client.sendMedia(chatId, kind, mime, bytes)
                    }
                    jobExpiry.postDelayed({ mediaJobs.remove(id) }, 120_000)
                    json(Response.Status.OK, mapOf("id" to id))
                }
                session.method == Method.GET && session.uri == "/status" ->
                    json(Response.Status.OK, client.state.let { mapOf("connected" to it.connected, "pairingCode" to it.pairingCode) })
                session.method == Method.GET && session.uri == "/avatar" -> {
                    val id = query["chatId"]?.singleOrNull()
                    val chat = client.getChats(50).find { it.id == id }
                    val preview = chat?.let { WhatsAppAvatar.preview(it.id) }
                    val name = client.getChats(50).find { it.id == id }?.let(contacts::displayName)
                    json(Response.Status.OK, mapOf("chatId" to id, "preview" to preview, "name" to name))
                }
                session.method == Method.GET && session.uri == "/chats" ->
                    if (client.state.connected) json(Response.Status.OK, client.getChats(limit).map { chat ->
                        mapOf("id" to chat.id, "name" to contacts.displayName(chat),
                            "lastMessage" to chat.lastMessage, "timestamp" to chat.timestamp,
                            "hasAvatar" to true, "unread" to chat.unread)
                    })
                    else error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                session.method == Method.GET && session.uri == "/messages" -> {
                    val id = query["chatId"]?.singleOrNull() ?: return error(Response.Status.BAD_REQUEST, "chatId-required")
                    if (client.state.connected) json(Response.Status.OK, client.getMessages(id, limit).map { message ->
                        mapOf("id" to message.id, "text" to message.text, "sender" to message.sender,
                            "fromMe" to message.fromMe, "timestamp" to message.timestamp, "status" to message.status,
                            "image" to (message.media != null && message.media.get("kind")?.asString != "audio"),
                            "audio" to (message.media?.get("kind")?.asString == "audio"))
                    })
                    else error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                }
                session.method == Method.POST && session.uri == "/send" -> {
                    if (!client.state.connected) return error(Response.Status.SERVICE_UNAVAILABLE, "disconnected")
                    if (session.headers["content-type"]?.substringBefore(';')?.lowercase() != "application/json") {
                        return error(Response.Status.BAD_REQUEST, "json-required")
                    }
                    val length = session.headers["content-length"]?.toIntOrNull() ?: 0
                    if (length !in 1..8192) return error(Response.Status.BAD_REQUEST, "invalid-length")
                    val bytes = ByteArray(length)
                    java.io.DataInputStream(session.inputStream).readFully(bytes)
                    val request = gson.fromJson(bytes.toString(Charsets.UTF_8), SendRequest::class.java)
                    val id = requireNotNull(request.chatId)
                    val result = if (request.latitude != null || request.longitude != null) {
                        client.sendLocation(id, requireNotNull(request.latitude), requireNotNull(request.longitude))
                    } else client.sendMessage(id, requireNotNull(request.text))
                    val sent = result.get(12, TimeUnit.SECONDS)
                    json(if (sent) Response.Status.OK else Response.Status.SERVICE_UNAVAILABLE, mapOf("success" to sent))
                }
                else -> error(Response.Status.NOT_FOUND, "not-found")
            }
        } catch (_: SecurityException) {
            error(Response.Status.FORBIDDEN, "gallery-permission")
        } catch (_: IllegalArgumentException) {
            error(Response.Status.BAD_REQUEST, "invalid-request")
        } catch (_: com.google.gson.JsonParseException) {
            error(Response.Status.BAD_REQUEST, "invalid-json")
        } catch (_: Exception) {
            error(Response.Status.SERVICE_UNAVAILABLE, "result-unavailable")
        }
    }
    private fun readJson(session: IHTTPSession, maxBytes: Int): String {
        require(session.headers["content-type"]?.substringBefore(';')?.lowercase() == "application/json")
        val length = session.headers["content-length"]?.toIntOrNull() ?: 0
        require(length in 1..maxBytes)
        val bytes = ByteArray(length)
        java.io.DataInputStream(session.inputStream).readFully(bytes)
        return bytes.toString(Charsets.UTF_8)
    }
    private fun error(code: Response.Status, value: String) = json(code, mapOf("success" to false, "error" to value))
    private fun json(code: Response.Status, value: Any): Response =
        newFixedLengthResponse(code, "application/json; charset=utf-8", gson.toJson(value)).apply {
            addHeader("Cache-Control", "no-store")
        }
}
