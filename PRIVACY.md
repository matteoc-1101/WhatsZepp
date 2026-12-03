# Privacy

La demo usa nomi e conversazioni inventati, non ha telemetria e conserva i messaggi digitati soltanto in memoria per la durata dell’app. La diagnostica opzionale trasmette all’interno di Zepp soltanto l’identificatore dell’operazione e cinque flag sulle API disponibili. Durante i test usa testo inventato. Chiudere l’app elimina i messaggi della demo.

Il test WebSocket facoltativo contatta Postman Echo quando selezioni Avvia test. Invia una frase fissa e riceve l’eco. Il servizio riceve i normali metadati di rete, come l’indirizzo IP della connessione. Il test non accede a chat, contatti o credenziali.
Il test avanzato contatta echo.websocket.org e invia due sequenze fisse di byte. Come Postman Echo, il servizio riceve i normali metadati di rete. Le verifiche crittografiche restano locali sul telefono.
