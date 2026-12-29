# Prove

Le prove usano il codice vero fino in fondo: database, coda dei lavori, streaming, crittografia, schermo.
Sono sostituiti solo i servizi esterni, con server locali che rispondono come loro. Nessuna prova chiama
OpenAI o Google.

## Comandi

| Comando                                       | Che cosa prova                                       | Prove |
| --------------------------------------------- | ---------------------------------------------------- | ----: |
| `pnpm check`                                  | Formato, lint, tipi, pacchetti, server, app, segreti |       |
| `pnpm test:unit`                              | I pacchetti: permessi, agenti, piani, memoria, voce  |   587 |
| `pnpm test:backend`                           | Il server attraverso la sua API, con database vero   | 1.486 |
| `pnpm test:mobile`                            | L'app, come iPhone e come Android                    | 1.255 |
| `pnpm test:page`                              | Il server dentro una pagina, con un Claude simulato  |    73 |
| `pnpm test:computer`                          | Il programma per il PC, con PowerShell e Git veri    |   153 |
| `pnpm test:e2e`                               | L'app nel browser: contro il server e in una pagina  |   145 |
| `pnpm test:security`                          | Il server compilato, usato da chi vuole fare danni   |    25 |
| `pnpm test:perf`                              | Il server compilato, con molte persone e molti dati  |     3 |
| `pnpm test:personal`                          | Il server compilato sul computer di una persona sola |    19 |
| `pnpm test:windows`                           | L'installazione guidata, su un Windows vero          |    21 |
| `pnpm --filter @jarvis/tests test:deployment` | L'installazione di produzione vera, con Docker       |    10 |
| `pnpm --filter @jarvis/tests test:native`     | L'app installata su un telefono Android o iPhone     |     8 |
| `pnpm --filter @jarvis/tests test:safari`     | La versione web nel Safari di un iPhone              |     5 |
| `pnpm security:deps`                          | Difetti noti delle librerie                          |       |
| `pnpm security:secrets`                       | Chiavi e password finite per errore nei file         |       |

Una sola prova: `pnpm test:backend tests/api/chat.test.ts -t "parte del nome"`.

`security:deps` si ferma per i difetti gravi. Il 24 dicembre 2026 ne restavano sei di gravità media, tutti in
strumenti usati per costruire e provare l'app (`jest`, `@expo/fingerprint`): non arrivano né nel server né
nell'app installata.

### Che cosa serve prima

- **`test:backend`** non ha bisogno di nulla: usa un database incorporato. Con `TEST_DATABASE_URL` e
  `TEST_REDIS_URL` usa PostgreSQL e Redis veri, e aggiunge le prove tra più processi (1.493 in tutto).
- **`test:e2e`** usa la versione web dell'app e quella in una pagina: `pnpm build:page` le costruisce tutt'e due, e
  va ripetuto dopo ogni modifica. `BROWSER=webkit` sceglie il motore di Safari invece di quello di Chrome: salta 12
  prove, quasi tutte perché quella versione non ha né microfono né notifiche. Le schermate delle prove non
  riuscite finiscono in `tests/failures`.
- **`test:security` e `test:perf`** usano il server compilato (`pnpm --filter @jarvis/backend build`) e
  chiedono `TEST_DATABASE_URL` e `TEST_REDIS_URL`.
- **`test:personal`** usa il server compilato, senza altri programmi.
- **`test:windows`** crea un account e cambia i permessi dei dischi: l'installazione parte solo con
  `JARVIS_TEST_COMPUTER=disposable`, su un Windows da buttare. Altrove prova soltanto le sue funzioni, dove c'è
  PowerShell.
- **`test:deployment`** chiede Docker e l'immagine:
  `docker build -f infrastructure/docker/Dockerfile -t jarvis:latest .`
- **`test:native` e `test:safari`** chiedono un telefono emulato già acceso con l'app installata e
  [Maestro](https://docs.maestro.dev). Il modo più semplice è lasciarle a GitHub.

PostgreSQL e Redis per le prove:

```bash
docker run -d --name jarvis-test-pg -e POSTGRES_PASSWORD=test -p 5432:5432 pgvector/pgvector:1.0.0-pg18
docker run -d --name jarvis-test-redis -p 6379:6379 redis:8.12.2-alpine
export TEST_DATABASE_URL=postgres://postgres:test@127.0.0.1:5432/postgres
export TEST_REDIS_URL=redis://127.0.0.1:6379
```

## Controlli automatici su GitHub

- **Controlli** (`ci.yml`), a ogni invio, in circa 5 minuti: tutte le suite della tabella tranne i telefoni;
  il server anche con PostgreSQL e Redis; il browser anche con il motore di Safari; l'avvio con un solo
  comando su Codespaces, Windows e Mac.
- **PC con Windows** (`windows.yml`), a ogni invio: il programma per il PC e il server di una persona, su un Windows
  vero; e in circa mezz'ora l'installazione guidata, su Windows Server e su Windows 11.
- **App per Android e iPhone** (`native.yml`), quando cambia la parte nativa: costruisce le app vere, le
  installa su un Android emulato e su un iPhone simulato e le usa. L'app Android resta scaricabile per 90
  giorni.
- **File dell'app per iPhone** (`iphone-app.yml`), negli stessi casi: costruisce per un iPhone vero il file da
  installare senza Mac, che resta scaricabile per 90 giorni. Su un Mac di GitHub la prima costruzione dura
  un'ora; poi si sostituisce solo il codice JavaScript.
- **Safari su iPhone** (`safari.yml`), quando cambia ciò che riguarda il browser: la versione web nel Safari
  di iOS 18 e di iOS 26.

Le schermate dei telefoni si trovano tra gli «Artifacts» dell'esecuzione e nel suo log.

## Che cosa coprono

**Server** (`apps/backend/tests/api`). Ogni file parla con il server come farebbe l'app. Coprono accessi,
chat e streaming, ripresa dopo un arresto, conferme, obiettivi, automazioni e webhook, memoria, documenti,
strumenti, Google e Home Assistant simulati, voce, notifiche, consenso, segnalazioni, esportazione e
cancellazione. `access.test.ts` prova ogni richiesta dell'API con i dati di un'altra persona.
`openai.test.ts` controlla ciò che viene spedito a OpenAI contro un server che ne imita il formato. `siri.test.ts` fa
ciò che fa il comando di un iPhone: parole mandate in ogni forma, comandi fatti male, risposte lente, domande ripetute,
chiavi vecchie. Fa anche ciò che proverebbe chi trova il telefono bloccato: farsi dire altro, cancellare qualcosa
riscrivendolo, lasciare nell'app un ordine nascosto in un promemoria.

**Client ostili.** `hostile-requests.test.ts` manda a ogni richiesta dell'API valori assurdi (testi enormi,
caratteri zero, numeri fuori scala, tipi sbagliati, date impossibili) e `hostile-tools.test.ts` fa lo stesso
con ogni strumento: nessuna risposta può essere un errore 500 né arrivare tardi. Richieste e strumenti nuovi
entrano da soli.

**Sicurezza** (`tests/security`). Sul server compilato: gettoni falsificati, file fuori dalla cartella
dell'app, richieste verso la rete interna, invii senza fine, tempi di risposta che rivelano chi ha un
account, password provate fingendo tanti computer, programmi che cercano di uscire dall'isolamento, testi
che bloccano le espressioni regolari, collegamenti lenti, segreti nei log.

**Il server di una persona** (`tests/personal`). Il programma compilato, con i dati in una cartella che ha spazi e
accenti: viene ucciso mentre scrive, trova i dati rovinati o spariti, riceve una copia che non è una copia, parte due
volte. Nulla di ciò che ha detto di aver salvato può mancare. Risponde al comando di Siri senza scriverne nel registro la
chiave né le domande. Gira anche su Windows.

**Il programma per il PC** (`apps/computer/tests`). Con PowerShell e Git veri e un Claude Code finto che chiede davvero il
permesso prima di ogni passo: cartelle e collegamenti che portano fuori, file con i segreti, comandi che vogliono un sì,
lavori fermati a metà, modifiche annullate, collegamento che cade e riprende senza perdere né ripetere nulla.

**L'installazione su Windows** (`tests/windows`). Su un Windows vero, da usare e buttare, risponde alle domande come una
persona. Poi crea l'account di JARVIS, collega il PC, programma, riavvia, usa il menu, aggiorna, torna indietro da una
versione che non parte e toglie tutto, guardando che il computer resti com'era. In mezzo una prova cerca di uscire dal
recinto da dentro l'account `jarvis`: [che cosa le riesce](SECURITY.md#il-computer-collegato).

**App** (`apps/mobile/tests`). Servizi e componenti con un server finto che rispetta il contratto dell'API,
due volte: come iOS e come Android. `large-text.test.tsx` usa i caratteri ingranditi dalle impostazioni del
telefono; il lint rifiuta un testo che possa crescere senza limite.

**Browser** (`tests/e2e`). Una persona usa l'app dalla registrazione all'eliminazione dell'account. Ogni
pagina deve aprirsi senza errori, senza testi tagliati (anche a 320 punti di larghezza) e superare i controlli
di accessibilità di axe (WCAG 2.2 AA); in inglese non deve restare nulla in italiano. L'app deve funzionare con
la sola tastiera. La chiamata vocale passa da un vero collegamento WebRTC con un fornitore
simulato, che ascolta e parla. Le notifiche arrivano al browser con la pagina chiusa; solo il servizio che le
consegna è simulato. `network.test.ts` mette tra browser e server una rete difettosa: tace senza
chiudere i collegamenti, oppure consegna le risposte solo quando sono complete. `chat-end.test.ts` guarda che
cosa si vede davvero nella chat, perché il programma che tocca i pulsanti scorre da solo fino a quelli
nascosti.

`research.test.ts` segue una domanda su un prezzo fino all'archivio delle ricerche, con un modello che inventa un
negozio. `learning.test.ts` corregge una risposta e controlla che la conversazione dopo ne tenga conto, poi segue i
suggerimenti della Home.

`computers.test.ts` collega un PC simulato con il codice letto nell'app, segue un lavoro mentre scrive, ne annulla le
modifiche e lo ferma. `siri.test.ts` prepara il comando di Siri con la stessa pagina aperta sul telefono e sul computer:
fa le richieste che farebbe l'iPhone, guarda che cosa dicono tutt'e due, e lo scollega dal computer.

`security.test.ts` blocca JARVIS mentre risponde e lo sblocca con la password; attiva il secondo fattore, esce, rientra
con un codice di recupero e lo spegne. `page.test.ts` lo blocca nella pagina: gli si chiede di scrivere un'attività, e
non compare.

`talk.test.ts` conversa con JARVIS con una voce e orecchie finte che si comportano come quelle di Safari: la voce parla
solo dopo un tocco, dice a che parola è, tace senza avvisare quando non le è permesso; le orecchie di un telefono non
sentono più nulla dopo che la pagina ha parlato. Controlla turni, interruzioni, eco e dettatura. Con la stessa voce
`aloud.test.ts` controlla le chat scritte: che la risposta si senta mentre arriva, e che cosa la fa tacere. Poi fa scattare
un promemoria: si deve sentire dopo il primo tocco, o quando la risposta in corso è finita.

**La pagina di claude.ai.** `page.test.ts` la usa in un browser che conserva i dati sul disco, come quello di una persona.
Con i dati in memoria, come nelle altre prove, tutto torna più in fretta e in un altro ordine: così era sfuggito che in
Chrome la pagina, chiusa, non si riapriva più.

**Finestre e nomi della pagina.** `page.test.ts` apre JARVIS in due finestre: continua l'ultima, l'altra si riprende il
posto con un tocco, e chi lo ha perso non può cambiare i dati, neanche quando una delle due è bloccata nel mezzo di una
scrittura. Poi imita claude.ai quando all'indirizzo si aggiunge `#parla`: si apre la conversazione a voce, e ciò che si
stava scrivendo resta dov'era.

**Voce naturale.** Le prove usano una voce di pochi kilobyte che canticchia soltanto (`voice-engine/src/testing`):
passa dagli stessi modelli, dallo stesso motore e dagli stessi thread di quella vera, e la durata di ciò che si sente
dice quale testo è stato detto. `timbre.test.ts` controlla l'eco di JARVIS: quando arriva, quanto è forte e che finisca
prima della frase dopo. `page.test.ts` la scarica nella pagina, la sente rispondere e la ritrova dopo averla
chiusa. Le parole hanno prove a parte (`italian.test.ts`, `english.test.ts`): ore, date, prezzi, misure, sigle.

**Ascolto privato.** Anche qui il modello delle prove è minuscolo, e conosce quattro parole fatte di note; l'archivio, il
motore e i thread sono fatti come quelli veri. `attention.test.ts` (`voice-engine`) dà al rilevatore stanze rumorose,
microfoni appena aperti e ventilatori che si accendono. `ears.test.ts` (`tests/e2e`) lo scarica dalle impostazioni, poi
conversa e detta in un browser vero: di finto c'è soltanto il suono che entra nel microfono. Funziona anche con il motore
di Safari per Linux. `test:personal` lo prova nel server compilato.

**Installazione** (`tests/deployment`). Avvia i servizi di produzione con `https`, sostituisce il server
mentre arrivano richieste, crea una copia di sicurezza, cancella i dati e li ripristina, controlla avvisi e
grafici.

**Telefoni** (`tests/native`). L'app costruita come per gli store trova il server, crea l'account, ne esce e
rientra, chiede una conferma, conversa a voce, programma un promemoria che suona da solo, salva un modulo
senza chiudere la tastiera e si usa con i caratteri più grandi. Sull'iPhone la password si scrive toccando i
tasti sullo schermo, come fa una persona: ciò che scrive un programma arriva da una tastiera collegata, e iOS
può chiudere la propria.

## Prestazioni

Tempi in millisecondi misurati il 24 dicembre 2026 su un computer di GitHub con 4 processori, che faceva
girare insieme server, PostgreSQL, Redis e chi li usava. L'intelligenza artificiale è quella demo: sono i
tempi di JARVIS, non del modello.

| Situazione                                                   | Operazione                   | Metà delle volte | 95% delle volte | Limite della prova |
| ------------------------------------------------------------ | ---------------------------- | ---------------: | --------------: | -----------------: |
| 40 persone senza pause per 20 secondi                        | Prime parole di una risposta |               78 |             241 |                800 |
|                                                              | Schermata principale         |              3,5 |              12 |                400 |
|                                                              | Nuova attività               |              2,3 |              10 |                400 |
| 200 messaggi nello stesso momento                            | Prime parole di una risposta |              656 |             754 |              2.000 |
| Un account con 20.000 messaggi, 3.000 ricordi, 500 documenti | Cerca nei documenti          |              115 |             132 |              1.000 |
|                                                              | Cerca nella memoria          |               23 |              26 |                400 |
|                                                              | Cerca nei messaggi           |              9,1 |              13 |                400 |
|                                                              | Schermata principale         |              3,6 |             8,2 |                400 |

Con 40 persone il processo usava 290 MB di memoria. I limiti sono larghi perché la prova deve valere anche
su computer lenti; superarli fa fallire i controlli.

### L'ascolto privato

Misurato il 28 e il 29 dicembre 2026 con il modello vero, senza scheda video, su un computer con 4 processori a 2,3 GHz.
Le registrazioni delle prime due righe entravano dal microfono di Chrome e attraversavano tutta l'app; ogni messaggio
partiva da solo. I tempi vanno dalla fine della voce alla partenza del messaggio.

| Che cosa                                                              | Risultato                                         |
| --------------------------------------------------------------------- | ------------------------------------------------- |
| Parole sbagliate, 10 registrazioni lunghe di persone vere (FLEURS)    | 2,1 %, tra 0 e 2,1 secondi dopo la fine           |
| 26 frasi brevi, dette da voci sintetiche                              | Tutte giuste, in 0,3–0,7 secondi; la prima in 1,8 |
| Parole sbagliate con il rumore dei piatti, 40 registrazioni di FLEURS | 3,6 %, contro 2,3 % senza rumore                  |
| Undici rumori sintetici                                               | Nessuna parola inventata                          |
| Preparazione, dopo aver scaricato l'archivio                          | 48 secondi, con meno di 90 MB di memoria          |
| Memoria mentre ascolta                                                | Fino a 1,4 GB, 1,6 mentre si sveglia              |

Ciò che è breve JARVIS lo sente [dopo una frase sua](ARCHITECTURE.md#lascolto-privato). Le stesse registrazioni, con e
senza quella frase:

| Che cosa                                                              |           Con la frase |                      Senza |
| --------------------------------------------------------------------- | ---------------------: | -------------------------: |
| «Sì» detto da solo, 20 registrazioni di voci sintetiche               |         20 volte su 20 |    mai: «See.», «C», «Si.» |
| 23 risposte brevi, come «annulla» o «va bene», 230 registrazioni      |             211 giuste |                 140 giuste |
| Le stesse con un rumore vero in sottofondo, 115 registrazioni         |             105 giuste |                  68 giuste |
| 96 rumori veri: piatti, un gatto, una cyclette, acqua                 | nessuno diventa parola | 35 diventano, come «Okay.» |
| 21 parole tagliate da frasi di persone vere (MSWC), 377 registrazioni |             212 giuste |                 160 giuste |

Una parola in una lingua che non è quella scelta in JARVIS è il caso più difficile: con l'app in italiano «two» diventa
«tu». Una frase intera in inglese si capisce lo stesso.

## Che cosa non è ancora provato

Queste parti sono complete e provate con servizi simulati, ma non dal vero. Lo stato di ciascuna è in
[TASKS.md](TASKS.md).

- **OpenAI.** Nessuna chiamata reale: serve una chiave. Il formato segue la libreria ufficiale e la
  documentazione, ma qualità delle risposte, voci e tempi non sono stati misurati.
- **Google, notifiche (APNs, FCM, servizi dei browser), tassi di cambio, posta elettronica.** Provati con
  server che ne imitano le risposte.
- **Il secondo fattore con un'app vera.** I codici sono confrontati con gli esempi pubblicati nello standard (RFC 6238),
  e un altro programma legge il codice QR disegnato. Nessun telefono lo ha ancora inquadrato.
- **Un PC di casa.** I Windows di GitHub sono puliti e chi installa è già amministratore. Mancano un PC usato da anni, un
  vero account Tailscale e il vero Claude Code su Windows. Su Linux ha lavorato attraverso il programma del PC il 28
  dicembre 2026: ha trovato e corretto l'errore di un piccolo progetto e rifatto le prove; si è visto rifiutare `rm -rf` e
  la lettura di `.env`, e l'ha detto; un ordine nascosto in un file non l'ha eseguito.
- **Il riconoscimento vocale dei browser.** Nelle prove è finto: ripete i comportamenti di Safari e di Chrome per
  Android descritti da chi li ha scritti e da chi li usa. Nessuno ha ancora parlato a JARVIS da un iPhone, né visto
  claude.ai chiedere il permesso e riaprire la pagina.
- **«Ehi Siri» su un iPhone.** Le prove aprono l'indirizzo del comando e arrivano alla conversazione. I nomi dei pulsanti
  vengono da guide in italiano, e che `x-safari-` apra Safari lo dice chi lo usa: nessuno ha ancora preparato il comando
  seguendo quella pagina.
- **«Ehi Siri, chiedi a JARVIS» su un iPhone.** I nomi dei pulsanti vengono dai file italiani di iOS 26, e che funzioni a
  telefono bloccato da chi lo ha provato con altri server. Restano da
  [provare](#prima-prova-di-ehi-siri-chiedi-a-jarvis) i passi, quanto aspetta Siri e quale voce legge la risposta. Il 29
  dicembre 2026, mandando le stesse richieste al server con il vero Claude, la giornata è arrivata in 2 secondi e un
  impegno è stato segnato in 7. Per il tempo a Milano ne servivano di più: ha detto che ci stava lavorando, e «allora» ha
  fatto dire la risposta.
- **L'ascolto privato da un iPhone.** Il microfono di una pagina messa nella schermata Home, quello dell'app installata e
  una stanza vera con un telefono vero non sono stati provati. È probabile che dalla schermata Home l'iPhone chieda il
  permesso ogni volta che si apre JARVIS.
- **La voce naturale su un telefono.** Con la voce vera, su un computer con 4 processori a 2,3 GHz, la pagina comincia
  a rispondere dopo 2 o 3 secondi, o 5 se la voce dormiva, e poi non fa pause. Su un iPhone non è stata misurata.
- **Un iPhone vero.** Provati il motore di Safari e l'app come iPhone in laboratorio. Mancano la mano, la
  rete mobile, gli auricolari, i promemoria a telefono bloccato, le notifiche dalla schermata Home.
- **Codespaces, Render e un dominio pubblico con Let's Encrypt.** Provati gli stessi comandi in ambienti
  equivalenti, non i servizi.

### Prima prova con una chiave vera

1. `npm start` con `OPENAI_API_KEY`, poi crea un account e dai il consenso.
2. Fai una domanda semplice, poi «Cerca sul web le notizie di oggi»: deve chiedere il permesso e citare le
   fonti.
3. «Ricordami di bere tra due minuti», e controlla che arrivi.
4. Affida un obiettivo con più passi, per esempio «Confronta tre aspirapolvere e scrivi una sintesi».
5. Avvia una conversazione vocale, interrompila mentre parla, chiedi di creare un'attività.
6. Carica un PDF e fai una domanda sul contenuto.
7. In Altro → Profilo, lingua e consumo controlla che i token siano contati.

Se un modello non è disponibile per il tuo account, cambia le variabili `OPENAI_MODEL_*`.

### Prima prova della voce su un iPhone

Il riconoscimento e la voce di sistema esistono solo su un telefono vero.

1. In Safari, nella Home, tocca il nucleo e poi di nuovo quello della pagina che si apre. Concedi il microfono: la
   pagina di claude.ai si riapre, e si tocca un'altra volta.
2. Di' «Che giorno è oggi?» e taci: le parole devono comparire mentre le dici, partire da sole e avere risposta a voce.
   Poi JARVIS deve tornare ad ascoltare, senza sentire sé stesso.
3. Di' «Vorrei sapere…», aspetta un secondo e finisci la frase: deve partire una volta sola, intera.
4. Mentre JARVIS parla tocca il nucleo: deve tacere e ascoltarti.
5. Torna alla Home, tocca il microfono accanto al campo e detta un messaggio.
6. Metti il telefono in silenzioso e ripeti: se non si sente, l'avviso sotto il nucleo dice che cosa fare.
7. In Altro → Voce e personalità scarica le voci naturali con il Wi-Fi: JARVIS deve presentarsi da solo, con
   la sua voce. Ascoltala anche al naturale, e un paio delle altre.
8. Scrivi una domanda: la risposta si deve sentire da sola, anche se non è finita. Tocca il quadrato: deve tacere.
9. Nell'app di Claude, dove il microfono non è concesso, ripeti con quello della tastiera: «Che giorno è oggi, Jarvis»
   deve partire da sola.
10. Con JARVIS sul PC, scarica l'ascolto privato nella stessa pagina e ripeti i passi da 2 a 5 dall'icona nella schermata
    Home. Poi accendi un ventilatore, o fai scorrere l'acqua: deve capirti lo stesso, e non rispondere al rumore.
11. Di' «Ricordami tra un minuto di bere» e lascia JARVIS aperto: deve dirtelo da solo. Rispondi «ricordamelo tra cinque
    minuti», toccando prima il nucleo se non ti sta ascoltando: deve capire che cosa.

### Prima prova di «Ehi Siri, chiedi a JARVIS»

Serve JARVIS sul PC, con l'iPhone che lo raggiunge attraverso Tailscale.

1. Sull'iPhone apri Altro → Ehi Siri → Chiedi a JARVIS e segui i passi come sono scritti. Segna ogni parola che sul
   telefono è diversa e ogni tocco che manca.
2. Con ▶ la voce deve ripetere le tue parole, e la pagina deve dire «Funziona». Segna quali permessi chiede l'iPhone.
3. Blocca l'iPhone e di' «Ehi Siri, chiedi a JARVIS», poi «Chi sei?»: Siri deve dire «Dica, signore», ascoltare senza
   volere il volto e leggere la risposta fino in fondo. Ripeti cinque volte, e conta quante volte capisce il nome. Poi
   cambia «Voce» e «Tono» in «Leggi testo»: segna se da Siri si sente la differenza.
4. Quando ti ascolta di' «prova 5 secondi»: JARVIS risponde «Ho aspettato 5 secondi». Ripeti con 7, 8, 10 e 15. Il primo
   numero a cui Siri rinuncia è quanto aspetta: `SIRI_PATIENCE` (`container.ts`) deve restare due secondi sotto.
5. Chiedi una ricerca sul web: deve dire che ci sta lavorando. Poi arriva la notifica, e «allora» fa dire la risposta.
6. Di' «Segna nell'agenda il dentista domani alle dieci», poi «Ricorda che il cancello è aperto»: il primo lo fa, per il
   secondo chiede una conferma nell'app.
7. Blocca JARVIS e chiedi di nuovo: deve dire soltanto che è bloccato.
8. Spegni Tailscale sul telefono, poi riaccendilo e metti il PC in sospensione: segna che cosa dice Siri nei due casi.
   In auto prova con CarPlay, prima con il cavo e poi senza: senza,
   [Tailscale può non funzionare](https://github.com/tailscale/tailscale/issues/10209).
9. Lascia fermo il telefono per un'ora, senza Wi-Fi, e chiedi: segna quanto passa prima della risposta.
10. Per sapere se un giorno potrà parlare con la sua voce: in un comando di prova metti «Crea file audio parlato da un
    testo» e «Fai suonare», e avvialo da Siri con il telefono bloccato. Si sente?

## Come si scrive una prova

- Si prova ciò che vede chi usa il sistema, non come è fatto dentro.
- Nessuna attesa a tempo fisso: si aspetta una condizione (`eventually`, `expect.poll`). L'orologio del
  server si può spostare (`harness.clock`).
- Una prova del server fallisce se nel log compare un errore che non aveva annunciato (`takeErrors`); una
  del browser se la console ne mostra uno (`takeProblems`).
- Una difesa si considera provata quando, togliendola, almeno una prova fallisce.
