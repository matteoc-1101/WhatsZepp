# WhatsZepp 0.9 Beta

**WhatsApp on the Amazfit Bip 6 through a local Android companion.** Read and reply to chats, send and play voice messages, browse recent phone photos, and react from your wrist.

![WhatsZepp icon](zepp-app/assets/bip6/icon.png)

If you liked the project, please consider giving it a star ⭐, or—if you’d like—buying me a coffee at this link: https://buymeacoffee.com/matte_1101. Thanks!

WhatsZepp is an independent, unofficial project. It uses WhatsApp’s linked-device protocol and is unaffiliated with WhatsApp, Meta, Amazfit, or Zepp Health. The project is distributed under the [MIT license](LICENSE).

## What’s in the beta

| Feature | What you can do |
| --- | --- |
| Chats and groups | Browse recent conversations in chronological order, search the loaded chats, and see sender names in groups and unread counts when available. |
| Text and quick replies | Compose with the watch keyboard or customize three quick replies in the Zepp phone app. |
| Reactions and receipts | Send 👍 ❤️ 😂 😮 😢 🙏 and see delivery and read receipts when WhatsApp provides them. Opening a conversation can mark the visible messages as read. |
| Voice messages | Record up to 15 seconds from the Bip 6 microphone. Tap the play icon on a sent or received voice message to listen when the audio is available. |
| Photos and stickers | Browse recent photos permitted by Android, preview and send a photo, make a sticker from a photo, and open available photos in a conversation. |
| Location | Share a point from the watch’s current GPS location. |
| Names and avatars | Use names and profile photos available through WhatsApp. If a chat has only a number as its name, the companion can look it up in Android Contacts with permission. |

Calling, Status, Channels, native WhatsApp sticker packs, and live location are outside the live beta feature set. Some of these screens can be explored in demo mode. The beta focuses on the Bip 6 with Android. Other watches and iOS are outside the tested setup.

## Requirements

- Amazfit Bip 6 paired with the Android Zepp app, with Bluetooth enabled.
- Android 8.0 or later (API 26+), an updated Android System WebView, and WhatsApp on the phone.
- Internet access for the WhatsApp connection. WhatsZepp runs its own bridge on your phone.
- Matching **0.9 Beta** builds for Android and Zepp. Install through Zepp’s developer preview during testing.

The watch and Android companion follow their system language in Italian, English, Spanish, or French. The WhatsZepp settings page inside the Zepp phone app is in English. Some demo and diagnostic labels remain in Italian.

## Set up the Android companion

1. Install the companion APK from the project’s release source or build it below. The local build produces a debug-signed APK for testing.
2. Open **WhatsZepp Companion**, enter your phone number with country code, and tap **Connect**.
3. In WhatsApp, go to **Linked devices → Link a device → Link with phone number instead**. Enter the pairing code displayed by the companion. WhatsApp menu labels can vary by language and version.
4. Once the companion shows **Connected**, tap **Copy local API token**. This token authorizes Zepp to use the bridge on your phone. Keep it private.
5. On later launches, use **Resume session** to bring back the saved session. You can revoke the linked device in WhatsApp under **Linked devices**.

## Install and configure the watch app

1. Enable developer mode in Zepp on the phone. Go to **Profile → Settings → About** and tap the Zepp logo seven times.
2. Generate a preview QR with `npm run preview` from `zepp-app`, or use a preview QR supplied by the project maintainer. Scan it using **Scan** in Zepp Developer Mode. This QR installs the watch preview. [Zepp developer mode guide](https://docs.zepp.com/docs/guides/tools/zepp-app/)
3. In the Zepp phone app, open the settings for the WhatsZepp mini app. In **Connection**, tap **Enter API token** and paste the token from the companion. **Token saved** confirms it was stored.
4. Open WhatsZepp on the Bip 6. Chats load automatically. Use **Refresh** to retry and the arrows to move between pages.
5. Optionally edit **Quick replies** in the Zepp settings. Blank fields use the default reply in the watch language.

### Optional permissions

| Where | Permission | Used for |
| --- | --- | --- |
| Android companion | Gallery access | Listing and sending photos allowed by Android |
| Android companion | Contacts access | Looking up a saved name when the chat title is only a phone number |
| Bip 6 | Microphone | Recording a voice message |
| Bip 6 | Location | Sending the current GPS point |

## Data flow and privacy

```text
WhatsZepp on Bip 6
  ↕ Bluetooth
Zepp Side Service on Android
  ↕ authenticated HTTP on 127.0.0.1:8080
WhatsZepp Companion
  ↕ linked-device connection
WhatsApp
```

The companion runs baileyrs/WASM in a local Android WebView and keeps the connection open with a foreground service. The bridge binds to loopback and checks a per-install bearer token. It uses neither a separate WhatsZepp server nor Android notification access. WhatsApp still handles message delivery and linked-device synchronization. The companion protects the saved session and message cache with Android Keystore and separate AES-GCM archives.

The cache keeps up to **50 conversations and 50 message records per conversation**. The watch loads a smaller recent window of messages. Available chats, names, photos, and historical media depend on what the linked session receives and can still retrieve. The optional WebSocket diagnostics contact public echo services using fixed test data.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Companion says disconnected | Open the Android companion and tap **Resume session**. |
| Token prompt or authentication error | Copy the token again and use **Change API token** in Zepp. The WhatsApp pairing code and API token serve different purposes. |
| Watch cannot load chats | Check Bluetooth and confirm the companion says **Connected**. On the watch, open **Settings → Diagnostics → Test companion** and note the Z-code. |
| Photos missing | Check **Gallery access** for phone photos. Try a newly received image if older WhatsApp media is unavailable. |
| Voice recording or playback fails | Note the V-code for recording or the A-code for playback. Include the watch firmware and whether the voice message was newly received or sent. |
| Send unconfirmed | Check the conversation in WhatsApp before retrying to avoid duplicate messages. |

When reporting an issue, include the watch model, firmware, Android version, both app versions, the action you tried, and the error code. Keep tokens, pairing codes, and private messages out of reports.

## Build from source

### Zepp mini app

Use Node.js 22 and npm. From the repository root:

```sh
cd zepp-app
npm ci
npm test
npm run build
npm run preview
```

The build produces a `.zab` under `zepp-app/dist`. The current app ID is used for preview testing. Store distribution goes through Zepp’s submission and review process. [Zepp developer documentation](https://docs.zepp.com/)

### Android companion

Use JDK 17 or 21, Android SDK 34 and Build Tools 34.0.0, Node.js 22, and the included Gradle wrapper. Set `ANDROID_HOME` to your SDK installation. From PowerShell:

```powershell
cd android-companion
.\prepare-engine.ps1
node --test engine/engine.test.mjs
.\gradlew.bat :app:assembleDebug
```

The APK is at `android-companion/app/build/outputs/apk/debug/app-debug.apk`. The engine build fetches the current public WhatsApp Web revision and bundles the pinned engine dependencies. See the [companion README](android-companion/README.md) for API details.

---

## In breve

WhatsZepp porta chat, vocali, foto e reazioni di WhatsApp sul Bip 6 tramite un companion Android locale. Installa i due componenti **0.9 Beta**, collega WhatsApp dal companion, poi copia il token e incollalo in **Zepp → WhatsZepp → Connection → Enter API token**. Per segnalare un problema bastano versione firmware, versione Android e codice d’errore.
