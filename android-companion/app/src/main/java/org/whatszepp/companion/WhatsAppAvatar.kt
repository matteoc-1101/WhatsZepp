package org.whatszepp.companion

import android.graphics.BitmapFactory
import java.io.ByteArrayOutputStream
import java.net.URI
import java.util.concurrent.TimeUnit
import javax.net.ssl.HttpsURLConnection

internal object WhatsAppAvatar {
    fun preview(chatId: String): String? = runCatching {
        val address = WhatsAppDirectClient.avatarUrl(chatId).get(2300, TimeUnit.MILLISECONDS)
            ?: return null
        val uri = URI(address)
        val host = uri.host?.lowercase() ?: return null
        if (uri.scheme != "https" || uri.userInfo != null || uri.port !in listOf(-1, 443) ||
            !(host.endsWith(".whatsapp.net") || host.endsWith(".whatsapp.com"))) return null
        val connection = uri.toURL().openConnection() as HttpsURLConnection
        val limit = 512 * 1024
        val bytes = try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 900
            connection.readTimeout = 900
            if (connection.responseCode != 200 || connection.contentLength > limit ||
                connection.contentType?.startsWith("image/") != true) return null
            connection.inputStream.use { input ->
                val output = ByteArrayOutputStream()
                val buffer = ByteArray(4096)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (output.size() + count > limit) return null
                    output.write(buffer, 0, count)
                }
                output.toByteArray()
            }
        } finally {
            connection.disconnect()
        }
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        if (options.outWidth !in 1..2048 || options.outHeight !in 1..2048) return null
        var sample = 1
        while (minOf(options.outWidth, options.outHeight) / sample >= 80) sample *= 2
        val image = BitmapFactory.decodeByteArray(bytes, 0, bytes.size,
            BitmapFactory.Options().apply { inSampleSize = sample }) ?: return null
        WatchImage.avatar(image)
    }.getOrNull()
}
