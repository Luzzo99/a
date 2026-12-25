# Stato delle funzioni

Aggiornato al 25 dicembre 2026. Il significato degli stati è nella [roadmap](ROADMAP.md), le prove che li
sostengono in [TESTING.md](TESTING.md).

## Da sbloccare

| Attività                                        | Stato    | Che cosa manca                                                                                                                     |
| ----------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Provare le risposte e la voce con OpenAI        | Bloccata | Una chiave OpenAI, inserita dal proprietario nel server                                                                            |
| Installare l'app su un iPhone vero              | Bloccata | Un Mac con Xcode oppure un account Apple Developer                                                                                 |
| Costruire e provare l'app su un iPhone simulato | Bloccata | Un Mac libero su GitHub: il 24 dicembre ha annullato ogni lavoro per mancanza di macchine. I lavori sono pronti, basta rilanciarli |
| Provare la versione web nel Safari di un iPhone | Bloccata | Come sopra. Il motore di Safari è già provato su Linux                                                                             |
| Provare l'app su un Android emulato             | In corso | Accesso e server provati; chat, chiamata e promemoria in corso su GitHub                                                           |
| Collegare Google, notifiche push, email         | Bloccata | Account e chiavi del proprietario                                                                                                  |
| Pubblicare sugli store                          | Bloccata | Account degli store, nome, documenti legali                                                                                        |

## Assistente

| Funzione                                              | Stato         | Note                                                    |
| ----------------------------------------------------- | ------------- | ------------------------------------------------------- |
| Chat con risposte che si scrivono mentre arrivano     | Da verificare | Manca una prova con il modello vero                     |
| Cronologia, titoli, ricerca nelle conversazioni       | Completata    |                                                         |
| Contesto e riassunto delle conversazioni lunghe       | Da verificare | La qualità del riassunto dipende dal modello            |
| Fermare, riprendere e ripetere una risposta           | Completata    |                                                         |
| Conversazione vocale in tempo reale, con interruzione | Da verificare | Provata con WebRTC vero e un fornitore simulato         |
| Dettatura                                             | Da verificare | Come sopra                                              |
| Lettura ad alta voce                                  | Da verificare | Con la voce del telefono quando il server non ne ha una |
| Consenso, avvisi e segnalazione delle risposte        | Completata    |                                                         |

## Memoria

| Funzione                                                    | Stato      | Note                                                          |
| ----------------------------------------------------------- | ---------- | ------------------------------------------------------------- |
| Memoria a breve e a lungo termine, preferenze, progetti     | Completata | Che cosa vale la pena ricordare lo decide il modello          |
| Ricerca per significato e per parole                        | Completata | Soglie da ritoccare con gli embedding veri                    |
| Leggere, scrivere, correggere, fissare, eliminare i ricordi | Completata |                                                               |
| Documenti: caricare, leggere, cercare, riassumere           | Completata | PDF, Word, HTML, testo, Markdown, CSV, JSON. Non le scansioni |

## Agenti e obiettivi

| Funzione                                          | Stato         | Note                                     |
| ------------------------------------------------- | ------------- | ---------------------------------------- |
| Otto agenti e agenti creati dall'utente           | Completata    |                                          |
| Piano, scelta degli agenti, passi in parallelo    | Da verificare | La qualità del piano dipende dal modello |
| Controllo dei risultati, nuovo tentativo, sintesi | Da verificare | Come sopra                               |
| Ripresa dopo un arresto senza ripetere le azioni  | Completata    |                                          |
| Modalità manuale, assistita, autonoma controllata | Completata    |                                          |
| Conferme, regole per ogni strumento, permessi     | Completata    |                                          |

## Automazioni

| Funzione                                               | Stato         | Note                                      |
| ------------------------------------------------------ | ------------- | ----------------------------------------- |
| Promemoria a un'ora o ripetuti                         | Completata    |                                           |
| Promemoria che suonano sul telefono anche senza server | Da verificare | Su telefoni veri                          |
| Obiettivi programmati                                  | Completata    |                                           |
| Avvio da un altro servizio (webhook)                   | Completata    |                                           |
| Notifiche nella versione web, a pagina chiusa          | Da verificare | Provate con Chrome, non su un iPhone vero |
| Notifiche push APNs e FCM                              | Da verificare | Servono le chiavi di Apple e Firebase     |
| Aggiornamento periodico in sottofondo                  | Da verificare | Decide il sistema quando eseguirlo        |

## Strumenti e servizi

| Funzione                                | Stato         | Note                                 |
| --------------------------------------- | ------------- | ------------------------------------ |
| Attività, progetti, finanze             | Completata    |                                      |
| Lettura di pagine web                   | Completata    |                                      |
| Ricerca sul web                         | Da verificare | Usa OpenAI                           |
| JavaScript in un ambiente isolato       | Completata    |                                      |
| Google Calendar, Gmail, Contatti, Drive | Da verificare | Serve un progetto Google Cloud       |
| Calendario e contatti del telefono      | Da verificare | Su telefoni veri                     |
| Home Assistant                          | Da verificare | Su un impianto vero                  |
| API personalizzate                      | Completata    |                                      |
| Cambio valuta (Banca centrale europea)  | Da verificare | Provato con una copia della risposta |

## Sicurezza e dati

| Funzione                                            | Stato         | Note                                           |
| --------------------------------------------------- | ------------- | ---------------------------------------------- |
| Accessi, sessioni, dispositivi, recupero password   | Completata    | L'invio delle email richiede un server SMTP    |
| Cifratura delle credenziali, chiavi solo sul server | Completata    |                                                |
| Difese contro prompt injection e client ostili      | Completata    |                                                |
| Limiti di uso, registro delle operazioni            | Completata    |                                                |
| Esportazione ed eliminazione dei dati               | Completata    |                                                |
| Verifica di sicurezza indipendente                  | Da verificare | Da affidare a terzi prima dell'uso commerciale |

## Piattaforme

| Dove                        | Stato         | Note                                                                   |
| --------------------------- | ------------- | ---------------------------------------------------------------------- |
| Browser con motore Chrome   | Completata    | 57 prove su 57                                                         |
| Browser con motore Safari   | Completata    | 49 prove; 8 chiedono microfono o notifiche, che quella versione non ha |
| Android                     | In corso      | L'app si costruisce, si installa e si apre                             |
| iPhone                      | Bloccata      | Il codice compila per iOS; manca un Mac per costruire l'app            |
| Server con dominio (Docker) | Completata    | Da verificare il certificato pubblico su un dominio vero               |
| GitHub Codespaces           | Da verificare | Stessa immagine e stesso comando provati a ogni invio                  |
| Render                      | Da verificare | Mai provato sul servizio                                               |
| Avvio con `npm start`       | Completata    | Linux e Windows. Il Mac è in coda su GitHub                            |
