# JARVIS MARK 3

Da assistente che risponde ad assistente che lavora: sull'iPhone, nella voce e sul PC. Questo documento dice da
dove si parte, che cosa manca, con quali tecnologie e in quale ordine. Lo stato di ogni funzione resta in
[TASKS.md](TASKS.md), le regole di sicurezza in [SECURITY.md](SECURITY.md).

## Audit

Fatto il 28 dicembre 2026 leggendo il ramo `claude/fervent-johnson-sb79s5`. Su `main` c'è soltanto un titolo:
chi guarda quel ramo vede un progetto vuoto.

| Che cosa          | Com'è                                                                                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------- |
| Linguaggi         | TypeScript ovunque, `strict` e senza `any`; SQL per le migrazioni; qualche script per Docker                |
| App               | Expo SDK 58, React Native 0.88, React 19: iPhone, Android e browser dagli stessi file                       |
| Server            | Node.js 22, Fastify 5, code e dati in PostgreSQL 17 con pgvector (o PGlite, incorporato), Redis facoltativo |
| Dimensioni        | Circa 39.000 righe di codice e 18.000 di prove; 8 agenti, 47 strumenti, una settantina di richieste API     |
| Prove             | Circa 1.570, eseguite a ogni invio: server, app, browser, sicurezza, carico, installazione                  |
| Debolezza         | Mai provato con un iPhone vero né con un modello vero dal server: servono telefono e credenziali            |
| Che cosa si tiene | Tutto. L'architettura regge le richieste nuove: si aggiungono moduli, non si riscrive                       |

### Le dodici richieste, una per una

| Richiesta                 | C'è già                                                                                                   | Manca                                                                                                                           |
| ------------------------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 2. Cervello               | Piani a più passi, scelta degli strumenti, verifica dei risultati, memoria breve e lunga                  | Usare Claude o un modello locale dal server; dire apertamente se una richiesta è domanda, ricerca, comando o lavoro a più passi |
| 3. Voce                   | Chiamata in tempo reale con interruzione, turni e viva voce (con una chiave OpenAI)                       | Conversazione a voce senza OpenAI; personalità e tono; comandi rapidi di iOS                                                    |
| 4. Ricerca                | Ricerca web con le fonti, lettura di pagine, PDF e Word                                                   | Immagini e file allegati in chat, confronto di prezzi, giudizio sulle fonti, archivio delle ricerche                            |
| 5. Programmatore          | Solo un interprete JavaScript isolato                                                                     | **Tutto il collegamento con il PC**: è la lacuna più grande                                                                     |
| 6. Assistente             | Promemoria, calendario, attività, scadenze, notifiche                                                     | Agenda del giorno e della settimana, riepilogo del mattino, note vocali, sveglie                                                |
| 7. Agenti                 | Personal, Research, Coding, Finance, Planning, Documents, Smart Home, Security, più quelli creati da te   | Computer, Memory, Data Analysis                                                                                                 |
| 8. Interfaccia            | Tema scuro, nucleo animato che segue la voce, schermo intero durante le chiamate                          | Aspetto olografico, pannello delle attività in corso, plancia dei progetti                                                      |
| 9. Sicurezza              | Accessi, sessioni revocabili, cifratura, permessi per ogni strumento, registro, conferme                  | Accesso cifrato al PC con Tailscale, gettoni per ogni computer, fermata immediata di tutto, secondo fattore                     |
| 10. Miglioramento         | Preferenze e progetti ricordati, ripresa del lavoro interrotto                                            | Imparare dalle correzioni, riconoscere errori ricorrenti, proporre miglioramenti                                                |
| 11–12. Tecnologie, metodo | Quasi tutto è open source; a pagamento solo il modello AI, sostituibile con uno locale compatibile OpenAI | Voce e ricerca senza servizi a pagamento; una guida unica per iPhone + PC                                                       |

## Architettura

Il centro resta il server; si aggiunge un programma che lavora sul PC con un account Windows tutto suo.

```mermaid
flowchart LR
  subgraph iphone["iPhone"]
    app["App JARVIS"]
  end
  subgraph tailnet["Rete cifrata Tailscale"]
    https["https://pc.nome.ts.net"]
  end
  subgraph pc["MSI con Windows 11"]
    server["Server JARVIS<br/>account LOCAL SERVICE"]
    dati[("Dati e memoria<br/>solo del server")]
    subgraph recinto["Account Windows «jarvis»"]
      link["JARVIS Computer<br/>apps/computer"]
      claude["Claude Code"]
      shell["PowerShell, Git,<br/>prove e compilazione"]
    end
    cartelle["Cartelle autorizzate"]
  end
  app --> https --> server
  server --- dati
  link -- "esce verso il server,<br/>gettone revocabile" --> server
  link --> claude --> cartelle
  link --> shell --> cartelle
```

- **Il PC chiama, nessuno chiama il PC.** JARVIS Computer apre lui il collegamento verso il server e riceve i
  lavori da lì: nessuna porta aperta, e funziona anche se il server sta altrove.
- **Due account, due mondi.** Il server custodisce dati e chiavi con un account che non esegue mai comandi
  scritti da un modello. Quelli girano come `jarvis`, che non può leggere né i dati del server né i tuoi file.
- **La regola sta sul PC.** Cartelle, operazioni e limiti sono in un file che né il server né `jarvis` possono
  modificare: anche con il server compromesso, il PC non concede di più.
- **Un lavoro è una cosa vera.** Ha un nome, un'uscita che si legge mentre avviene, un inizio, una fine e un
  pulsante per fermarlo. Se dura, la conversazione continua e il risultato arriva da solo.

## Tecnologie scelte

Confrontate per qualità, compatibilità, prestazioni e costo. In grassetto quella scelta.

| Per                     | Alternative                                                     | Perché                                                                                                                                                                                                                                                                         |
| ----------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Programmare             | **Claude Code**, agenti scritti da noi, Aider                   | È già tuo, legge, scrive, prova e corregge da solo; `claude -p` si comanda da un programma e riprende le sessioni. Rifarlo darebbe meno a più costo                                                                                                                            |
| Isolare                 | **Account Windows dedicato**, WSL 2, macchina virtuale, Docker  | Claude Code non ha un recinto proprio su Windows. L'account usa i permessi NTFS, vede gli strumenti di Windows e non consuma memoria. Una macchina virtuale isola di più ma non compila per Windows                                                                            |
| Raggiungere il PC       | **Tailscale Serve**, Cloudflare Tunnel, porta aperta            | Cifrato da un capo all'altro, `https` vero (che serve per microfono e notifiche), nulla esposto a Internet, gratuito per uso personale                                                                                                                                         |
| Collegare PC e server   | **SSE + POST**, WebSocket, SSH                                  | Sono gli stessi mezzi dell'app: stesse difese, stesso contratto tipizzato                                                                                                                                                                                                      |
| Cervello                | **Claude con il tuo piano, OpenAI, o un modello locale**        | Si sceglie con una riga. Claude non costa nulla in più a chi ha già un piano; un modello locale (Ollama) non fa uscire i dati ma ragiona meno e chiede una scheda video                                                                                                        |
| Voce in tempo reale     | **OpenAI Realtime**, altri servizi a consumo                    | La più naturale: il modello sente il tono e si lascia interrompere. A consumo                                                                                                                                                                                                  |
| Parlare senza spese     | **Supertonic 3 sul posto**, voce del telefono, Kokoro, Piper    | Voci naturali con lo stesso motore su iPhone e PC, senza scheda video, che si possono mescolare per farne una nuova. Kokoro è più pesante e in italiano ha un solo uomo; la voce italiana migliore di Piper vieta gli usi commerciali                                          |
| Ascoltare senza spese   | **Parakeet v3 sul PC**, **riconoscimento del browser**, Whisper | Sul PC la voce non va da nessuno, e JARVIS sente anche dall'icona nella schermata Home, dove quello di Safari non funziona. Senza un PC resta quello del browser. Whisper parla come OpenAI: chi ha una scheda video lo collega con un indirizzo                               |
| Siri e tasto Azione     | **Due comandi rapidi**, App Intents                             | Uno apre JARVIS sulla conversazione; l'altro gli fa una domanda e legge la risposta senza aprirlo. Funzionano anche senza installare l'app: li prepara la persona una volta sola. App Intents (`expo-app-intents`) dà a Siri una frase pronta, ma soltanto nell'app installata |
| Database, code, ricerca | **PostgreSQL + pgvector**                                       | Ci sono già e reggono: nessun motivo per cambiarli                                                                                                                                                                                                                             |

### La voce di JARVIS

Ha il carattere di quella del film, non la voce dell'attore: imitare una persona vera senza il suo consenso non è una
scelta tecnica. È una voce nuova, fatta mescolando quelle di Supertonic 3 e scelta misurando:

| Che cosa                                         | La voce di prima |              La voce di JARVIS |
| ------------------------------------------------ | ---------------: | -----------------------------: |
| Altezza media                                    |           100 Hz |                          94 Hz |
| Gruppi di vocali al secondo                      |              6,4 |                            5,4 |
| Parole che un riconoscitore sbaglia, su 22 frasi |            4,7 % |                          1,9 % |
| Qualità del suono da 1 a 5 (DNSMOS)              |              3,8 | 3,8 al naturale, 3,7 con l'eco |

### Le orecchie di JARVIS

Tre modelli liberi, provati sulle stesse registrazioni di persone vere che leggono frasi in italiano
([FLEURS](https://huggingface.co/datasets/google/fleurs)), su un computer con 4 processori e senza scheda video:

| Modello                                              | Da scaricare | Parole sbagliate |
| ---------------------------------------------------- | -----------: | ---------------: |
| **Parakeet TDT 0.6B v3**, 60 registrazioni           |       488 MB |            2,1 % |
| FastConformer multilingue (CTC), 200 registrazioni   |       102 MB |            8,8 % |
| FastConformer multilingue (RNN-T), 200 registrazioni |       107 MB |            9,1 % |

Con un ascolto quattro volte più preciso, quasi mezzo gigabyte da scaricare una volta sola è un buon cambio. Dentro
JARVIS, dal microfono alla risposta, il risultato è lo stesso: i tempi e i limiti sono in
[TESTING.md](TESTING.md#lascolto-privato).

### Il piano Claude e le sue regole

JARVIS avvia il programma ufficiale di Claude Code, non modificato, con l'accesso che fai tu e che resta sul PC:
JARVIS non legge, non copia e non riceve mai quelle credenziali. Le
[condizioni di Anthropic](https://code.claude.com/docs/en/legal-and-compliance) ammettono l'uso ordinario di
Claude Code con il proprio piano e vietano di offrirlo ad altri. Perciò il cervello Claude si accende soltanto su un
server con **un solo account**, il tuo. Per dare JARVIS ad altre persone serve una chiave API.

### Vedere e usare lo schermo del PC

Sei progetti liberi fanno lavorare un'intelligenza artificiale con mouse e tastiera, guardando lo schermo.
Esaminati il 28 dicembre 2026 leggendo le loro pagine e le note di sicurezza, senza installarli né leggerne il
codice.

| Progetto                                                | Licenza          | Su Windows                 | In breve                                                                                                    |
| ------------------------------------------------------- | ---------------- | -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| [Freefall](https://github.com/walidboulanouar/freefall) | MIT              | Anteprima, non firmata     | Nato per Mac; qualsiasi modello, anche locale; chiede prima di ciò che non si annulla                       |
| [OpenSky](https://github.com/saadkamal/opensky)         | MIT              | Sì, firmato                | Può funzionare senza rete con modelli piccoli; chiede prima di inviare, comprare, cancellare                |
| [DeskDive](https://github.com/lymvista/DeskDive)        | MIT o Apache 2.0 | Sì, non ancora firmato     | Leggero, si comanda da altri programmi (MCP), si ferma se tocchi il mouse; la conferma vuole un clic sul PC |
| [localdive](https://github.com/EschatiaLabs/localdive)  | Apache 2.0       | Con Python                 | Tutto in locale; tratta il testo dello schermo come non fidato                                              |
| [iCode Dive](https://github.com/icodehq/icode-dive)     | Apache 2.0       | Sì, non firmato            | Passa i compiti a dodici programmatori, Claude Code compreso; di serie usa un modello in rete               |
| [OpenSkydive](https://github.com/wr-web/openskydive)    | Apache 2.0       | Anteprima per sviluppatori | Esperimento ancora sottile                                                                                  |

**Decisione:** nessuno sostituisce JARVIS Computer. Lavorano nella tua sessione di Windows, con i tuoi file e i tuoi
account aperti: il contrario dell'isolamento chiesto. Per programmare, inoltre, lo schermo non serve. Possono
diventare gli «occhi e mani» di JARVIS in un modulo a parte (tappa 12): spento finché non lo scegli, avviato a
mano, sempre visibile, con la conferma sul telefono, che si ferma appena tocchi mouse o tastiera, non legge mai i
campi con una password e non prende mai per un ordine ciò che legge sullo schermo. Il più adatto oggi è DeskDive,
se accetterà la conferma dal telefono; l'alternativa è l'automazione di Windows (UI Automation) scritta da noi.

## Che cosa iOS permette davvero

| Desiderio                             | Risposta                                                                                                                                                   |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Parlare senza tenere premuto          | Sì: si apre la conversazione una volta, poi turni e pause si riconoscono da soli                                                                           |
| Viva voce                             | Sì, con la cancellazione dell'eco del telefono                                                                                                             |
| Ascolto permanente ad app chiusa      | **No.** iOS non lo concede a nessuna app. JARVIS non finge: serve un gesto, o Siri                                                                         |
| Avvio con la voce o con un tasto      | Sì, con un comando rapido: «Ehi Siri, parla con JARVIS», tasto Azione, due colpetti sul retro. In Safari serve un tocco                                    |
| Domanda e risposta senza aprirlo      | Sì, se JARVIS ha un server: «Ehi Siri, chiedi a JARVIS», anche a telefono bloccato. La voce è quella dell'iPhone, e se serve tempo la risposta arriva dopo |
| Promemoria detti a voce               | Sì con JARVIS aperto e lo schermo acceso. Altrimenti iOS lascia suonare una notifica, non parlare                                                          |
| Sveglia vera, che suona in silenzioso | Solo con AlarmKit, da iOS 26 e nell'app installata. Altrimenti è una notifica, e l'app lo dice                                                             |
| Nella versione web sulla Home         | Microfono e notifiche sì, con `https`. Il riconoscimento di Safari lì non funziona: la voce la capisce il tuo PC                                           |
| Nella pagina di claude.ai             | Sì in Safari, dopo il permesso di claude.ai. Dentro l'app di Claude il microfono non è concesso: si detta da tastiera                                      |

## Tappe

In ordine di valore. Ognuna finisce con prove, documenti e un invio.

| #   | Tappa                                     | Che cosa si potrà fare                                                                                                                                     | Stato         |
| --- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| 1   | Audit, architettura, tecnologie           | Questo documento                                                                                                                                           | Completata    |
| 2   | Collegamento con il PC e programmatore    | «Correggi questo errore», «crea un'applicazione»: con Claude Code, PowerShell, Git, prove, e un tasto per fermare tutto                                    | Da verificare |
| 3   | Server sul PC, Tailscale, cervello Claude | JARVIS intero dall'iPhone, ovunque, senza chiavi a pagamento, con un'installazione guidata. Manca un PC di casa                                            | Da verificare |
| 4   | Agenti e intenzioni                       | Computer, Memory e Data Analysis; agenti che si consultano; JARVIS dice come intende una richiesta; grafici                                                | Completata    |
| 5   | Voce                                      | A mani libere con qualsiasi cervello, voce naturale, ascolto privato, «Ehi Siri» per aprirlo e per chiedergli. Manca la frase per Siri già pronta nell'app | In corso      |
| 6   | Assistente quotidiano                     | Agenda e impegni, «organizzami la giornata», riepilogo del mattino, promemoria detti a voce, note; mancano le sveglie                                      | In corso      |
| 7   | Ricerca e allegati                        | Foto e file nei messaggi, prezzi a confronto, fonti valutate, archivio delle ricerche, risposte salvate                                                    | Completata    |
| 8   | Miglioramento                             | Correggere una risposta, lezioni che restano, suggerimenti su errori e lavori a metà, obiettivi e progetti da riprendere                                   | Completata    |
| 9   | Interfaccia MARK 3                        | Plancia olografica, attività in corso, progetti, voce a tutto schermo                                                                                      | Completata    |
| 10  | Security Gateway                          | Una pagina sola per fermare, revocare e controllare; blocco immediato, anche a voce; secondo fattore                                                       | Completata    |
| 11  | Verifica finale                           | Prove intere, pagina e file per iPhone aggiornati                                                                                                          | Da iniziare   |
| 12  | Schermo del PC                            | JARVIS guarda lo schermo e usa mouse e tastiera, solo quando lo accendi tu                                                                                 | Da iniziare   |
