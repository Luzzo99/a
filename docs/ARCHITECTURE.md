# Architettura

JARVIS è formato da un'app (iPhone, Android e browser), un server e un database. L'app non parla mai
con OpenAI per le risposte e non conosce nessuna chiave: tutto passa dal server. L'unica eccezione è
l'audio delle chiamate, che viaggia diretto tra il telefono e OpenAI con un collegamento aperto dal
server.

```mermaid
flowchart LR
  subgraph telefono["Telefono o browser"]
    app["App Expo<br/>apps/mobile"]
  end
  subgraph server["Il tuo server"]
    api["Processo api<br/>richieste, SSE, app web"]
    worker["Processo worker<br/>agenti, obiettivi, automazioni"]
    pg[("PostgreSQL + pgvector<br/>dati, memoria, lavori")]
    redis[("Redis<br/>contatori, messaggi tra processi")]
  end
  ai["OpenAI<br/>testo, voce, embedding"]
  servizi["Google, Home Assistant,<br/>API tue, pagine web"]
  push["Notifiche push:<br/>Apple, Google, browser"]

  app -- "https, JSON e SSE" --> api
  app -- "audio delle chiamate (WebRTC)" --- ai
  api --- pg
  api --- redis
  worker --- pg
  worker --- redis
  api -- "apre le chiamate" --> ai
  worker --> ai
  worker --> servizi
  worker --> push --> app
```

`api` e `worker` sono lo stesso programma con un ruolo diverso (`ROLE`). Con `ROLE=all`, il valore
predefinito, un solo processo fa entrambe le cose e Redis non serve.

## Cartelle

| Dove                     | Che cosa contiene                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------- |
| `apps/mobile`            | L'app: `app/` sono le pagine (Expo Router), `src/` componenti, servizi, testi e tema    |
| `apps/backend`           | Il server: API, orchestratore, strumenti, voce, sicurezza, notifiche, database          |
| `apps/computer`          | Il programma che lavora ai progetti su un PC: file, Git, comandi, Claude Code           |
| `apps/page`              | App, server e database in una sola pagina, per provare JARVIS senza installare nulla    |
| `packages/types`         | Il contratto dell'API e gli schemi di tutti i dati, usati da server e app               |
| `packages/shared`        | Client dell'API, errori, attese e ripetizioni, oscuramento dei segreti nei log          |
| `packages/permissions`   | La regola che decide se uno strumento parte, chiede o viene rifiutato                   |
| `packages/ai-engine`     | Interfacce dell'intelligenza artificiale, versione OpenAI, versione demo, piani, difese |
| `packages/agent-sdk`     | Che cosa sono un agente e uno strumento, e il ciclo che li fa lavorare                  |
| `packages/memory-engine` | Memoria a breve e lungo termine: che cosa ricordare, cercare, riassumere                |
| `packages/voice-engine`  | La voce naturale, dal testo al suono, e l'ascolto privato, dal suono al testo           |
| `infrastructure`         | Immagine Docker, servizi di produzione, copie, monitoraggio, installazione su Windows   |
| `tests`                  | Prove del sistema intero: browser, telefoni, sicurezza, carico, installazione           |
| `scripts`                | Avvio con un comando, controllo dei segreti, icone                                      |

I pacchetti contengono solo sorgenti TypeScript: non vanno compilati, li legge chi li usa. Dipendono
uno dall'altro in una sola direzione, dal basso verso l'alto: `types` → `shared` → `permissions`,
`ai-engine` → `agent-sdk`, `memory-engine` → `backend`. `voice-engine` conosce solo `types`. Nessun pacchetto
conosce il database o Fastify: per questo si provano in pochi secondi e si possono riusare.

## Il contratto dell'API

`packages/types/src/api.ts` elenca ogni richiesta: metodo, indirizzo, dati in entrata e in uscita. Il
server registra le sue risposte partendo da quell'elenco e l'app le chiama con lo stesso elenco
(`ApiClient`). Se una delle due parti cambia da sola, il progetto non compila. I dati sono controllati
due volte: all'arrivo sul server e all'arrivo nell'app.

Fuori dal contratto restano gli indirizzi che non chiama l'app. In `api/routes/public-pages.ts` ci sono la pagina della
password dimenticata, il ritorno da Google, i webhook, la [porta di Siri](#chiedere-a-jarvis-senza-aprirlo) e ciò che
guarda chi controlla il server (`/health`, `/metrics`); in `api/computer-files.ts` i file per il PC (`/computer/…`).

Le risposte che si scrivono parola per parola e gli eventi arrivano con SSE (`text/event-stream`), una
normale risposta `https` che resta aperta. Gli errori hanno sempre la stessa forma: un codice stabile, un
messaggio in italiano adatto a chi legge e se conviene riprovare.

## Che cosa succede quando scrivi un messaggio

1. L'app apre `POST /v1/conversations/:id/messages`. Il server salva il messaggio e, nella stessa
   transazione, mette in coda la risposta: o esistono entrambi o nessuno dei due.
2. Un worker prende il lavoro e prepara il contesto: istruzioni dell'agente, ricordi pertinenti,
   riassunto e messaggi recenti, strumenti che l'utente può davvero usare.
3. Il modello risponde o chiede strumenti. Ogni richiesta passa dalla regola dei permessi. Le letture
   partono insieme (fino a 4), le azioni una alla volta.
4. Il testo arriva all'app mentre viene scritto. Dopo ogni passo lo stato viene salvato: se il processo
   si ferma, un altro riprende da lì e non ripete le azioni già fatte.
5. Quando la conversazione tace da 90 secondi, un lavoro in background le dà un titolo, riassume la
   parte vecchia e ne ricava i ricordi duraturi.

### Foto e file in un messaggio

Un messaggio porta fino a 6 allegati. Partono appena scelti, mentre si scrive, così all'invio sono già arrivati.

- **Le foto le prepara il telefono** (`services/photos.ts`): raddrizzate, ridotte a 2.000 punti di lato (1.600 nella
  pagina) e ricodificate. Si perdono così il luogo e la data che il telefono scrive dentro. Il server controlla che
  siano davvero immagini (`core/image-info.ts`) e le tiene nel database (`images`) finché esiste la conversazione;
  quelle scelte e mai inviate, un giorno.
- **I file diventano documenti** come gli altri: si ritrovano nell'elenco, nel progetto della conversazione e
  cercando. Del loro testo il modello riceve la parte che ci sta; il resto lo legge con i suoi strumenti.
- **Nello stato di una risposta c'è solo il riferimento a una foto.** I byte si aggiungono all'ultimo momento,
  quando la richiesta parte (`withPhotos`), perché lo stato si salva a ogni passo.
- **Una foto che il modello non riesce ad aprire** viene messa da parte: la risposta si ferma e lo dice, e al
  tentativo seguente la conversazione prosegue senza. Nessuna richiesta riparte da sola.
- **Ciò che è scritto in un allegato è testo di terzi,** anche quando lo mandi tu
  ([SECURITY.md](SECURITY.md#testi-scritti-da-altri)).

### Quando la rete non funziona bene

La risposta si scrive sul server, quindi una rete difettosa non la interrompe. L'app la recupera così:

- **Il collegamento cade.** Riapre `watchRun` e riceve lo stato attuale e poi il seguito. Dopo cinque
  tentativi falliti lo dice; «Riprova» recupera la stessa risposta, non ne chiede un'altra.
- **Cade senza che nessuno lo dica**, per esempio uscendo dal raggio del Wi-Fi. Il server dà un segno di vita
  ogni 15 secondi: dopo 40 di silenzio l'app considera perso il collegamento e ne apre un altro.
- **Un intermediario consegna le risposte solo quando sono complete**, come fanno alcune reti aziendali e
  alcuni antivirus. L'app se ne accorge in 10 secondi e da quel momento chiede lo stato ogni 2 (`live=false`).
- **Non si sa se una richiesta è arrivata**, che sia un messaggio o un «Riprova». Viene rimandata una volta, da
  sola: il server la riconosce e non la esegue due volte.

### Quando serve la tua conferma

L'attività si mette in pausa: il suo stato resta nel database e la richiesta appare nella chat, tra le
approvazioni e, se attive, tra le notifiche. La conferma vale per quella azione con quei dati: il modello
non può cambiarli dopo. Una richiesta senza risposta scade dopo 24 ore (5 minuti durante una chiamata); se
nella chat si scrive altro, decade.

L'avviso compare sopra ogni pagina tranne quella aperta che mostra già la stessa cosa: ogni pagina dichiara
quali avvisi ripete (`useShownHere`), perché un avviso taciuto a torto lascerebbe JARVIS fermo in silenzio.

La decisione dipende soltanto da fatti che il modello non controlla: rischio dichiarato dallo strumento,
permessi concessi, modalità scelta e provenienza dei testi letti. Vedi [SECURITY.md](SECURITY.md).

### Fermare e bloccare

- **Fermare** (`ActivityService.stopAll`) interrompe ciò che è in corso: risposte, obiettivi, lavori sui computer. Di
  questi JARVIS non parla poi da solo, come fa quando un lavoro lungo finisce o viene fermato dalla sua scheda.
- **Bloccare** (`LockService`) scrive prima `users.locked_at`, poi ferma. Chi prova a cominciare nel frattempo trova già il
  blocco: obiettivi e automazioni lo leggono tenendo la riga della persona, e `PermissionService` lo rilegge a ogni
  chiamata di uno strumento. Restano gli strumenti che leggono dati di JARVIS (`worksLocked`).
- **Il modello lo sa.** Gli strumenti che non può usare spariscono dal suo elenco, e le istruzioni gli dicono perché. In
  una chiamata già cominciata li conosce ancora: se li usa, riceve il motivo (`duringCall`).
- **`security_stop`** ferma o blocca anche a voce, con ogni agente che parla. È dichiarato `brake`: può solo far fare a
  JARVIS di meno, perciò non aspetta conferme. Sbloccare non è uno strumento: serve la password, dall'app.

### Come JARVIS intende una richiesta

Domanda, ricerca, comando o lavoro di più passaggi: a deciderlo è il modello, che riceve istruzioni diverse per
ognuno. L'app però non mostra ciò che il modello dice di aver capito, ma ciò che fa: `intentOf`
(`packages/types/src/chat.ts`) lo ricava dal tipo degli strumenti usati (leggere, cercare, agire, affidare a un
altro agente). Un'etichetta quindi non può contraddire il lavoro svolto.

### Un agente che ne consulta altri

Mentre l'utente aspetta, chi risponde può chiedere una parte del lavoro a uno specialista con `agent_ask`, anche a
più d'uno insieme (`consultations.ts`). Per ciò che dura di più c'è un obiettivo, che continua da solo.

- **Chi è consultato legge e basta.** Un'azione che chiederebbe conferma gli viene negata con l'invito a riferire
  che cosa andrebbe fatto: la compie chi parla con l'utente, che può chiedergliela. Non può consultare altri né
  avviare obiettivi, quindi le consultazioni non si annidano.
- **La diffidenza passa nei due sensi.** Se chi chiede ha letto testi di terzi, chi è consultato parte già in quello
  stato. Se li legge chi è consultato, la sua risposta arriva come testo di terzi, con le fonti.
- **Consumi, registro e fermata** sono quelli della risposta di cui fa parte. I suoi passaggi si vedono dal vivo
  sotto il suo nome.

### Grafici e tabelle

Un grafico è un blocco di codice con linguaggio `chart`: un oggetto JSON descritto in
`packages/types/src/chart.ts`. L'app lo controlla prima di disegnarlo; se non è valido mostra il testo, così
nessun numero va perso. Le istruzioni per scriverlo arrivano solo agli agenti che possono calcolare, perché i valori
devono venire da uno strumento. Ad alta voce i grafici non vengono letti.

Per i conti su un documento `run_javascript` riceve il testo intero (`documentIds`), non le parti trovate cercando:
`rowsOf` ne ricava le righe, con separatori, date e numeri scritti all'italiana o all'inglese. Un foglio Excel diventa
testo in CSV, un foglio dopo l'altro.

### Ricerche, fonti e prezzi

Un modello può inventare un indirizzo o un prezzo. Le fonti di una risposta quindi non sono quelle che il modello
dichiara: le raccoglie il server dagli strumenti usati, e alla fine le confronta con il testo scritto
(`packages/shared/src/citations.ts`).

- **Fonti.** Ogni strumento che legge il web dice quali pagine ha trovato e quali ha davvero aperto
  (`ToolOutput.citations`). La risposta porta con sé quelle che cita, o tutte se non ne cita nessuna. Vale anche per
  gli agenti consultati, i passi di un obiettivo, le chiamate.
- **Indirizzi mai visti.** Un indirizzo che non sta in nessuna pagina letta, né in ciò che ha scritto l'utente, resta
  nella risposta ma è segnato come dubbio. La pagina iniziale di un sito conosciuto non lo è.
- **Prezzi.** Un confronto è un blocco `offers` (`packages/types/src/offers.ts`), che l'app disegna dal totale più
  basso. Ogni prezzo si cerca nei testi letti: se non c'è è «da verificare», e non può essere indicato come il più
  basso.
- **Che sito è.** Istituzione, rivista scientifica, giornale, negozio o testo scritto dagli utenti: lo dice un elenco
  scritto a mano (`sites.ts`), non il modello. L'app avverte quando la fonte è una sola o quando sono soltanto opinioni.
- **Il controllo torna al modello** dove può ancora servire: chi verifica il passo di un obiettivo e chi ha consultato
  un altro agente ricevono l'elenco dei dubbi.
- **Archivio.** Ogni ricerca resta nella tabella `searches` con ciò che ha trovato (le ultime 500, se la memoria è
  accesa). JARVIS la rilegge con `web_history`, senza pagarne un'altra.

«Salva nei documenti» fa di una risposta un file Markdown che si legge anche fuori da JARVIS (`answer-service.ts`): i
grafici e i prezzi diventano tabelle, in fondo ci sono fonti e dubbi. Lo stesso accade al testo copiato.

## Obiettivi

```mermaid
stateDiagram-v2
  [*] --> planning: obiettivo
  planning --> awaiting_plan_approval: modalità manuale
  planning --> running: altre modalità
  awaiting_plan_approval --> running: piano approvato
  awaiting_plan_approval --> cancelled: piano rifiutato
  running --> awaiting_approval: azione da confermare
  awaiting_approval --> running: decisione
  running --> completed: tutti i passi verificati
  running --> partial: solo alcuni passi riusciti
  running --> failed: nessun passo riuscito
  partial --> running: ripresa
  failed --> running: ripresa
  cancelled --> running: ripresa
```

- **Piano.** Il modello scompone l'obiettivo in al massimo 8 passi e sceglie un agente per ognuno. Il
  codice controlla che gli agenti esistano, che i passi non si aspettino a vicenda e che ogni passo dica
  come si riconosce che è riuscito.
- **Lavoro.** I passi indipendenti partono insieme, fino a 3. Ogni passo riceve i risultati di quelli da
  cui dipende.
- **Verifica.** Un secondo controllo confronta ciò che l'agente afferma con gli strumenti che ha davvero
  usato. Se non torna, il passo viene ripetuto una volta con la spiegazione dell'errore.
- **Risultato.** Se i passi sono più di uno, l'agente Personal li unisce. Se una parte non è riuscita, il
  risultato lo dice. Se è la verifica a non funzionare, il risultato dice che nessuno l'ha controllato.
- **Chat.** Un obiettivo nato in una chat vi mostra fino alla fine il suo stato, il piano da approvare e le
  conferme che chiede; poi vi lascia il risultato.
- **Ripresa.** Un obiettivo che si è fermato riparte dalla sua pagina o chiedendolo a JARVIS. I passi riusciti restano
  con il loro risultato, gli altri ricominciano; se non c'era ancora un piano, se ne scrive uno.

Ogni passaggio di stato è una transazione breve seguita da un lavoro in coda: il lavoro sopravvive ai
riavvii e due worker non fanno mai la stessa cosa.

## Automazioni

Un'automazione ha un innesco (a un'ora, secondo un calendario `cron`, da un indirizzo segreto chiamato da
un altro servizio) e un'azione (un promemoria, il riepilogo della giornata o un obiettivo). Ogni 15 secondi un
worker avvia quelle arrivate all'ora prevista; le righe sono bloccate mentre vengono lette, quindi più worker non
avviano due volte la stessa. Gli avvisi degli impegni partono nello stesso modo.

I promemoria e gli avvisi arrivano come notifica push. Se il server non può raggiungere quel tipo di telefono,
l'app installata li programma da sola sul telefono per i 14 giorni seguenti. Con l'app aperta suona il primo dei due,
telefono o server, e l'altro tace. Se ha già suonato il telefono JARVIS lo [dice](#avvisi-detti-a-voce) comunque. Un
promemoria che Android tarda a far suonare suona appena si apre l'app.

Un browser non può programmarli, quindi vengono sempre dal server, anche con la pagina chiusa: la notifica
passa dal servizio di chi produce il browser, che non può leggerla, e la mostra un piccolo programma che il
browser avvia da solo (`apps/mobile/public/sw.js`).

## Agenda

L'agenda non è una tabella: `orchestrator/agenda-service.ts` la compone ogni volta da impegni, promemoria e altre
automazioni, attività con una scadenza e Google Calendar, se è collegato. Se Google non risponde in sei secondi,
l'agenda arriva senza, e lo dice. Il calendario del telefono lo aggiunge l'app: quei dati non lasciano il telefono.

- **Un impegno che si ripete è una riga sola.** Le sue volte si calcolano quando servono (`recurrence.ts`), con
  l'orologio del luogo in cui è nato: la lezione delle 9 resta alle 9 anche quando cambia l'ora legale. Una
  volta tolta è un giorno saltato (`skipped`); una spostata è un giorno saltato e un impegno nuovo.
- **Un giorno intero va da mezzanotte a mezzanotte** nel fuso dell'impegno, non in quello di chi guarda.
- **Il riepilogo non usa un modello** (`briefing.ts`): arriva uguale senza chiavi, senza consenso e senza spesa.
  Dalle 18 racconta il giorno dopo.
- **Agli agenti l'agenda arriva da `agenda_read`,** con le ore libere già calcolate. Gli eventi di Google restano in
  uno strumento a parte, con il loro permesso e trattati come testi scritti da altri.

## Voce

```mermaid
sequenceDiagram
  participant A as App
  participant S as Server
  participant O as OpenAI Realtime
  A->>S: apri una chiamata
  S-->>A: gettone valido 60 secondi, una volta sola
  A->>S: gettone + proposta di collegamento (SDP)
  S->>O: proposta, istruzioni e strumenti dell'agente
  O-->>S: risposta SDP
  S-->>A: risposta SDP
  A->>O: audio in entrambe le direzioni (WebRTC)
  O-->>A: richiesta di uno strumento
  A->>S: esegui lo strumento
  S-->>A: risultato, oppure «serve la tua conferma»
  A->>S: segnale di vita ogni 20 secondi e testo di ciò che si è detto
```

Il telefono non riceve mai credenziali di OpenAI. Gli strumenti li esegue il server, con le stesse regole
della chat. Chi parla può interrompere JARVIS in qualsiasi momento. La chiamata finisce da sola quando
l'app tace da 75 secondi, dopo un'ora o quando finisce il tempo del giorno: a chiuderla è il server, anche
se il telefono non risponde più.

I permessi si chiedono prima di aprire la chiamata. Android, mentre chiede un permesso o il PIN, può mettere
l'app in secondo piano: ciò che passa da `askSystem` (`services/on-screen.ts`) non conta come un abbandono.

Dettatura e lettura ad alta voce passano invece dal server come normali richieste. A trascrivere è
l'[ascolto privato](#lascolto-privato), se c'è, altrimenti OpenAI. Se il server non sa trascrivere, detta il
riconoscimento vocale del browser. Con il primo e con l'ultimo le parole compaiono mentre le dici
(`hooks/use-dictation.ts`). Se il server non ha una voce, né di OpenAI né [naturale](#la-voce-naturale), l'app usa quella
del telefono. Dove manca anche quella, nulla la promette.

### Parlare senza la voce in tempo reale

Senza OpenAI, e nella pagina di claude.ai, `/voice` è un'altra conversazione (`components/talk`): si tocca il nucleo
una volta e poi si parla, le parole le scrive JARVIS stesso o il riconoscimento vocale del browser, la risposta si sente
mentre viene scritta. È una chat come le altre, con gli stessi strumenti e le stesse conferme; un'approvazione si dà
soltanto toccando lo schermo.

- **Orecchie** (`services/voice/ears.ts`). Sono quelle dell'[ascolto privato](#lascolto-privato), se il server le ha,
  altrimenti quelle del browser (`browser-ears.web.ts`). Un browser chiude il riconoscimento quando vuole: se ne apre
  subito un altro, e ciò che si era già sentito resta. Ognuno ripete o ricomincia le frasi a modo suo, e qui vengono
  rimesse insieme. Se non si può ascoltare si sa perché (permesso negato, dettatura spenta, niente microfono, niente
  rete), e JARVIS lo dice.

- **Chi parla e chi ascolta.** Il messaggio dice di essere stato detto a voce (`spoken`) e quanti caratteri della
  risposta prima si erano sentiti (`heard`). Il server (`orchestrator/spoken.ts`) chiede al modello frasi da
  ascoltare, gli spiega che le parole vengono da un riconoscimento vocale e gli dice dove è stato interrotto.
- **Dalla risposta alla voce** (`packages/shared/src/script.ts`, `services/speech.ts`). La risposta si taglia in frasi
  appena sono complete, senza tabelle, codice, indirizzi e segni. Alla voce se ne dà una in anticipo, così tra
  l'una e l'altra non c'è pausa. Tabelle e grafici restano sullo schermo.
- **Turni** (`services/voice/listening.ts`, `hearing.ts`). Una pausa chiude la frase, e quanto deve durare dipende da
  come finisce: mezzo secondo dopo «Jarvis», circa uno di solito, quasi tre se è rimasta a metà («e poi», «cioè»).
  «Basta» lo fa tacere, «Jarvis» da solo lo fa rispondere. Dopo due minuti di silenzio smette di ascoltare, e lo fa
  subito quando la pagina non è più davanti.
- **Parlargli sopra.** Su un computer le orecchie restano aperte mentre JARVIS parla. Su un telefono si chiudono, e
  lo si interrompe con un tocco: in Safari un riconoscimento aperto non sente più nulla dopo che la pagina ha emesso un
  suono ([difetto 321436](https://bugs.webkit.org/show_bug.cgi?id=321436)).
- **Eco.** L'altoparlante è accanto al microfono: le parole arrivate si confrontano con quelle appena dette da JARVIS,
  e solo se sono di qualcun altro la voce tace. Ciò che era eco non viene spedito.
- **Dove il browser non ascolta** (Firefox, l'app di Claude, un permesso negato) resta il microfono della tastiera. Il
  messaggio parte con la freccia, con Invio, o quando finisce con «Jarvis» e nient'altro arriva. I campi sono due,
  sovrapposti e usati a turno (`components/talk/field.tsx`): passare a un altro è l'unico modo che una pagina ha di dire
  alla tastiera che la dettatura è finita.
- **Safari tace** se nessuno ha ancora toccato la pagina, e non lo dice: chi apre la conversazione prepara la voce con
  quel tocco, e se la voce non parte compare «Ascolta la risposta».

### Cominciare da Siri o da un tasto

«Ehi Siri, parla con JARVIS» è un comando rapido dell'iPhone, che la persona prepara una volta sola seguendo Altro →
Ehi Siri. Apre un indirizzo, sempre quello della conversazione a voce: `jarvis://voice` nell'app installata, `/voice`
nella versione web, `#parla` nella [pagina](#jarvis-in-una-pagina). Lo stesso comando può stare sul tasto Azione, su due
colpetti dietro il telefono o in un'icona della schermata Home. Due limiti non dipendono da JARVIS:

- **Serve Safari.** I link di claude.ai possono aprirsi nell'app di Claude, dove una pagina non ha il microfono: per
  questo l'indirizzo comincia con `x-safari-` (`services/host.web.ts`).
- **Serve un tocco.** Prima che qualcuno tocchi la pagina, Safari non la lascia parlare né ascoltare: JARVIS si apre
  pronto, e comincia quando si tocca il nucleo.

Chi installa la versione web su Android o su un computer trova «Parla con JARVIS» nel menu della sua icona
(`shortcuts` in `manifest.webmanifest`).

### Chiedere a JARVIS senza aprirlo

«Ehi Siri, chiedi a JARVIS» è un altro comando rapido: Siri dice «Dica, signore», ascolta, manda le parole al server e
legge la risposta. JARVIS resta chiuso. Lo prepara la persona una volta sola, in Altro → Ehi Siri → Chiedi a JARVIS, e
serve un server che l'iPhone possa raggiungere: nella [pagina](#jarvis-in-una-pagina) non c'è.

| Chi                                        | Che cosa fa                                                                                   |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| L'iPhone                                   | `POST /v1/ask/<chiave>`, con le parole come testo                                             |
| `api/routes/siri.ts`, `siriDoor`           | Trova le parole comunque siano arrivate, e risponde sempre `200` con una frase da dire        |
| `security/siri-commands.ts`                | La chiave: una per persona, conservata solo come impronta                                     |
| `orchestrator/siri-questions.ts`           | Sceglie la conversazione, chiede la risposta come farebbe la chat, aspetta, dice com'è finita |
| `orchestrator/run-executor.ts`, `tellLate` | Se il telefono non aspetta più, avvisa insieme alla risposta, nella stessa transazione        |

- **Sempre una frase.** Siri legge ad alta voce qualunque cosa riceva, anche un errore scritto per un programma: per
  questo un limite, un blocco o un guasto sono un `200` con parole di JARVIS.
- **Il telefono aspetta poco.** Dopo 6,5 secondi, o 8 se sta già scrivendo, JARVIS dice che ci sta lavorando e va avanti
  da solo. Una notifica la promette soltanto se può arrivare, e di un lavoro lungo sul PC avvisa quando finisce.
  «Allora», entro dieci minuti, fa dire la risposta senza chiederla di nuovo al modello. La stessa domanda anche, ma solo
  entro un minuto, perché dopo potrebbe non essere più vera; ciò che ha già fatto, invece, non lo rifà. Un server che
  riparte sa che nessun telefono lo aspetta più (`leaveAll`), e avvisa di ciò che stava facendo.
- **Le prime parole sono la prova.** JARVIS le ripete e il comando è pronto. Se manca qualcosa dice lui che cosa, e la
  pagina con i passi, che intanto aspetta, indica quale rifare.
- **Chi parla non è riconosciuto.** Siri risponde anche a telefono bloccato: `agent_runs.siri` lo ricorda fino alla fine,
  anche dopo una conferma, e la politica dei permessi ne tiene conto ([come](SECURITY.md#permessi-e-conferme)). Ciò che
  ne nasce è segnato in `untrusted_items`: nell'app vale come testo di altri. `siri` dice che il segno viene solo da lì,
  perché Siri possa rileggere ciò che gli è stato detto.
- **La conversazione** continua per dieci minuti, se tutto ciò che contiene è venuto da Siri; altrimenti ne comincia
  un'altra. Ciò che hai scritto o detto nell'app non può uscire da lì ad alta voce.
- **Una domanda alla volta** sceglie dove andare, nell'ordine in cui arrivano: la stessa mandata due volte si fa una volta,
  e una diversa non interrompe quella di prima.

### Risposte a voce nelle chat

Con `voice.speakReplies`, acceso in partenza, anche una chat scritta si ascolta. Ne sanno qualcosa in tre:

- **Il modello** (`READ_ALOUD_RULES`): comincia con una o due frasi da ascoltare, poi scrive il resto.
- **La chat** (`services/voice/read-along.ts`) segue la risposta mentre arriva, anche se la domanda è partita da un
  altro dispositivo. Quando JARVIS si ferma per una conferma lo dice dopo ciò che ha già scritto. Una risposta fermata
  resta muta, e ciò che c'era già aprendo la chat non viene letto.
- **Il tocco che manda la domanda** prepara la voce (`expectAnswer`), perché la risposta arriva quando il browser non
  accetta più suoni nuovi.

Senza una voce scelta si prende quella maschile del dispositivo, se c'è (`services/voice/device-voice.ts`). Su un
telefono Apple una pagina può essere zittita dal tasto del silenzioso e non può saperlo: la prima volta JARVIS lo
scrive. Chi non ascolta le risposte le riceve dal lettore di schermo.

### Avvisi detti a voce

Con l'app aperta un promemoria, o un altro avviso, compare in alto e JARVIS lo dice (`services/voice/notices.ts`).

- **Non parla sopra a nessuno.** Chi ha la parola lo dichiara (`services/voice/floor.ts`): chi detta, chi è in chiamata,
  chi ha appena mandato una domanda. L'ha anche chi sta per averla: nei cinque secondi dopo che le orecchie si sono
  aperte, e nei quattro dopo aver toccato un campo o avervi scritto, perché la tastiera detta senza dirlo a nessuno.
  L'avviso aspetta poi un secondo di silenzio.
- **Le parole** si compongono quando tocca a lui, con il nome e il tono scelti. Del riepilogo dice tutta la giornata e di
  un risultato lungo le frasi intere. Di una richiesta lunga dice soltanto che serve una conferma, e di un avviso di
  sicurezza il titolo: il resto va letto con calma. Ciò che la pagina davanti mostra già non viene detto.
- **Chi vuole silenzio lo ha.** Resta la scritta se le risposte sono solo per iscritto, se `voice.speakNotices` o quel
  tipo di avviso è spento, nelle ore di silenzio e, nell'app installata, con l'iPhone in silenzioso. Su Android la voce
  del dispositivo non guarda la suoneria.
- **In Safari** nessuna pagina può parlare prima di un tocco. Ciò che è arrivato negli ultimi tre minuti si sente dopo il
  primo. Di molti avvisi insieme JARVIS ne dice tre, e degli altri il numero.
- **Un tocco** sulla scritta o sul nucleo lo fa tacere, come «basta», e gli avvisi in attesa restano soltanto scritti. Se
  il browser non lascia suonare la sua voce parla quella del dispositivo, e se non può neanche lei non compare nessun
  errore.
- **Il lettore di schermo** non ripete ciò che dice JARVIS, e legge tutto il resto.
- **Chi risponde sa che cosa è appena arrivato.** I cinque avvisi più recenti dell'ultima mezz'ora sono nelle istruzioni
  del modello (`describeNotices` in `run-context.ts`), e ogni agente che parla con la persona sa creare un promemoria:
  «ricordamelo tra dieci minuti» basta. Se un avviso è nato da un testo di altri, il modello sa soltanto che c'è stato.

Se l'app è davanti agli occhi su due dispositivi, lo dicono tutti e due.

### La voce naturale

La voce di JARVIS e altre dieci, cinque da uomo e cinque da donna. Girano sul posto e non chiedono nessun servizio: sul
server di una persona sola e nella pagina di claude.ai. Il motore (`packages/voice-engine`) è uno per tutti: i quattro modelli di
[Supertonic 3](https://github.com/supertone-inc/supertonic), 133 MB, con ONNX Runtime in WebAssembly, che si comporta
allo stesso modo su Windows e nel browser di un iPhone.

- **Arriva quando la persona la chiede,** da Altro → Voce e personalità, una volta sola. Il server la scarica da
  GitHub, ne controlla l'impronta, la alleggerisce e la tiene in `DATA_DIR/voice` (`voice/model-folder.ts`). La pagina
  la prende dai propri file, a pezzi da 8 MB, e la mette in un archivio del browser separato dai dati
  (`apps/page/src/server/voice.ts`). Un download interrotto riprende da dove era.
- **Prima le parole, poi il suono** (`src/words`). Ore, date, prezzi, misure e sigle diventano parole, in italiano e in
  inglese: lasciate ai modelli verrebbero dette male.
- **Lavora in un thread a parte,** che occupa circa 250 MB e si chiude dopo cinque minuti di silenzio. Si sveglia mentre
  il modello sta ancora pensando, così la prima frase non aspetta.
- **Le prime parole arrivano presto** perché il primo pezzo è corto. I seguenti sono lunghi quanto lo permette il
  dispositivo, che l'app misura mentre legge (`atItsPace` in `services/speech.ts`): più sono lunghi, meglio suonano.
- **Se si ferma, continua la voce del telefono,** dalla frase che mancava. Dove la memoria non basta un browser chiude
  la pagina senza dire perché: dopo due avvii mai finiti la pagina non la avvia più, e lo dice.
- **La voce di JARVIS non è di nessuno.** I modelli descrivono una voce con una tabella di numeri, e le tabelle si
  possono mescolare: `recipes.ts` unisce le tre voci più calme e toglie un po' della più vivace. `timbre.ts` ci mette
  l'eco elettronica: una seconda voce 11 millesimi di secondo dietro la prima, mai del tutto ferma, e le pareti di una
  stanza piccola. Non c'è nulla in più da scaricare, e per ogni secondo di voce servono circa 8 millesimi di secondo.
- **Chi legge** lo decide `readingVoice` (`packages/shared/src/voices.ts`): la voce scelta se c'è, altrimenti quella
  naturale, altrimenti quella del dispositivo. Le chiamate in tempo reale usano solo le voci di OpenAI.

### L'ascolto privato

Sul server di una persona sola JARVIS può capire la voce da solo, senza mandarla a nessuno. Serve a tutti, e in due casi è
l'unico modo di parlargli senza OpenAI: dall'icona nella schermata Home dell'iPhone, dove il riconoscimento di Safari non
funziona ([difetto 225298](https://bugs.webkit.org/show_bug.cgi?id=225298)), e dall'app installata. Il modello è
[Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) di NVIDIA: riconosce da solo la lingua e
scrive anche la punteggiatura. Ne conosce venticinque, ma JARVIS gli lascia usare soltanto le lettere dell'italiano e delle
lingue che ne condividono l'alfabeto (inglese, francese, tedesco, spagnolo, portoghese, olandese, danese, svedese,
finlandese): altrimenti «stop», detto da solo, potrebbe arrivare scritto in cirillico.

- **Arriva quando la persona lo chiede,** come la voce, da Altro → Voce e personalità: 488 MB, in `DATA_DIR/ears`. Di un
  archivio così grande non si tiene mai in memoria più di un pezzo (`voice-engine/src/prepare`).
- **Lo stesso motore della voce,** ONNX Runtime in WebAssembly, in un thread suo. Occupa circa 1,4 GB, un po' di più
  mentre si sveglia, e si chiude dopo cinque minuti di silenzio. Il server lo offre solo se la macchina ha più di 4,5 GB
  di memoria, e per prepararlo vuole 1,2 GB liberi sul disco.
- **Dal dispositivo parte solo ciò che sembra una voce** (`voice-engine/src/ears/attention.ts`). Cinquanta volte al
  secondo l'app confronta il suono con il rumore della stanza: una voce comincia quando lo supera, e finisce dopo tre
  decimi di secondo di quiete. Ciò che non va su e giù non è una voce, per quanto sia forte: un ventilatore acceso adesso
  diventa «la stanza». Chi parla appena il microfono si apre viene riconosciuto alla prima pausa, quando si sa quanto è
  silenzioso il resto.
- **Una frase si capisce tutta insieme** (`services/voice/own-ears.ts`). A ogni pausa parte la registrazione intera, che
  annulla la richiesta di prima. Se il computer è veloce si dà un'occhiata anche mentre la persona parla, e le parole
  compaiono. Dopo dodici secondi si taglia a una pausa, dopo ventiquattro nel punto più silenzioso: una parte tagliata non
  si annulla più, altrimenti un computer lento ricomincerebbe sempre da capo.
- **Una parola si capisce come una risposta** (`voice-engine/src/ears/sentences.ts`). Da un «sì» detto da solo il modello
  non riconosce la lingua, e il rumore di un piatto gli sembra una parola. Ciò che dura meno di due secondi e un quarto lo
  sente perciò dopo una frase di JARVIS, «Va bene, signore.» o «Very well, sir.», secondo la lingua di chi parla: sa così
  in che lingua aspettarsi la risposta e com'è fatta una voce. Si scrive solo ciò che viene dopo. Una frase più lunga si
  riconosce da sola, e può essere in un'altra lingua. [Quanto cambia](TESTING.md#lascolto-privato).
- **Un rumore non è un turno.** Se nella registrazione non ci sono parole, JARVIS torna ad ascoltare e non dice nulla. Un
  rumore che non finisce mai non tiene aperte le orecchie né la dettatura.
- **Turni, «basta», eco e parlargli sopra** restano quelli descritti prima: cambia solo chi scrive le parole.
- **Microfono.** Nel browser lo legge un AudioWorklet (`public/microphone.js`), nell'app installata Expo: 16.000 valori
  al secondo, un canale. La prima volta serve un tocco sul nucleo; poi, aperta la conversazione, JARVIS ascolta da solo.

### Il carattere

Stile, tu o Lei e il nome con cui chiama chi gli parla sono impostazioni della persona (`personality`). In partenza
sono «professionale», Lei e «signore». `describePersonality` (`agent-sdk`) le aggiunge alle istruzioni di chi le
risponde, in chat, nelle chiamate e nella sintesi di un obiettivo, mai a quelle degli agenti che lavorano per un altro.
Cambiano il tono, non le regole.

Ciò che JARVIS dice senza un modello segue le stesse scelte: nell'app i testi con una versione `_formal`, dati a `t`
insieme a `useManners()`; sul server `sayTo` (`core/language.ts`). Pulsanti, impostazioni ed errori restano con il tu:
li scrive l'app, non li dice lui.

## Memoria

- **A breve termine:** i messaggi recenti della conversazione, fino a 24.000 token, più un riassunto della
  parte precedente.
- **A lungo termine:** fatti, preferenze, progetti, episodi e lezioni. Vengono dal modello (fino a 6 per volta,
  mai duplicati) o da te. Si leggono, correggono, fissano ed eliminano dalla pagina «Memoria».
- **Un progetto** porta con sé il suo stato: chi risponde in una sua conversazione ne conosce la descrizione e le
  prossime attività, e con `project_read` legge anche note, documenti, obiettivi e ciò che si è detto altrove.
- **Ricerca:** ogni ricordo si trova per significato (pgvector) e per parole; le due classifiche si
  fondono e contano anche importanza ed età. Entrano nel contesto al massimo 600 token di ricordi.
- **Che cosa non si salva:** password, codici e carte sono riconosciuti e rifiutati. Salute, religione,
  politica, orientamento sessuale e questioni giudiziarie si ricordano solo se lo chiedi tu. Da ciò che arriva con Siri
  non si impara nulla, e salvare un ricordo chiede conferma: può averlo detto chiunque.

I documenti usano la stessa ricerca, divisi in parti di 1.200 caratteri.

## Imparare e suggerire

**Una correzione** è un messaggio che dice quale risposta non va e perché («C'è un errore», «È troppo lunga»…), con o
senza altre parole. Il modello la legge subito, risponde di nuovo e, se serve, salva una **lezione**: una regola breve
su come lavorare per te. Le lezioni valgono per tutti gli agenti e in ogni conversazione, qualunque cosa si chieda:
fino a 500 token, e quando sono di più vengono prima quelle fissate e quelle vicine alla richiesta. Correggere due
volte la stessa cosa non crea un doppione: la lezione conta quante volte è servita.

**I suggerimenti** nella Home li scrive il server guardando i tuoi dati (`orchestrator/suggestion-service.ts`), senza
chiedere nulla a un modello: non costano e non fanno uscire niente.

| Che cosa nota                          | Esempi                                                                                                     | Messo da parte, torna dopo |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------- |
| Ciò che continua ad andare male        | un servizio da ricollegare o che fallisce, un'automazione che non riesce, la stessa correzione             | 7 giorni                   |
| Ciò che è rimasto a metà               | un obiettivo fermo, un progetto che nessuno tocca da due settimane, attività scadute                       | 30 giorni                  |
| Ciò che fai sempre allo stesso modo    | la stessa domanda in giorni diversi, lo stesso promemoria, una conferma sempre data o rifiutata            | 90 giorni                  |
| Ciò che sarebbe utile e ancora non usi | voci naturali, ascolto privato, riepilogo del mattino, Google Calendar, cento ricordi da mettere in ordine | 90 giorni                  |

Un suggerimento propone e basta: apre una pagina, scrive a JARVIS una richiesta che si può leggere, oppure chiede se
cambiare la regola di uno strumento. Le soglie sono in cima al file; una nuova osservazione è un metodo in più e una
riga nell'elenco di `notice`.

## Dati

PostgreSQL contiene tutto ciò che deve durare; Redis solo contatori, codici che durano pochi minuti e
messaggi tra processi, e si può svuotare senza perdere nulla.

| Gruppo             | Tabelle                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| Persone e accessi  | `users`, `user_settings`, `sessions`, `refresh_tokens`, `password_resets`, `second_factors`            |
| Conversazioni      | `conversations`, `messages`, `images`, `agent_runs`, `tool_executions`, `approvals`, `untrusted_items` |
| Lavoro             | `projects`, `todos`, `goals`, `goal_steps`, `automations`, `automation_runs`, `custom_agents`          |
| Giornata           | `appointments`, `notes`                                                                                |
| Computer collegato | `computers`, `computer_tasks`                                                                          |
| Conoscenza         | `memories`, `documents`, `document_chunks`, `searches`, `transactions`, `suggestion_dismissals`        |
| Permessi e servizi | `permission_grants`, `tool_rules`, `integrations`                                                      |
| Voce e telefoni    | `voice_sessions`, `push_devices`, `notifications`, `device_commands`, `siri_commands`                  |
| Gestione           | `jobs`, `usage_daily`, `audit_log`, `reports`, `backups`                                               |

Le migrazioni sono file SQL numerati in `apps/backend/src/database/migrations`; il server applica quelle
mancanti quando parte, un processo alla volta.

### Il server di una persona sola

Senza `DATABASE_URL` il server usa [PGlite](https://pglite.dev), PostgreSQL dentro il processo, con le stesse
migrazioni e i dati in una cartella. Serve allo sviluppo, a `npm start` e a chi tiene JARVIS sul proprio computer: in
produzione è ammesso soltanto con `MAX_ACCOUNTS=1`. Ciò che un vero PostgreSQL fa da sé, qui lo fa
`database/keeper.ts`.

- **Ciò che è salvato è sul disco.** PGlite non aspetta mai il disco: se mancasse la corrente si perderebbero gli
  ultimi minuti, o tutto. `embedded.ts` gli fa aspettare ogni salvataggio. Se il disco non salva più, il processo
  finisce subito e riparte: continuare vorrebbe dire promettere ciò che non è vero.
- **Un processo alla volta.** Il server apre una «porta» che si raggiunge solo dall'interno del computer
  (`packages/shared/src/door.ts`: una named pipe su Windows, un socket altrove). Chi la trova occupata non tocca i
  dati. Le due parti dimostrano di conoscere lo stesso segreto, così nessun altro programma può mettersi in mezzo.
  Per questo, dopo un'interruzione, un lavoro lasciato a metà riparte subito: nessun altro può averlo in mano.
- **Comandi di questo computer.** Dalla porta passano `status`, `stop`, `copy`, `code`, `password` e
  `second-factor-off` (`commands.ts`), per chi amministra il computer e per l'installazione.
- **Una copia al giorno,** fatta mentre JARVIS lavora, con il metodo di PostgreSQL per le copie a caldo. È un archivio
  `.tar.gz` qualsiasi. Vale solo dopo essere stata riaperta e letta fino in fondo, in un thread a parte. Restano
  quelle dell'ultima settimana, poi una a settimana per un mese. Prima di una migrazione se ne fa un'altra.
- **Dati rovinati.** Se il database non si apre, o è sparito, prende il suo posto la copia più recente che si apre, e
  JARVIS lo dice con una notifica. I file di prima restano accanto, con la data nel nome. Un disco pieno o un file
  occupato non sono dati rovinati: in quel caso il server si ferma e dice perché.

## Il cervello

Chi ragiona si sceglie con `AI_PROVIDER`; il resto del server non lo sa.

| Valore   | Chi risponde                                    | Che cosa serve                                           | Che cosa manca                                                      |
| -------- | ----------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------- |
| `openai` | OpenAI, o un servizio compatibile anche in casa | Una chiave, che si paga a consumo                        | Nulla                                                               |
| `claude` | Claude, con il piano di chi usa il server       | Claude Code sullo stesso computer, e **un solo account** | Chiamate in tempo reale e dettatura; la memoria si cerca per parole |
| `demo`   | Nessuno                                         | Nulla                                                    | Risposte finte, dichiarate tali                                     |

### Claude Code dietro il server

Il server avvia il programma di Anthropic così com'è, dove la persona ha fatto l'accesso da sé, e ne usa solo
la testa (`packages/ai-engine/src/claude-code`).

- **Claude riceve solo una conversazione e restituisce solo un testo.** Strumenti, risultati e formati viaggiano lì
  dentro, tra segni casuali che chi scrive un documento o una pagina non può conoscere (`src/claude/model.ts`). Vale
  anche per la versione in una pagina.
- **Non può fare nulla da solo.** Parte senza strumenti, senza le impostazioni personali di chi usa Claude Code, in una
  cartella vuota e con poche variabili d'ambiente: i segreti del server non gli arrivano. Le azioni restano al server,
  con le sue regole e le sue conferme. Per una ricerca sul web parte un altro programma, che riceve solo le parole da
  cercare.
- **Resta aperto tra un passo e l'altro.** Quando chiede uno strumento il programma aspetta fino a tre minuti: riceve
  il solo risultato e continua. Se nel frattempo è stato chiuso, uno nuovo riceve tutto da capo.
- **È già pronto per la domanda dopo.** Un altro programma parte in anticipo e aspetta dieci minuti: la prima parola
  arriva in circa un secondo.
- **Consuma poco.** Le istruzioni restano identiche da un messaggio all'altro, e Claude le rilegge dalla sua memoria
  temporanea. Ora, ricordi e riassunto viaggiano accanto alla domanda (`CHANGING_PART`).
- **Dice che cosa non va.** Accesso scaduto, limite del piano con l'ora in cui riprende, conversazione troppo lunga:
  ogni caso ha la sua frase, e si ritenta solo quando può servire.

## Il computer collegato

`apps/computer` è un programma in un solo file che sta sul PC e lavora ai progetti. Il disegno d'insieme è in
[MARK3.md](MARK3.md#architettura), i confini in [SECURITY.md](SECURITY.md#il-computer-collegato).

- **Il PC chiama il server** e resta collegato (`POST /v1/computer/commands`, SSE): da lì gli arrivano le richieste, e lui
  risponde con normali chiamate `https`. Ogni 25 secondi dice che c'è ancora.
- **Richieste e lavori.** Elencare, leggere, cercare e cambiare un file hanno una risposta subito. Un comando e un
  incarico a Claude Code sono lavori (`computer_tasks`): la loro uscita si legge mentre avviene, hanno una durata massima
  e si possono fermare.
- **Un lavoro lungo non trattiene la conversazione.** In chat lo strumento aspetta 25 secondi, poi JARVIS dice che continua.
  Quando finisce, `task-follow-up.ts` fa riprendere la conversazione con il risultato.
- **Una regola sola per ciò che chiede conferma** (`concernsAbout`, in `packages/permissions`): la usa il server prima di
  mandare un comando e il PC prima di ogni passo di Claude Code (`hook.ts`).
- **Una fotografia prima di ogni lavoro,** in un archivio Git a parte che non tocca quello del progetto
  (`snapshots.ts`). Se i file sono cambiati ancora, l'annullamento si rifiuta: non deve cancellare il lavoro di altri.
- **Regole rilette appena cambiano** (`policy.ts`). Senza il file nulla è permesso.

**L'installazione** (`infrastructure/windows/install.ps1`) è un solo script per il PowerShell che Windows ha già. Mette le
versioni nuove accanto a quelle in uso, ferma tutto, scambia le cartelle e fa ripartire: se il server non risponde entro
tre minuti rimette quelle di prima. Server e programma del PC sono attività pianificate: partono con Windows anche se
nessuno ha fatto l'accesso, e se finiscono ripartono entro un minuto. Lo script e il programma li dà il server stesso
(`/computer/install.ps1`), così un PC può collegarsi anche a un JARVIS che sta altrove.

## JARVIS in una pagina

`apps/page` mette app, server e database in una pagina di claude.ai. Non è una copia ridotta: compila gli
stessi sorgenti e sostituisce solo ciò che un browser non ha.

| Al posto di                           | Nella pagina                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Fastify e la rete                     | L'app chiama `fetch` come sempre; un thread del browser risponde, con le stesse rotte          |
| PostgreSQL                            | PGlite in memoria, che parte da un database già pronto. I file cambiati vanno in IndexedDB     |
| OpenAI                                | Claude, con l'account di chi guarda e il modello che usa lì. Per i titoli basta il più piccolo |
| La cartella della voce naturale       | Un secondo archivio in IndexedDB, che si riempie solo se la persona lo chiede                  |
| Crittografia, thread e zip di Node.js | Librerie equivalenti, in `src/shims`                                                           |

- **Se l'app ha una risposta, i dati sono salvi.** Una pagina si chiude senza preavviso, quindi il server
  risponde solo dopo che il browser ha scritto ciò che è cambiato (lo aspetta al massimo un secondo). Quando il
  browser non riesce più a salvare, la pagina lo dice.
- **Niente consuma da solo.** Le risposte le paga chi guarda: ogni richiesta a Claude nasce da un suo gesto, e
  una non riuscita si ripete solo se lo chiede (`repeatFailures`).
- **Una finestra alla volta.** Due finestre non possono usare insieme gli stessi dati: li ha l'ultima aperta
  (`src/page/turn.ts`). Quella di prima salva, tace e offre «Usa qui»; se non risponde, perché l'iPhone l'ha
  addormentata, il posto le viene tolto in meno di un secondo. Una finestra aperta dietro alle altre aspetta di essere
  guardata. Chi ha perso il posto non può più scrivere, neanche se non lo sa ancora: accanto ai dati c'è di quale
  finestra sono, e ogni scrittura lo rilegge nella stessa transazione (`src/server/disk.ts`).
- **Un nome dopo l'indirizzo.** Di un indirizzo di claude.ai alla pagina arriva soltanto il nome dopo `#`: `#parla` apre
  la conversazione a voce, anche se la pagina è già aperta (`src/page/address.ts`). Un nome non può fare altro: né
  scrivere un messaggio né farlo partire. Dove si trova, la pagina non può saperlo: glielo dice chi la costruisce
  (`JARVIS_PAGE_ADDRESS`), e se non lo sa «Ehi Siri» non compare. «Chiedi a JARVIS» non compare mai: dietro la pagina
  non c'è un server a cui un telefono possa rivolgersi.
- **La pagina dice due cose all'app** (`services/host.web.ts`): `jarvis:talk`, apri la conversazione a voce, e
  `jarvis:quiet`, smetti di parlare e di ascoltare.
- **Ciò che manca non si vede.** Con `standalone` server e app rinunciano a voce in tempo reale, notifiche a
  pagina chiusa, servizi collegati, lettura di indirizzi web, webhook e obiettivi programmati. La prima pagina
  dichiara le mancanze principali. L'account nasce scrivendo un nome, senza email né password.

## Agenti

| Agente (`id`)             | Di che cosa si occupa                                                      |
| ------------------------- | -------------------------------------------------------------------------- |
| Personal (`personal`)     | Conversazione, agenda, promemoria, note, email, casa; unisce i risultati   |
| Research (`research`)     | Ricerche sul web con le fonti, confronti di prezzi, ricerche già fatte     |
| Coding (`coding`)         | Codice, soluzioni tecniche, JavaScript in un ambiente isolato              |
| Finance (`finance`)       | Entrate e uscite, budget, rate, interessi, cambi                           |
| Planning (`planning`)     | Progetti, attività, scadenze, giornate da organizzare                      |
| Documents (`documents`)   | Documenti caricati e file di Drive: cercare, leggere, riassumere, scrivere |
| Data Analysis (`data`)    | Conti su tabelle, CSV ed Excel: totali, medie, andamenti, grafici          |
| Memory (`memory`)         | Ciò che JARVIS ricorda: ritrovare, correggere, unire, dimenticare          |
| Smart Home (`smart_home`) | Dispositivi collegati a Home Assistant                                     |
| Computer (`computer`)     | Progetti, file, comandi e Claude Code sul PC collegato                     |
| Security (`security`)     | Accessi, permessi, attività recenti, link sospetti                         |

Ogni persona può crearne altri dall'app (fino a 20), con le proprie istruzioni e gli strumenti che vuole.

## Come si estende

**Un agente.** Aggiungi una definizione in `apps/backend/src/agents/builtin.ts`: nome, descrizione in ogni
lingua (chi pianifica legge quella italiana per scegliere), istruzioni, strumenti, passi massimi.
Orchestratore, app e permessi leggono quell'elenco. Se nomina uno strumento che non esiste, il server non
parte.

**Uno strumento.** Scrivilo con `tool()` e aggiungilo all'elenco in `apps/backend/src/tools/index.ts`:

```ts
tool({
  name: 'project_create',
  title: { it: 'Crea un progetto', en: 'Create a project' },
  description: 'Crea un progetto che raggruppa attività, conversazioni, documenti e ricordi.',
  input: z.object({
    name: z.string().min(1).max(120),
    description: z.string().max(2_000).default(''),
  }),
  risk: 'write_internal',
  summarize: ({ name }, locale) =>
    say(locale, `Creare il progetto "${name}"`, `Create the project "${name}"`),
  execute: async (input, { services, userId, tainted }) => {
    const project = await services.work.createProject(userId, input);
    if (tainted) await services.provenance.mark(userId, project.id);
    return { content: { id: project.id, name: project.name } };
  },
});
```

`risk` decide quando chiedere conferma e `summarize` è la frase che l'utente legge prima di confermare.
Aggiungi `scopes` se serve un permesso, `provider` se serve un servizio collegato, `untrustedOutput: true`
se il risultato contiene testo scritto da altri. Chi salva un testo segna con `provenance` se nasce da un
contesto non fidato: chi lo rileggerà domani lo tratterà allo stesso modo. Le prove con argomenti ostili
(`hostile-tools.test.ts`) includono da sole ogni strumento dell'elenco.

**Un servizio collegato.** Aggiungi il nome a `IntegrationProvider` e i suoi permessi a `ScopeSchema`
(`packages/types`), i testi dei permessi in `packages/permissions/src/scopes.ts` e il collegamento in
`apps/backend/src/tools/integrations`. TypeScript segnala ogni punto ancora da completare.

**Una lingua.** Aggiungi il codice a `LocaleSchema` e una copia di `apps/mobile/src/i18n/it.ts` tradotta:
finché manca un testo, l'app non compila. Ciò che il server scrive a una persona (notifiche, email, riepiloghi
degli strumenti, esito degli obiettivi) nasce da `say` ed `explain` in `apps/backend/src/core/language.ts`:
aggiungi lì la nuova lingua, e TypeScript indica ogni testo da tradurre.

**Un altro fornitore di intelligenza artificiale.** Le interfacce sono in `packages/ai-engine/src/model.ts`
(`ChatModel`, `EmbeddingModel`, `RealtimeProvider`, `SpeechProvider`, `WebSearchProvider`); il resto del
codice conosce solo quelle e chiede un livello (`smart` o `fast`), mai un modello. Si collega in
`createAi` (`apps/backend/src/container.ts`). Un servizio compatibile con OpenAI si usa già con
`OPENAI_BASE_URL`. In entrambi i casi aggiorna il nome che compare nel consenso (`useAiName`, in
`apps/mobile/src/services/capabilities.ts`).

## Decisioni

| Scelta                                       | Perché                                                                                      |
| -------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Coda dei lavori in PostgreSQL, non in Redis  | Il lavoro nasce nella stessa transazione dei dati: non può perdersi né restare senza dati   |
| Permessi decisi dal codice, non dal modello  | Un modello si può convincere, una regola no                                                 |
| SSE invece di WebSocket                      | È una normale risposta `https`: bastano le difese e gli intermediari che ci sono già        |
| Strumenti della voce eseguiti dal server     | Stesse regole, stesso registro e nessuna credenziale sul telefono                           |
| Ricerca per significato e per parole insieme | La prima trova i concetti, la seconda nomi e codici; se il modello cambia, la seconda basta |
| Documenti e JavaScript in thread separati    | Un file fatto apposta per bloccare o riempire la memoria ferma il suo thread, non il server |
| Versione web servita dal server stesso       | Un solo indirizzo, nessuna configurazione, si prova da iPhone senza installare nulla        |
| Versione in una pagina con gli stessi file   | Si prova in pochi secondi, e ogni correzione vale anche per lei                             |
| Modalità demo dichiarata                     | Si prova tutto senza chiave e nessuno la scambia per intelligenza artificiale               |
| Database incorporato per una persona sola    | JARVIS sta sul PC di chi lo usa senza installare e tenere aggiornato PostgreSQL             |
| Un account di Windows per i lavori sul PC    | Claude Code su Windows non ha un recinto suo; i permessi dei file li fa rispettare Windows  |
| Attività pianificate, non servizi di Windows | Node.js non sa fare il servizio, e un programma in mezzo sarebbe un altro da aggiornare     |

## Che cosa iOS e Android non permettono

JARVIS non finge di poterlo fare:

- **Ascoltare in sottofondo.** Non esiste una parola di attivazione: si parla con l'app aperta, e la
  chiamata finisce quando la si lascia.
- **Usare calendario e contatti del telefono ad app chiusa.** Il server manda una notifica e aspetta che
  l'app venga aperta. Google Calendar e Contatti Google funzionano invece sempre.
- **Lavorare sul telefono in sottofondo a orari precisi.** L'aggiornamento periodico lo decide il sistema.
  Obiettivi e automazioni girano perciò sul server.
- **Promemoria al minuto esatto su Android 14 e successivi** richiedono un permesso che si concede dalle
  impostazioni: l'app lo spiega e lo apre. Senza, il promemoria può arrivare in ritardo.
- **Leggere altre app, inviare SMS o messaggi WhatsApp, cambiare le impostazioni del telefono.**
- **Nel browser** non ci sono contatti e calendario del telefono. Notifiche e microfono funzionano solo su
  indirizzi `https` (il microfono anche sul computer stesso). Su iPhone le notifiche arrivano solo a JARVIS
  aggiunto alla schermata Home, da iOS 16.4.
