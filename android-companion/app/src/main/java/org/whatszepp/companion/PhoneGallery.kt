package org.whatszepp.companion

import android.content.ContentUris
import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.ThumbnailUtils
import android.os.Build
import android.provider.MediaStore
import android.util.Base64
import android.util.Size
import java.io.ByteArrayOutputStream

internal class PhoneGallery(private val context: Context) {
    private val resolver = context.contentResolver
    private val collection = MediaStore.Images.Media.EXTERNAL_CONTENT_URI
    private val key = MediaStore.Images.Media._ID
    data class Photo(val id: String)

    fun recent(offset: Int): List<Photo> = buildList {
        checkAccess()
        resolver.query(collection, arrayOf(key), null, null,
            "${MediaStore.Images.Media.DATE_ADDED} DESC, ${key} DESC")?.use { cursor ->
            if (!cursor.moveToPosition(offset)) return@use
            do {
                add(Photo(cursor.getLong(0).toString()))
            } while (size < 4 && cursor.moveToNext())
        }
    }

    fun preview(id: Long): String? {
        checkAccess()
        val image = if (Build.VERSION.SDK_INT >= 29) {
            runCatching { resolver.loadThumbnail(ContentUris.withAppendedId(collection, id), Size(40, 40), null) }.getOrNull()
        } else {
            @Suppress("DEPRECATION")
            MediaStore.Images.Thumbnails.getThumbnail(resolver, id, MediaStore.Images.Thumbnails.MINI_KIND, null)
        } ?: return null
        val scaled = ThumbnailUtils.extractThumbnail(image, 32, 32).copy(Bitmap.Config.RGB_565, false)
        return Base64.encodeToString(encode(scaled, Bitmap.CompressFormat.PNG, 100), Base64.NO_WRAP)
    }

    fun load(id: Long, sticker: Boolean): ByteArray {
        checkAccess()
        val uri = ContentUris.withAppendedId(collection, id)
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        resolver.openInputStream(uri)?.use { BitmapFactory.decodeStream(it, null, bounds) }
        require(bounds.outWidth > 0 && bounds.outHeight > 0)
        var sample = 1
        val cap = if (sticker) 512 else 1280
        while (maxOf(bounds.outWidth, bounds.outHeight) / sample > cap) sample *= 2
        val source = requireNotNull(resolver.openInputStream(uri)?.use {
            BitmapFactory.decodeStream(it, null, BitmapFactory.Options().apply { inSampleSize = sample })
        })
        if (!sticker) return encode(source, Bitmap.CompressFormat.JPEG, 85)
        val square = ThumbnailUtils.extractThumbnail(source, 512, 512)
        val webp = if (Build.VERSION.SDK_INT >= 30) Bitmap.CompressFormat.WEBP_LOSSY else {
            @Suppress("DEPRECATION")
            Bitmap.CompressFormat.WEBP
        }
        for (quality in listOf(70, 50, 30, 15, 5)) {
            val bytes = encode(square, webp, quality)
            if (bytes.size <= 100_000) return bytes
        }
        throw IllegalArgumentException("Sticker too large")
    }

    fun expanded(id: Long, size: Int): WatchImage.Preview? {
        checkAccess()
        val bitmap = if (Build.VERSION.SDK_INT >= 29) {
            resolver.loadThumbnail(ContentUris.withAppendedId(collection, id), Size(size, size), null)
        } else {
            val bytes = load(id, false)
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
        } ?: return null
        return WatchImage.fit(bitmap, size)
    }

    private fun checkAccess() {
        val permission = if (Build.VERSION.SDK_INT >= 33) android.Manifest.permission.READ_MEDIA_IMAGES
            else android.Manifest.permission.READ_EXTERNAL_STORAGE
        val granted = android.content.pm.PackageManager.PERMISSION_GRANTED
        if (context.checkSelfPermission(permission) == granted) return
        if (Build.VERSION.SDK_INT >= 34 &&
            context.checkSelfPermission(android.Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED) == granted) return
        throw SecurityException("Gallery permission required")
    }

    private fun encode(bitmap: Bitmap, format: Bitmap.CompressFormat, quality: Int) =
        ByteArrayOutputStream().use { output ->
            check(bitmap.compress(format, quality, output))
            output.toByteArray()
        }
}
