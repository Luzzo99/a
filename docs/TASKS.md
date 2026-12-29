# Stato delle funzioni

Aggiornato al 28 dicembre 2026. Il significato degli stati è nella [roadmap](ROADMAP.md), le prove che li
sostengono in [TESTING.md](TESTING.md).

## Da sbloccare

| Attività                                        | Stato    | Che cosa manca                                                                                                              |
| ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------- |
| Provare le risposte e la voce con OpenAI        | Bloccata | Una chiave OpenAI, inserita dal proprietario nel server                                                                     |
| Installare l'app su un iPhone vero              | Bloccata | Chi firmi il file, già pronto su GitHub: un Mac con Xcode, un account Apple Developer o un programma di terzi               |
| Provare tutta l'app su un iPhone simulato       | In corso | Si costruisce, si apre e trova il server. Le prove si fermano perché i Mac gratuiti di GitHub sono lenti, e a volte mancano |
| Provare la versione web nel Safari di un iPhone | In corso | L'accesso funziona con iOS 18 e iOS 26. Per il resto, come sopra                                                            |
| Collegare Google, notifiche push, email         | Bloccata | Account e chiavi del proprietario                                                                                           |
| Pubblicare sugli store                          | Bloccata | Account degli store, nome, documenti legali                                                                                 |

## Assistente

| Funzione                                              | Stato         | Note                                                                                     |
| ----------------------------------------------------- | ------------- | ---------------------------------------------------------------------------------------- |
| Chat con risposte che si scrivono mentre arrivano     | Completata    | Provata attraverso il server con il vero Claude; con OpenAI manca una chiave             |
| Cervello: il proprio piano Claude, al posto di OpenAI | Completata    | Provato con il vero Claude Code su Linux; su Windows l'installazione usa un Claude finto |
| Cronologia, titoli, ricerca nelle conversazioni       | Completata    |                                                                                          |
| Contesto e riassunto delle conversazioni lunghe       | Da verificare | La qualità del riassunto dipende dal modello                                             |
| Fermare, riprendere e ripetere una risposta           | Completata    |                                                                                          |
| Foto e file in un messaggio, con foto a tutto schermo | Da verificare | Provati nel browser; fotocamera e galleria mancano di una prova su un telefono vero      |
| Conversazione vocale in tempo reale, con interruzione | Da verificare | Provata con WebRTC vero e un fornitore simulato, nel browser e su Android                |
| Conversazione a mani libere senza OpenAI              | Da verificare | Nel browser; il riconoscimento vocale vero di un iPhone non è ancora stato provato       |
| Ascolto privato: la voce capita dal proprio PC        | Da verificare | Provato in Chrome con il modello e voci vere; manca il microfono di un iPhone            |
| «Ehi Siri, parla con JARVIS», tasto Azione            | Da verificare | Provato ciò che il comando apre; prepararlo su un iPhone vero no                         |
| «Ehi Siri, chiedi a JARVIS», senza aprirlo            | Da verificare | Provati il server e la pagina con i passi; prepararlo e usarlo su un iPhone vero no      |
| Dettatura                                             | Da verificare | Con OpenAI, con il browser o con l'ascolto privato, come sopra                           |
| Risposte a voce da sole, mentre si scrivono           | Da verificare | Manca un iPhone vero                                                                     |
| Voce di JARVIS e altre dieci, senza servizi esterni   | Da verificare | Provate dal vero su Linux; quanto siano veloci su un iPhone è da misurare                |
| Carattere, tu o Lei, «signore» o un altro nome        | Completata    | Quanto si senta dipende dal modello                                                      |
| Consenso, avvisi e segnalazione delle risposte        | Completata    |                                                                                          |

## Interfaccia

| Funzione                                                 | Stato         | Note                                                                |
| -------------------------------------------------------- | ------------- | ------------------------------------------------------------------- |
| Home con il nucleo, il suo stato e gli strumenti intorno | Completata    |                                                                     |
| Attività in corso, fermata di una o di tutte, cronologia | Completata    |                                                                     |
| Avanzamento dei progetti                                 | Completata    |                                                                     |
| Voce a tutto schermo                                     | Da verificare | Sul disegno di iPhone e Android manca una prova su un telefono vero |

## Memoria

| Funzione                                                    | Stato      | Note                                                                 |
| ----------------------------------------------------------- | ---------- | -------------------------------------------------------------------- |
| Memoria a breve e a lungo termine, preferenze, progetti     | Completata | Che cosa vale la pena ricordare lo decide il modello                 |
| Ricerca per significato e per parole                        | Completata | Soglie da ritoccare con gli embedding veri                           |
| Leggere, scrivere, correggere, fissare, eliminare i ricordi | Completata |                                                                      |
| Documenti: caricare, leggere, cercare, riassumere           | Completata | PDF, Word, Excel, HTML, testo, Markdown, CSV, JSON. Non le scansioni |

## Miglioramento

| Funzione                                              | Stato         | Note                                   |
| ----------------------------------------------------- | ------------- | -------------------------------------- |
| Correggere una risposta con un motivo                 | Completata    |                                        |
| Lezioni che valgono in ogni conversazione             | Da verificare | Che cosa imparare lo decide il modello |
| Suggerimenti: problemi, lavori a metà, abitudini      | Completata    | Scritti dal server, senza modello      |
| Riprendere un obiettivo dal punto in cui si è fermato | Completata    |                                        |
| Riprendere un progetto con ciò che c'è scritto dentro | Da verificare | Manca una prova con un modello vero    |
| Regole proposte da JARVIS, scritte solo dopo un sì    | Completata    | Mai per le azioni sensibili            |

## La giornata

| Funzione                                                  | Stato         | Note                                                                 |
| --------------------------------------------------------- | ------------- | -------------------------------------------------------------------- |
| Agenda del giorno e della settimana, nella Home e a parte | Completata    |                                                                      |
| Impegni, anche ripetuti, con avviso e sovrapposizioni     | Completata    |                                                                      |
| Riepilogo della giornata, a voce o ogni mattina           | Completata    | Scritto senza modello                                                |
| Promemoria e avvisi detti a voce, con l'app aperta        | Da verificare | Provati nel browser; manca un iPhone vero                            |
| Note scritte, con ricerca                                 | Completata    |                                                                      |
| Note dettate                                              | Da verificare | Come la dettatura in chat                                            |
| «Organizzami la giornata», «quali impegni ho?»            | Da verificare | Strumenti e regole sono provati; manca una prova con un modello vero |
| Google Calendar e calendario del telefono dentro l'agenda | Da verificare | Provati con copie delle risposte                                     |
| Sveglie                                                   | In corso      | Su iPhone solo con iOS 26 e nell'app installata                      |

## Agenti e obiettivi

| Funzione                                          | Stato         | Note                                     |
| ------------------------------------------------- | ------------- | ---------------------------------------- |
| Undici agenti e agenti creati dall'utente         | Completata    |                                          |
| Agenti che si consultano durante una risposta     | Da verificare | Quando farlo lo decide il modello        |
| Domanda, ricerca, comando, lavoro in più passaggi | Da verificare | Come sopra                               |
| Conti su tabelle ed Excel, grafici nelle risposte | Da verificare | Come sopra; disegno e conti sono provati |
| Piano, scelta degli agenti, passi in parallelo    | Da verificare | La qualità del piano dipende dal modello |
| Controllo dei risultati, nuovo tentativo, sintesi | Da verificare | Come sopra                               |
| Ripresa dopo un arresto senza ripetere le azioni  | Completata    |                                          |
| Modalità manuale, assistita, autonoma controllata | Completata    |                                          |
| Conferme, regole per ogni strumento, permessi     | Completata    |                                          |

## Automazioni

| Funzione                                               | Stato         | Note                                                  |
| ------------------------------------------------------ | ------------- | ----------------------------------------------------- |
| Promemoria a un'ora o ripetuti                         | Completata    |                                                       |
| Promemoria che suonano sul telefono anche senza server | Da verificare | Suonano su un Android emulato; manca un telefono vero |
| Obiettivi programmati                                  | Completata    |                                                       |
| Avvio da un altro servizio (webhook)                   | Completata    |                                                       |
| Notifiche nella versione web, a pagina chiusa          | Da verificare | Provate con Chrome, non su un iPhone vero             |
| Notifiche push APNs e FCM                              | Da verificare | Servono le chiavi di Apple e Firebase                 |
| Aggiornamento periodico in sottofondo                  | Da verificare | Decide il sistema quando eseguirlo                    |

## Strumenti e servizi

| Funzione                                | Stato         | Note                                                                                             |
| --------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------ |
| Attività, progetti, finanze             | Completata    |                                                                                                  |
| Lettura di pagine web                   | Completata    |                                                                                                  |
| Ricerca sul web                         | Completata    | Provata con il vero Claude; con OpenAI manca una chiave                                          |
| Fonti, indirizzi e prezzi inventati     | Completata    | Il controllo non dipende dal modello                                                             |
| Prezzi a confronto                      | Da verificare | Manca una prova con un modello vero                                                              |
| Archivio delle ricerche                 | Completata    |                                                                                                  |
| JavaScript in un ambiente isolato       | Completata    |                                                                                                  |
| Google Calendar, Gmail, Contatti, Drive | Da verificare | Serve un progetto Google Cloud                                                                   |
| Calendario e contatti del telefono      | Da verificare | Su telefoni veri                                                                                 |
| Home Assistant                          | Da verificare | Su un impianto vero                                                                              |
| API personalizzate                      | Completata    |                                                                                                  |
| Computer collegato, e la sua pagina     | Da verificare | Provato su Windows di GitHub con un Claude finto e su Linux con quello vero; manca un PC di casa |
| Cambio valuta (Banca centrale europea)  | Da verificare | Provato con una copia della risposta                                                             |

## Sicurezza e dati

| Funzione                                            | Stato         | Note                                            |
| --------------------------------------------------- | ------------- | ----------------------------------------------- |
| Accessi, sessioni, dispositivi, recupero password   | Completata    | L'invio delle email richiede un server SMTP     |
| Secondo fattore, con codici di recupero             | Da verificare | Manca una prova con l'app Password di un iPhone |
| Bloccare JARVIS con un tocco o a voce               | Completata    | Quando farlo da una frase lo decide il modello  |
| Una pagina sola per la sicurezza                    | Completata    |                                                 |
| Cifratura delle credenziali, chiavi solo sul server | Completata    |                                                 |
| Difese contro prompt injection e client ostili      | Completata    |                                                 |
| Limiti di uso, registro delle operazioni            | Completata    |                                                 |
| Esportazione ed eliminazione dei dati               | Completata    |                                                 |
| Copie dei dati ogni giorno, e ripristino            | Completata    | Con Docker e sul computer di una persona sola   |
| Verifica di sicurezza indipendente                  | Da verificare | Da affidare a terzi prima dell'uso commerciale  |

## Piattaforme

| Dove                        | Stato         | Note                                                                                                     |
| --------------------------- | ------------- | -------------------------------------------------------------------------------------------------------- |
| Browser con motore Chrome   | Completata    | 145 prove su 145                                                                                         |
| Browser con motore Safari   | Completata    | 133 prove; 12 chiedono cose che quella versione non ha, come microfono vero e notifiche                  |
| Android                     | Da verificare | 8 prove su 8 con Android 14 emulato; manca un telefono vero                                              |
| iPhone                      | In corso      | Si costruisce e si apre su un iPhone simulato; il file per un iPhone vero è pronto, da firmare           |
| Server con dominio (Docker) | Completata    | Da verificare il certificato pubblico su un dominio vero                                                 |
| GitHub Codespaces           | Da verificare | Stessa immagine e stesso comando provati a ogni invio                                                    |
| Render                      | Da verificare | Mai provato sul servizio                                                                                 |
| Avvio con `npm start`       | Completata    | Linux, Windows e Mac                                                                                     |
| Computer di chi lo usa      | Da verificare | L'installazione guidata supera le 21 prove su Windows Server e Windows 11 di GitHub; manca un PC di casa |
