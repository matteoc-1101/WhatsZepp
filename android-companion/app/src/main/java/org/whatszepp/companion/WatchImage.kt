package org.whatszepp.companion

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.media.ThumbnailUtils
import android.util.Base64
import java.io.ByteArrayOutputStream

internal object WatchImage {
    data class Preview(val preview: String, val width: Int, val height: Int)

    fun fit(bitmap: Bitmap, size: Int): Preview {
        val ratio = minOf(1.0, size.toDouble() / maxOf(bitmap.width, bitmap.height))
        val width = (bitmap.width * ratio).toInt().coerceAtLeast(1)
        val height = (bitmap.height * ratio).toInt().coerceAtLeast(1)
        val scaled = Bitmap.createScaledBitmap(bitmap, width, height, true).copy(Bitmap.Config.RGB_565, false)
        return Preview(png(scaled), width, height)
    }

    fun avatar(bitmap: Bitmap): String {
        val size = 40
        val result = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(result)
        val clip = Path().apply { addCircle(20f, 20f, 20f, Path.Direction.CW) }
        canvas.clipPath(clip)
        canvas.drawColor(Color.BLACK)
        canvas.drawBitmap(ThumbnailUtils.extractThumbnail(bitmap, size, size), 0f, 0f, Paint(Paint.FILTER_BITMAP_FLAG))
        return png(result)
    }

    private fun png(bitmap: Bitmap): String = ByteArrayOutputStream().use { output ->
        check(bitmap.compress(Bitmap.CompressFormat.PNG, 100, output))
        Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP)
    }
}
