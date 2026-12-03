package org.whatszepp.companion

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.AtomicFile
import java.io.File
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SessionStorage(context: Context, private val namespace: String = "wa-session-v1") {
    private val file = AtomicFile(File(context.noBackupFilesDir, namespace))
    private val alias = "whatszepp." + namespace
    private val keyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    fun read(): String = synchronized(storageLock) {
        if (!file.baseFile.exists() && !File(file.baseFile.path + ".bak").exists()) return@synchronized "[]"
        val bytes = file.readFully()
        require(bytes.size in 29..(LIMIT + 28))
        val key = keyStore.getKey(alias, null) as? SecretKey ?: error("Session key unavailable")
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, bytes.copyOfRange(0, 12)))
        cipher.updateAAD(alias.toByteArray())
        val plain = cipher.doFinal(bytes, 12, bytes.size - 12)
        try { plain.toString(Charsets.UTF_8) } finally { plain.fill(0) }
    }

    fun write(snapshot: String) = synchronized(storageLock) {
        val plain = snapshot.toByteArray(Charsets.UTF_8)
        try {
            require(plain.size <= LIMIT)
            val key = keyStore.getKey(alias, null) as? SecretKey
                ?: KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                    init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256).build())
                    generateKey()
                }
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, key)
            cipher.updateAAD(alias.toByteArray())
            check(cipher.iv.size == 12)
            val encrypted = cipher.iv + cipher.doFinal(plain)
            val stream = file.startWrite()
            try {
                stream.write(encrypted)
                file.finishWrite(stream)
            } catch (error: Exception) {
                file.failWrite(stream)
                throw error
            }
        } finally {
            plain.fill(0)
        }
    }
    companion object {
        private const val LIMIT = 8 * 1024 * 1024
        private val storageLock = Any()
    }
}
