package org.whatszepp.companion

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.ContactsContract.PhoneLookup

internal class ContactNames(private val context: Context) {
    fun displayName(chat: WhatsAppDirectClient.Chat): String {
        if (!numeric.matches(chat.name) ||
            context.checkSelfPermission(Manifest.permission.READ_CONTACTS) != PackageManager.PERMISSION_GRANTED) return chat.name
        val jid = chat.phoneJid ?: chat.id
        if (!phone.matches(jid)) return chat.name
        val uri = Uri.withAppendedPath(PhoneLookup.CONTENT_FILTER_URI, Uri.encode("+" + jid.substringBefore('@')))
        return runCatching {
            context.contentResolver.query(uri, arrayOf(PhoneLookup.DISPLAY_NAME), null, null, null)?.use {
                if (it.moveToFirst()) it.getString(0)?.trim()?.takeIf(String::isNotEmpty) else null
            }
        }.getOrNull() ?: chat.name
    }

    private companion object {
        val numeric = Regex("[+() 0-9.\\-]*[0-9][+() 0-9.\\-]*")
        val phone = Regex("[1-9][0-9]{6,14}@s\\.whatsapp\\.net")
    }
}
