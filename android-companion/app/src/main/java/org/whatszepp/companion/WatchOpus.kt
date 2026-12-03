package org.whatszepp.companion

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder

internal object WatchOpus {
    fun forPlayback(audio: ByteArray): ByteArray {
        if (!isOgg(audio)) {
            toOgg(audio) // Validate raw Zepp packets before forwarding them.
            return audio
        }
        require(audio.size in 47..400_000)
        val output = ByteArrayOutputStream()
        val raw = java.io.DataOutputStream(output)
        val packet = ByteArrayOutputStream()
        var index = 0
        var packetIndex = 0
        while (index < audio.size) {
            require(index + 27 <= audio.size && String(audio, index, 4, Charsets.US_ASCII) == "OggS")
            val segments = audio[index + 26].toInt() and 255
            var data = index + 27 + segments
            require(data <= audio.size)
            for (segment in 0 until segments) {
                val size = audio[index + 27 + segment].toInt() and 255
                require(data + size <= audio.size && packet.size() + size <= 65025)
                packet.write(audio, data, size)
                data += size
                if (size == 255) continue
                val bytes = packet.toByteArray()
                packet.reset()
                when (packetIndex++) {
                    0 -> require(bytes.size >= 19 && String(bytes, 0, 8, Charsets.US_ASCII) == "OpusHead")
                    1 -> require(bytes.size >= 8 && String(bytes, 0, 8, Charsets.US_ASCII) == "OpusTags")
                    else -> {
                        require(bytes.size in 1..1275)
                        raw.writeInt(bytes.size)
                        raw.writeInt(0)
                        raw.write(bytes)
                    }
                }
            }
            index = data
        }
        require(packet.size() == 0 && packetIndex > 2)
        return output.toByteArray()
    }

    fun oggForPlayback(audio: ByteArray): ByteArray = if (isOgg(audio)) audio else toOgg(audio)

    private fun isOgg(audio: ByteArray): Boolean =
        audio.size >= 27 && String(audio, 0, 4, Charsets.US_ASCII) == "OggS"

    fun toOgg(audio: ByteArray): ByteArray {
        require(audio.size in 9..400_000)
        if (audio.size >= 47 && audio.copyOfRange(0, 4).contentEquals("OggS".toByteArray()) &&
            audio.copyOfRange(28, 36).contentEquals("OpusHead".toByteArray())) return audio
        val source = ByteBuffer.wrap(audio)
        val output = ByteArrayOutputStream()
        var index = 0
        var samples = 0L
        fun page(packet: ByteArray, flags: Int) {
            val segments = packet.size / 255 + 1
            val page = ByteBuffer.allocate(27 + segments + packet.size).order(ByteOrder.LITTLE_ENDIAN)
            page.put("OggS".toByteArray()).put(0).put(flags.toByte()).putLong(samples)
                .putInt(1).putInt(index++).putInt(0).put(segments.toByte())
            repeat(segments - 1) { page.put(255.toByte()) }
            page.put((packet.size % 255).toByte()).put(packet)
            var crc = 0
            for (byte in page.array()) {
                crc = crc xor ((byte.toInt() and 255) shl 24)
                repeat(8) { crc = (crc shl 1) xor if (crc < 0) 0x04c11db7 else 0 }
            }
            page.putInt(22, crc)
            output.write(page.array())
        }
        val firstPacket = audio.getOrNull(8)?.toInt() ?: error("No Opus packet")
        val channels = if (firstPacket and 4 == 0) 1 else 2
        page(ByteBuffer.allocate(19).order(ByteOrder.LITTLE_ENDIAN).put("OpusHead".toByteArray())
            .put(1).put(channels.toByte()).putShort(0).putInt(48000).putShort(0).put(0).array(), 2)
        page(ByteBuffer.allocate(16).order(ByteOrder.LITTLE_ENDIAN).put("OpusTags".toByteArray())
            .putInt(0).putInt(0).array(), 0)
        while (source.hasRemaining()) {
            require(source.remaining() >= 9)
            val length = source.int
            source.int // opus_demo final range
            require(length in 1..1275 && length <= source.remaining())
            val packet = ByteArray(length)
            source.get(packet)
            val toc = packet[0].toInt() and 255
            val frameSize = when {
                toc and 128 != 0 -> 120 shl ((toc shr 3) and 3)
                toc and 96 == 96 -> if (toc and 8 != 0) 960 else 480
                ((toc shr 3) and 3) == 3 -> 2880
                else -> 480 shl ((toc shr 3) and 3)
            }
            val frames = when (toc and 3) {
                0 -> 1
                1, 2 -> 2
                else -> { require(length > 1); packet[1].toInt() and 63 }
            }
            require(frames * frameSize in 120..5760)
            samples += frames * frameSize
            require(samples <= 48000 * 20)
            page(packet, if (source.hasRemaining()) 0 else 4)
        }
        return output.toByteArray()
    }
}
