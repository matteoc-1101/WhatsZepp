# WhatsZepp Companion

Applicazione Android locale per API 26 e successive, con Target SDK 34. Il servizio in primo piano mantiene una WebView senza interfaccia visibile che esegue baileyrs/WASM. La WebView carica HTML e JavaScript dagli asset dell’APK e si connette a WhatsApp. Il server REST NanoHTTPD ascolta su 127.0.0.1:8080. Il progetto non richiede un servizio cloud del progetto o un NotificationListener.

## Compilazione

Servono JDK 17 o 21, Android SDK 34, Build Tools 34.0.0, Node.js 22 e Gradle 8.7. Da PowerShell nella cartella android-companion:

```powershell
.\prepare-engine.ps1
.\gradlew.bat :app:assembleDebug
```

L’asset del motore è generato nella cartella build. Lo script usa la revisione pubblica di WhatsApp Web al momento della compilazione. Si interrompe se non riesce a leggerla, perché una revisione scaduta può essere rifiutata. Il motore è fissato dal lockfile npm. Sul telefono serve un Android System WebView aggiornato.

## Avvio

1. Apri **WhatsZepp Companion**, inserisci il tuo numero con prefisso internazionale e premi **Connetti**.
2. Quando compare il codice di otto caratteri, apri WhatsApp e vai in **Dispositivi collegati → Collega un dispositivo → Collega con il numero di telefono**. Inserisci il codice lì. Tieni il codice e il token locale per te.
3. Per riaprire una sessione salvata, usa **Riprendi sessione**. **Ferma servizio** chiude il processo di collegamento. Per revocare il dispositivo, usa **Dispositivi collegati** in WhatsApp.

Le credenziali del motore e la cache dei messaggi usano due archivi AES-GCM separati protetti da chiavi Android Keystore. La cache conserva fino a 50 conversazioni sincronizzate e 50 messaggi ciascuna, inclusi testo, didascalie ed etichette dei tipi di allegato. La disponibilità dello storico dipende da WhatsApp e dal motore. Dopo un'interruzione temporanea di una sessione associata, il servizio tenta il ripristino fino a cinque volte, con attese crescenti.

## API locale

Usa `Authorization: Bearer <token>` in ogni richiesta. Ottieni il token con **Copia token API locale** nell’app. Le risposte usano JSON e `Cache-Control: no-store`.

| Metodo | Percorso | Esito |
|---|---|---|
| GET | /status | `connected` e `pairingCode`, anche a servizio scollegato |
| GET | /chats?limit=20 | Chat ordinate dalla più recente |
| GET | /messages?chatId=…&limit=20 | Testi, orari Unix in secondi, mittente, `fromMe` |
| POST | /send | Body JSON con `chatId` e `text` oppure `chatId`, `latitude` e `longitude` per una posizione statica. Risposta con `success` |
| GET | /gallery?offset=0 | Fino a quattro ID delle foto Android, dalle più recenti |
| GET | /gallery-preview?id=… | Una miniatura PNG, per limitare la dimensione della risposta Bluetooth |
| GET | /avatar?chatId=… | Nome disponibile e miniatura del profilo fornita da WhatsApp |
| POST | /media | Accoda una foto, uno sticker da foto o un vocale Ogg Opus e restituisce un ID |
| GET | /media-result?id=… | Stato o risultato dell’invio |

Per abilitare la galleria, tocca **Accesso galleria** nel companion e scegli da Android quali foto consentire. Per mostrare tutte le foto sul Bip 6, scegli **Consenti tutte le foto** quando disponibile.

`/send` accetta JID individuali o di gruppo e numeri internazionali. Un esito negativo durante un’interruzione può indicare che l’app non ha ricevuto conferma. Prima di ritentare, controlla il destinatario in WhatsApp.

## Stato della verifica

`assembleDebug` e `lintDebug` compilano e controllano l'APK. I test Node eseguono il bundle WASM senza account e simulano il flusso di associazione, chat e invio. Una prova HTTP JVM usa NanoHTTPD sul loopback con il thread Android simulato e verifica autenticazione, rifiuto delle richieste con origine web, stato, parametri mancanti e risposte a motore scollegato. L’associazione reale nel WebView Android e l’accesso da Zepp al loopback richiedono prove sul telefono. La Task 2 è separata.
