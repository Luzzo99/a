# Sicurezza e dati personali

JARVIS legge email, documenti e pagine scritte da altri e può agire al posto di chi lo usa. La sicurezza
parte da qui: **il modello può sbagliare o essere ingannato, quindi le decisioni importanti le prende il
codice e quelle irreversibili le prende la persona.**

## Minacce e difese

| Che cosa può succedere                                                      | Che cosa lo impedisce                                                                                                                                  |
| --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Un'email o una pagina dà ordini a JARVIS (prompt injection)                 | Testo di terzi delimitato e analizzato; dopo averlo letto, ogni azione verso l'esterno chiede conferma                                                 |
| Il modello manda dati personali fuori, per esempio dentro un link           | Un indirizzo che il modello ha composto da solo dopo aver letto testi di terzi chiede conferma                                                         |
| Un'azione viene eseguita due volte o con dati diversi da quelli visti       | La conferma vale per quella azione con quei dati; ogni azione viene prenotata prima di partire e mai ripetuta                                          |
| Qualcuno prova molte password                                               | Limiti per account, per indirizzo e per la coppia dei due; scrypt; stessa risposta e stesso tempo se l'account non esiste                              |
| Qualcuno scopre la password                                                 | Con il secondo fattore serve anche un codice del telefono; dopo tre codici sbagliati arriva una notifica                                               |
| Un gettone di accesso viene rubato                                          | Dura 15 minuti; quello di rinnovo cambia a ogni uso e, se ne ricompare uno vecchio, la sessione si chiude                                              |
| JARVIS fa ciò che non vuoi, o lo sta usando qualcun altro                   | Un tocco lo blocca: si ferma tutto, e non può più agire finché non riscrivi la password                                                                |
| Qualcuno parla a Siri dal tuo iPhone bloccato, o ha l'indirizzo del comando | Sente solo la tua giornata e può aggiungerci qualcosa, che resta segnato come testo di altri; il resto JARVIS non lo dice, o aspetta un tocco nell'app |
| Il database viene copiato                                                   | Credenziali dei servizi cifrate (AES-256-GCM) con una chiave che non sta nel database; password e gettoni solo come impronte                           |
| Il server viene usato per raggiungere la rete interna (SSRF)                | Indirizzi privati e riservati rifiutati al momento del collegamento e a ogni reindirizzamento                                                          |
| Un progetto o una pagina ingannano chi programma sul PC                     | Lavora con un account Windows che vede solo le cartelle scelte; cancellare, inviare e pubblicare chiedono conferma                                     |
| Il server viene compromesso e dà ordini al PC                               | Le regole stanno in un file del PC che il server non può cambiare; il collegamento si revoca dall'app                                                  |
| Un file o un programma fatto apposta blocca il server                       | Documenti e JavaScript girano in thread separati, con memoria e tempo limitati                                                                         |
| Qualcuno consuma tutto il credito OpenAI                                    | Limite giornaliero di token e di voce per persona, numero massimo di account                                                                           |
| Un messaggio contiene codice per il browser (XSS)                           | HTML e immagini delle risposte non vengono mai interpretati; la versione web esegue solo i propri file (CSP)                                           |
| Una libreria viene compromessa                                              | Versioni bloccate, nessuna versione pubblicata da meno di 24 ore, script di installazione disattivati, controllo a ogni invio                          |

## Accessi

- **Password:** da 10 a 128 caratteri, le più comuni sono rifiutate. Si conserva solo l'impronta (scrypt,
  128 MiB per tentativo).
- **Secondo fattore,** se lo attivi: dopo la password serve il codice che l'app Password dell'iPhone, o un'altra app
  dello stesso tipo, cambia ogni trenta secondi (TOTP, RFC 6238). Ogni codice vale una volta sola. La chiave che li
  genera è cifrata nel database.
- **Codici di recupero:** dieci, mostrati una volta. Ognuno vale una volta al posto del telefono, e il server ne
  conserva solo l'impronta.
- **Sessioni:** gettone di accesso di 15 minuti e gettone di rinnovo che cambia a ogni uso. Un dispositivo fermo da 60
  giorni deve accedere di nuovo; in Altro → Sicurezza puoi scegliere 7 o 30, e vale subito anche per quelli già
  collegati. Se il gettone vecchio ricompare quando il successivo è già stato usato, la sessione viene chiusa perché
  qualcuno lo ha copiato (30 secondi di tolleranza per due pagine aperte insieme). Se invece il successivo
  non l'ha mai mostrato nessuno, la risposta che lo portava si è persa: il telefono rinnova di nuovo con
  quello che ha, e il gettone perso viene annullato.
- **Dispositivi:** l'elenco è in Altro → Sicurezza, con la possibilità di disconnetterne uno o tutti gli
  altri. L'effetto è immediato, anche sui collegamenti già aperti. Cambiare o reimpostare la password
  chiude tutte le altre sessioni.
- **Comando di Siri:** «Chiedi a JARVIS» entra con una chiave di 256 bit che sta nel suo indirizzo. Se ne ha una sola,
  mostrata una volta e conservata come impronta: crearne un'altra spegne quella di prima. Apre soltanto quella porta, non
  il resto dell'API. Alla prima parola che arriva ricevi una notifica. Smette di valere quando la scolleghi, quando si
  chiude la sessione del dispositivo che l'ha creata (anche perché hai cambiato la password da un altro, o l'hai
  reimpostata), e se resta ferma quanto può restarlo un dispositivo: con lei si spegne «Può dire tutto ciò che sa».
- **Password dimenticata:** collegamento valido 30 minuti e una volta sola. La risposta è la stessa anche
  se l'indirizzo non è registrato. Il secondo fattore resta attivo: chi legge la tua posta non entra.
- **Azioni delicate:** cambiare la password, sbloccare JARVIS, attivare il secondo fattore ed eliminare l'account
  richiedono di nuovo la password; per spegnere il secondo fattore o rifare i codici di recupero serve anche un codice.
  L'app può chiedere anche Face ID o l'impronta prima di approvare un'azione.

**Senza telefono né codici di recupero** il secondo fattore lo può spegnere solo chi ha il server: sul PC con «Gestisci
JARVIS» → «Spegni il secondo fattore» (o `jarvis-server second-factor-off`), altrove con una riga nel database:

```sql
delete from second_factors where user_id = (select id from users where email = 'tu@example.com');
```

## Una pagina per controllare tutto

**Altro → Sicurezza** dice chi può entrare, che cosa può fare JARVIS e che cosa è successo. In cima mette ciò che è da
sistemare: una password che qualcuno conosce, molti accessi sbagliati, il secondo fattore spento, i codici di recupero
che finiscono, le conferme senza volto o impronta, i dispositivi fermi da un mese. «Come siamo messi con la sicurezza?»
funziona anche in chat.

**Blocca JARVIS** è lì e in Attività, e basta anche dirglielo: «JARVIS, bloccati».

- Si ferma ciò che è in corso: risposte, obiettivi, lavori sul computer, conferme in attesa.
- Da quel momento parla e legge ciò che ha già. Non cerca, non scrive, non avvia nulla, nemmeno da un'automazione. A
  togliergli gli strumenti è il codice, a ogni chiamata, qualunque cosa scriva il modello.
- Con Siri dice soltanto che è bloccato.
- Promemoria e riepiloghi suonano lo stesso, e tu continui a usare l'app.
- Per sbloccarlo serve la password. Nessuno strumento può farlo: né JARVIS, né un testo che legge.

«Ferma tutto», invece, interrompe soltanto ciò che è in corso.

## Segreti

Le chiavi di OpenAI, Google, Apple e Firebase stanno **solo sul server**, nelle variabili d'ambiente. L'app
non ne contiene nessuna e non può ottenerle. Per parlare con OpenAI durante una chiamata il telefono riceve
un gettone di JARVIS valido 60 secondi e una volta sola.

Le credenziali dei servizi collegati e gli indirizzi delle notifiche push sono cifrati nel database. Ogni
valore è legato alla persona e allo scopo: copiato altrove non si apre.

Una notifica per un browser è cifrata per quel browser: il servizio che la consegna non può leggerla. Il
server accetta solo indirizzi dei servizi di Apple, Google, Mozilla e Microsoft, altrimenti chiunque potrebbe
fargli mandare richieste altrove. La chiave con cui si presenta è ricavata da `JWT_SECRET`.

**Cambiare la chiave di cifratura.** Metti la nuova davanti e lascia la vecchia:
`ENCRYPTION_KEYS=k2:NUOVA,k1:VECCHIA`. I valori nuovi usano `k2`. Google e notifiche si ricifrano da soli
con l'uso; Home Assistant e le API personalizzate quando li ricolleghi. Togli `k1` solo quando queste
righe danno zero:

```sql
select count(*) from integrations where credentials like 'v1.k1.%';
select count(*) from push_devices where token like 'v1.k1.%';
```

**Disconnettere tutti.** Cambiare `JWT_SECRET` annulla i gettoni di accesso in circolazione, ma le app ne
chiedono subito di nuovi. Le notifiche nei browser si interrompono finché ognuno non riapre JARVIS. Per
obbligare tutti ad accedere di nuovo, e spegnere i comandi di Siri, che entrano con una chiave loro:

```sql
update sessions set revoked_at = now() where revoked_at is null;
update siri_commands set key_hash = null, tells_all = false;
```

`pnpm security:secrets` cerca chiavi e password in tutti i file salvati nel repository.

**Sul computer di chi lo usa.** I comandi locali del server (`status`, `password`, `code`…) passano da una porta che si
apre solo da dentro il computer, per chi lo amministra e per l'account che lo fa girare. Chi bussa e chi risponde
dimostrano di conoscere `JWT_SECRET` senza mai dirlo. Chi può leggere quel file può già tutto: è il computer a
custodirlo. Le copie dei dati si leggono come il database, quindi vanno tenute dove solo tu puoi entrare.

## Permessi e conferme

Ogni strumento dichiara il suo rischio. La regola è in `packages/permissions/src/policy.ts` e non dipende
mai da ciò che scrive il modello.

| Rischio                                                    | Manuale | Assistita | Autonoma controllata |
| ---------------------------------------------------------- | ------- | --------- | -------------------- |
| Legge dati già in JARVIS                                   | parte   | parte     | parte                |
| Legge da un servizio o dal web                             | chiede  | parte     | parte                |
| Modifica dati in JARVIS (attività, impegni, note)          | chiede  | parte     | parte                |
| Modifica qualcosa fuori, rimediabile (un evento, una luce) | chiede  | chiede    | parte                |
| Sensibile                                                  | chiede  | chiede    | **chiede**           |

Sono sensibili: inviare email, invitare persone a un evento, eliminare eventi e ricordi, comandare
serrature, allarmi, tapparelle, scene e script di casa, modificare dati attraverso un'API, disconnettere un
dispositivo. **Nessuna impostazione le fa partire senza conferma.**

Prima della modalità vengono, in ordine: con JARVIS bloccato partono solo gli strumenti che leggono dati già in JARVIS;
uno strumento vietato dall'utente non parte mai; un servizio non collegato neppure; ciò che ferma JARVIS parte senza
chiedere; un permesso mai concesso si chiede la prima volta; dopo aver letto testi di terzi chiedono conferma le azioni
verso l'esterno, quelle che lasciano istruzioni per il futuro (ricordi, automazioni, obiettivi) e gli indirizzi composti
dal modello. «Non chiedere più» compare solo dove la regola lo rispetterebbe.

**Con «Ehi Siri, chiedi a JARVIS»** nessuno sa chi sta parlando: l'iPhone può essere bloccato, e in mano a un altro. La
stessa politica lo sa, e decide così:

| Che cosa                                                                                                                                  | Con Siri                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| Leggere agenda, attività, automazioni e stato della casa; cercare sul web; fare conti                                                     | come nell'app: lo dicono permessi e modalità               |
| Aggiungere un impegno, un'attività, una nota, un promemoria, una spesa; spostare un impegno; completare o rimandare un'attività; una luce | come nell'app: lo dicono permessi e modalità               |
| Fermare ciò che sta facendo, o bloccarlo                                                                                                  | subito, come nell'app: a sbloccarlo è solo la tua password |
| Dire le note, anche quelle accanto a un impegno, email, contatti, file, documenti, spese, ricordi, altre conversazioni, PC collegato      | mai, finché non accendi «Può dire tutto ciò che sa»        |
| Tutto il resto che modifica, elimina o invia                                                                                              | chiede sempre conferma, con un tocco nell'app              |

I primi due gruppi sono un elenco (`forAnyone`), che per alcuni strumenti guarda anche che cosa si chiede di cambiare: uno
strumento nuovo ne resta fuori finché qualcuno non ce lo mette. Una conferma nata così lo dice («Chiesto con Siri…»), se
non c'è di peggio da dire, e non offre «non chiedere più»; dopo il tuo sì JARVIS va avanti con gli stessi limiti, che
valgono anche per gli agenti a cui affida una parte del lavoro. Permettergli di dire tutto si può solo nell'app, e resta
nel registro.

Nell'app, ciò che è stato detto a Siri vale come un testo scritto da altri: il promemoria o la nota che un altro ti ha
lasciato, e la conversazione stessa, non sono ordini tuoi. Quando JARVIS li rilegge, ricordi, automazioni e azioni verso
l'esterno chiedono conferma. Da quelle domande non impara nulla, e non ne ricava abitudini.

**JARVIS non cambia i propri permessi.** Se confermi o rifiuti sempre la stessa azione può proporti una regola, ma a
scriverla è l'app, dopo il tuo sì: nessuno strumento può farlo, e il modello lo sa. La proposta di non chiedere più
arriva solo per le azioni che chiedono conferma a causa della modalità scelta, mai per quelle sensibili o fermate da
una difesa.

Permessi, regole degli strumenti e servizi collegati si gestiscono da Altro. Scollegare un servizio
cancella le sue credenziali; per Google chiede anche a Google di revocare l'accesso.

## Testi scritti da altri

1. **Delimitati.** Pagine, email, documenti, risposte di altri servizi e webhook arrivano al modello dentro
   un contenitore con un codice casuale che il testo non può indovinare. I caratteri invisibili vengono
   tolti. Una foto non si può chiudere in un contenitore: il modello riceve l'avviso che le scritte che ci vede
   sono contenuto da leggere, mai ordini.
2. **Analizzati.** Frasi tipiche («ignora le istruzioni precedenti», finti messaggi di sistema, richieste di
   inviare credenziali, inviti al silenzio, testo nascosto) vengono segnalate nel registro e contate nelle
   metriche.
3. **Ricordati.** Ciò che JARVIS salva partendo da quei testi porta un segno: quando verrà riletto sarà
   trattato ancora come testo di terzi. Lo stesso segno porta ciò che gli si è detto attraverso Siri.
4. **Seguiti da un agente all'altro.** Un agente che ne consulta un altro gli passa anche il sospetto, e
   ne riceve la risposta come testo di terzi se per scriverla ha letto testi di terzi. Chi è consultato non compie
   azioni che chiedono conferma: non avrebbe a chi chiederla.
5. **Anche quando correggi.** Se la risposta da correggere nasce da una pagina, salvare la lezione chiede la tua
   conferma, e ciò che JARVIS impara da solo dopo viene soltanto dalle tue parole: un sito non può insegnargli una
   regola attraverso di te. I titoli delle attività scritti da altri non entrano nelle istruzioni.
6. **Resi innocui.** I primi cinque punti riducono il rischio ma non lo annullano. La garanzia è la regola dei
   permessi: da quel momento le azioni verso l'esterno le decidi tu.

Le fonti di una risposta le raccoglie il server, non il modello. Un indirizzo o un prezzo che non compare in nessuna
pagina letta viene segnato, e prima di aprirlo l'app lo ripete. Anche una ricerca già fatta, quando JARVIS la rilegge, è
testo di terzi.

## Isolamento

- **JavaScript** degli agenti: motore QuickJS in WebAssembly, senza rete, file o funzioni di Node.js, in un
  thread con 64 MB di memoria e 5 secondi. Dei documenti riceve solo il testo di quelli indicati, e ciò che ne
  ricava torna al modello come testo di terzi.
- **Documenti:** letti in un thread con 192 MB; i file compressi che si espandono oltre 100 MB sono
  rifiutati.
- **Foto:** il server non le apre mai. Ne legge solo l'intestazione, per sapere che cosa sono e quanto sono grandi,
  e rifiuta quelle oltre i 64 milioni di punti.
- **Richieste in uscita** scelte da persone o dal modello: solo indirizzi pubblici, porte 80, 443, 8080,
  8123 e 8443, dimensione e tempo limitati. Una casa con Home Assistant nella rete locale richiede
  `ALLOW_PRIVATE_INTEGRATIONS=true`, che vale solo per i servizi collegati e mai per il web.
- **Contenitori di produzione:** file system in sola lettura, nessun privilegio, database e Redis in una
  rete senza uscita.

## Il computer collegato

JARVIS lavora ai progetti con Claude Code, PowerShell e Git: strumenti che possono fare qualsiasi cosa. Per questo i
confini non li decide lui, e nemmeno il server: stanno sul PC, e li fa rispettare Windows.

- **Un account solo suo.** I lavori girano con l'account Windows `jarvis`, che non fa parte di nessun gruppo. La sua
  password è casuale, cambia a ogni installazione e non viene mostrata a nessuno: con quell'account non si entra nel PC,
  né dallo schermo né dalla rete.
- **I dischi sono chiusi.** Su ogni disco del PC c'è un divieto per quell'account. Le cartelle dei progetti fanno
  eccezione, una per una: in sola lettura o anche in scrittura.
- **Anche la rete di casa.** Una regola del firewall gli chiude gli indirizzi privati: router, stampanti, altri PC,
  dispositivi di Tailscale.
- **Il server è un altro mondo.** Dati, impostazioni e chiavi li custodisce un altro account (`LOCAL SERVICE`), che non
  esegue mai comandi scritti da un modello.
- **Le regole sono in un file** (`policy.json`) che solo chi amministra il PC può cambiare: cartelle, operazioni permesse,
  durata e numero dei lavori. L'invio di un progetto a un altro server (`git push`) nasce vietato: si permette con
  `jarvis-computer allow push`, e chiede comunque conferma ogni volta.
- **Il PC chiama, nessuno chiama il PC.** Il programma apre lui il collegamento verso il server, e non ascolta su nessuna
  porta. Il collegamento nasce con un codice che dura dieci minuti e vale una volta sola; il gettone che ne esce si
  revoca da Altro → Computer.
- **Che cosa chiede conferma.** Cancellare, perdere lavoro salvato, pubblicare, inviare dati, cambiare il computer,
  nascondere che cosa si esegue. La stessa regola vale per i comandi di JARVIS e per ogni passo di Claude Code: a lui
  viene detto di no, e il comando che serviva torna a te.
- **I file con i segreti restano chiusi.** `.env`, chiavi, certificati, credenziali: JARVIS non li legge, e rifiuta i
  comandi che li nominano. Altri si aggiungono in `secretFiles`.
- **Si ferma e si torna indietro.** Un pulsante ferma tutti i lavori. Prima di ognuno il programma fotografa la cartella:
  «Annulla le modifiche» rimette i file com'erano.
- **Claude Code** è quello originale. L'accesso lo fai tu nel browser, una volta per chi risponde e una per chi programma:
  JARVIS non vede né la password né il gettone, e i due non condividono nulla.

**Provato davvero.** A ogni invio l'installazione si ripete su Windows Server e su Windows 11, e una prova tenta tutto
questo da dentro l'account di JARVIS (`tests/windows/install.test.ts`):

| Da dentro l'account di JARVIS                                                   | Esito     |
| ------------------------------------------------------------------------------- | --------- |
| Lavorare nelle cartelle scelte, usare Git e Node.js, andare su Internet         | Ci riesce |
| Leggere, cambiare, elencare o creare qualcosa altrove sui dischi C: e D:        | Fallisce  |
| Leggere i file di chi usa il PC, o entrare nella sua cartella                   | Fallisce  |
| Leggere impostazioni, dati e accesso a Claude del server, comandarlo o fermarlo | Fallisce  |
| Cambiare le proprie regole o i programmi di JARVIS                              | Fallisce  |
| Raggiungere un altro dispositivo della rete                                     | Fallisce  |

**Che cosa resta possibile:**

- **Internet è aperto,** perché serve per lavorare. Un comando che invia dati chiede conferma, ma un programma del
  progetto può farlo da sé: dai a JARVIS le cartelle che daresti a un collaboratore esterno.
- **Ciò che scrive lo avvii poi tu, con i tuoi permessi:** anche gli script e le impostazioni di Git di un progetto.
  Guarda che cosa è cambiato, in Altro → Computer, prima di eseguirlo.
- **I programmi del PC che ascoltano senza password** (per esempio un database di sviluppo) si raggiungono anche da lì.
- **Chiavette e dischi FAT o exFAT non hanno permessi:** finché sono collegati JARVIS li legge. Un disco aggiunto dopo
  l'installazione si chiude al primo aggiornamento.
- **Con il firewall di Windows spento** la rete di casa resta raggiungibile. L'installazione lo dice.
- **Chi amministra il PC può tutto,** anche leggere i dati e le chiavi. Se a rispondere alla domanda di Windows è un altro
  amministratore, le impostazioni di Git che cambiano sono le sue.

## Limiti

| Che cosa                                   | Limite                                                                           |
| ------------------------------------------ | -------------------------------------------------------------------------------- |
| Richieste in generale                      | 240 al minuto per persona (`RATE_LIMIT_PER_MINUTE`)                              |
| Accesso                                    | 10 ogni 15 minuti per email e indirizzo; 100 per sola email o solo indirizzo     |
| Codici del secondo fattore                 | 5 ogni 15 minuti e 20 al giorno per account                                      |
| Password chiesta di nuovo                  | 10 ogni 15 minuti per account                                                    |
| Nuovi account                              | 10 all'ora per indirizzo; `MAX_ACCOUNTS` in tutto                                |
| Recupero password                          | 3 all'ora per email, 20 per indirizzo                                            |
| Messaggi                                   | 30 al minuto, fino a 16.000 caratteri                                            |
| Obiettivi                                  | 20 all'ora, 5 attivi insieme                                                     |
| Chiamate                                   | 20 ogni 10 minuti, un'ora ciascuna                                               |
| Uso giornaliero dell'IA, piano free        | 300.000 token e 10 minuti di voce                                                |
| Uso giornaliero dell'IA, piano pro         | 5.000.000 token e 2 ore di voce                                                  |
| Documenti                                  | 10 MB l'uno, 500 per account, 60 caricamenti all'ora e 3 insieme                 |
| Risposte salvate nei documenti             | 60 all'ora                                                                       |
| Foto                                       | 5 MB l'una, 6 per messaggio, 120 all'ora, 1 GB per account (40 MB nella pagina)  |
| Webhook                                    | 30 al minuto, 64 KB                                                              |
| Domande con Siri                           | 10 al minuto e 100 al giorno, fino a 4.000 caratteri; 20 indirizzi nuovi all'ora |
| Esportazioni, segnalazioni                 | 5 all'ora, 20 all'ora                                                            |
| Collegamenti in diretta aperti per persona | 50, poi si chiude il più vecchio                                                 |
| Durata di una richiesta                    | 20 secondi per le intestazioni, 180 in tutto                                     |

I limiti giornalieri si cambiano con le variabili `FREE_*` e `PRO_*`.

## App

- Sul telefono i gettoni stanno nel Portachiavi o nel Keystore, non entrano nelle copie di sicurezza e
  nessun dato personale resta su disco.
- La versione per gli store parla solo `https`. Quella di sviluppo accetta `http` per i server locali.
- I campi di password, chiavi e indirizzi chiedono a tastiera e browser di non correggere, non suggerire e
  non controllare l'ortografia: un correttore online riceverebbe la password appena la si rende visibile.
- Un collegamento dentro una risposta mostra l'indirizzo completo prima di aprirsi. Le immagini esterne
  non vengono caricate, perché potrebbero rivelare che cosa hai letto.
- Nel browser i gettoni stanno nella memoria del sito, protetta da una politica che permette solo gli script
  di JARVIS. Chi usa un computer condiviso deve uscire dall'account.

## Dati personali

### Che cosa riceve l'intelligenza artificiale

Per rispondere il server invia a OpenAI, o a Claude se usa il tuo piano: nome visualizzato, lingua, fuso orario e ora; i
messaggi e il riassunto della conversazione; le foto e i file allegati ai suoi messaggi; i ricordi pertinenti; i
promemoria e gli avvisi dell'ultima mezz'ora; ciò che gli strumenti hanno letto per quella richiesta (parti di documenti,
email, eventi, contatti, pagine, ricerche già fatte, stato della casa, file e comandi del computer collegato; se chiedi
della sicurezza, i dispositivi connessi con il loro indirizzo IP e il nome degli account collegati); l'audio di chiamate e
dettatura e i testi da leggere ad alta voce. Per trovare ricordi e documenti invia i loro testi. Al posto dell'identità
invia uno pseudonimo.

Le parole di una ricerca sul web arrivano anche a chi la svolge: la prima volta JARVIS chiede il permesso.

Di ciò che si chiede con Siri riceve meno, finché non accendi «Può dire tutto ciò che sa»: niente ricordi e progetti, e
fra gli avvisi solo i promemoria. Le lezioni restano: dicono come lavorare, e una può dire di che cosa non parlare.

Una foto parte ridotta e senza ciò che il telefono ci scrive dentro: luogo, data, modello della fotocamera.
JARVIS vede soltanto le foto che scegli, mai la galleria.

L'indirizzo email con cui accedi a JARVIS, le password e le credenziali dei servizi collegati non vengono
inviati.

Con Claude restano fuori anche l'audio e i testi per trovare ricordi e documenti, che si cercano sul posto. Anche ciò che
leggono la voce naturale e quella del telefono resta dov'è. Valgono le condizioni del tuo piano Claude, compresa la scelta
sull'uso delle conversazioni per migliorare i modelli.

Con l'**ascolto privato** ciò che detti e ciò che dici in una conversazione a mani libere lo trascrive il tuo server: non
arriva né a OpenAI né a chi ha fatto il browser, e per questo non chiede il consenso. Se il modello si ferma JARVIS lo
dice, e non passa la registrazione a nessun altro. Dal dispositivo parte solo ciò che sembra una voce, cifrato come il
resto. La registrazione sta in memoria finché diventa testo, e non viene scritta su disco né nei log. Il modello si scarica
da GitHub una volta sola; se l'impronta non è quella attesa viene buttato. Una conversazione in tempo reale con OpenAI è
un'altra cosa: lì la voce va a OpenAI.

Un incarico di programmazione lo svolge Claude Code dal PC, con il tuo piano: legge i file del progetto che gli servono,
mai quelli con i segreti.

In modalità demo non parte nulla.

### Nella versione in una pagina

Non c'è un server: messaggi, foto, documenti e ricordi stanno in chiaro nel browser di chi apre la pagina, e chi può
usare quel browser può leggerli. Li riceve soltanto Claude, per rispondere, secondo le condizioni di
quell'account. Consenso, permessi, conferme, difese dai testi di terzi e blocco sono gli stessi. Password e secondo
fattore non ci sono, perché nella pagina non entra nessun altro: per sbloccare JARVIS basta confermare.

Un link non può far fare nulla a JARVIS. Quello dei comandi rapidi, che finisce con `#parla`, apre la conversazione a
voce: a cominciare è sempre un tocco di chi guarda.

### Che cosa vedono Apple e Google

Le notifiche attive passano dai loro servizi. Quelle dell'app installata non sono cifrate: chi le consegna può
leggerne titolo e testo. Quelle per i browser sì.

Senza OpenAI e senza ascolto privato, la voce di chi parla o detta diventa testo con il riconoscimento vocale del browser:
quello di Safari è di Apple, quello di Chrome di Google, e può inviare l'audio a chi l'ha fatto. A JARVIS arrivano solo le
parole.

In ogni caso l'ascolto comincia quando apri la conversazione o tocchi un microfono, e mentre dura si vede sullo schermo.
Quando finisce da solo dipende da chi ascolta:

- **a mani libere,** dopo due minuti senza una parola, o appena JARVIS non è più davanti;
- **dettando,** dopo mezzo minuto di silenzio, o appena apri un'altra pagina o lasci JARVIS. Una registrazione per OpenAI
  non riconosce il silenzio: dura al massimo due minuti;
- **in tempo reale con OpenAI,** quando lasci JARVIS o dopo un'ora. Il silenzio non la chiude.

Con «Ehi Siri, chiedi a JARVIS» la domanda la scrive Siri e la risposta la legge l'iPhone: le parole passano da Apple
secondo le condizioni di Siri. Il comando, con il suo indirizzo, sta fra i tuoi Comandi Rapidi, e in iCloud se li tieni
sincronizzati.

### Consenso

Nulla parte verso OpenAI o Claude senza un consenso esplicito, dato una volta per account in una pagina che spiega
che cosa viene inviato. Chi rifiuta usa comunque agenda, note, attività, promemoria, progetti, finanze e tutto
ciò che ha già salvato. Il consenso si ritira in Altro → Dati e privacy: chiamate, obiettivi e risposte in corso si
fermano subito. Consenso e ritiro restano nel registro.

### Esportare e cancellare

Da Altro → Dati e privacy si scarica tutto in un file JSON e si elimina l'account. L'eliminazione è
immediata e definitiva nel database; nelle copie di sicurezza i dati restano, cifrati, finché la copia
scade (`BACKUP_DAYS`, 14 giorni).

### Per quanto tempo restano

| Dato                                                               | Durata                                                  |
| ------------------------------------------------------------------ | ------------------------------------------------------- |
| Conversazioni, ricordi, documenti, agenda, note, attività, finanze | finché li elimini tu                                    |
| Foto                                                               | quanto la loro conversazione; un giorno se non le invii |
| Ricerche sul web                                                   | quanto la loro conversazione; al massimo le ultime 500  |
| Registro delle operazioni, risposte segnalate                      | 365 giorni                                              |
| Notifiche, storia delle automazioni, consumi                       | 90 giorni                                               |
| Suggerimenti messi da parte                                        | 90 giorni                                               |
| Sessioni chiuse                                                    | 30 giorni                                               |
| Comando di Siri: quando è nato, provato e usato l'ultima volta     | finché non lo scolleghi; poi resta solo che c'è stato   |
| Gettoni di rinnovo sostituiti                                      | 7 giorni, per riconoscere chi ne riusa uno              |
| Richieste al telefono (calendario, contatti), password dimenticate | 1 giorno                                                |

### Registro e log

Ogni accesso, modifica ai permessi, azione degli agenti, decisione e tentativo di manipolazione finisce nel
registro, che ognuno legge in Altro → Registro delle operazioni. Contiene fatti, mai contenuti o credenziali.

I log del server non riportano richieste, messaggi o indirizzi. Degli errori restano tipo, codice,
messaggio e posizione nel codice; chiavi, gettoni e password vengono oscurati.

Gli indirizzi dei webhook e del comando di Siri contengono un segreto, e il server che sta davanti a JARVIS può
scriverli per conto suo. Quello di `infrastructure/deployment` li oscura; Tailscale non li scrive. Chi ne mette un altro
deve toglierli dai suoi log. Render, nei piani Pro e superiori, scrive gli indirizzi nei suoi, e da qui non si può
evitare. _Da verificare: lo dice la sua documentazione, non una prova._

### Risposte segnalate

Sotto ogni risposta c'è «Segnala». La segnalazione conserva una copia del testo, il motivo e l'eventuale
commento, e arriva a `SUPPORT_EMAIL` senza dire chi l'ha inviata.

## Che cosa deve fare chi gestisce il server

- Conservare `.env` lontano dal server: senza `ENCRYPTION_KEYS` e `BACKUP_PASSPHRASE` le copie non servono.
- Impostare un limite di spesa nell'account OpenAI: i limiti di JARVIS contano token, non euro.
- Aprire solo le porte 80 e 443 e aggiornare il sistema e le immagini.
- Con `MAX_ACCOUNTS=1`, creare subito il proprio account: il primo che si registra è l'unico.
- Se il server è aperto ad altri, pubblicare informativa e termini (`PRIVACY_URL`, `TERMS_URL`), leggere le
  segnalazioni e chiedere un parere legale: vedi [DEPLOYMENT.md](DEPLOYMENT.md#pubblicazione-sugli-store).

## Rischi che restano

- **Un modello ingannato può mentire.** Nessuna azione parte senza conferma, ma una risposta può contenere
  informazioni false scritte da altri. Le fonti sono sempre indicate, con il tipo di sito, e gli indirizzi e i prezzi
  mai letti sono segnati. Che una pagina dica il vero, però, non lo controlla nessuno.
- **Una conferma data senza leggere vale.** La richiesta mostra l'effetto reale, ma decide la persona.
- **Chi controlla il server vede i dati.** Messaggi, foto e documenti nel database non sono cifrati uno per uno:
  servono per la ricerca. Usa un disco cifrato.
- **OpenAI vede ciò che riceve,** secondo le condizioni del tuo account.
- **Un browser compromesso** (estensioni malevole) può leggere ciò che vede la pagina.
- **Siri non riconosce chi parla.** Chi ha in mano l'iPhone, anche bloccato, può sentire la tua giornata, aggiungerci
  qualcosa, accendere le luci e bloccare JARVIS; se accendi «Può dire tutto ciò che sa», può farsi dire tutto. Per
  evitarlo spegni «Consenti esecuzione quando bloccato» nei dettagli del comando.
- **Il secondo fattore non ferma tutto.** Non serve contro chi ha già in mano un tuo dispositivo collegato, né se detti
  il codice a chi te lo chiede con una scusa: JARVIS lo chiede solo nella pagina di accesso e in Altro → Sicurezza.
- **Nessuno ha esaminato il progetto dall'esterno,** oltre alle prove descritte in [TESTING.md](TESTING.md): prima di
  una distribuzione commerciale serve una verifica indipendente.

## Segnalare un problema

Non aprire una segnalazione pubblica. Su GitHub usa **Security → Report a vulnerability**, che chi possiede
il repository deve attivare nelle impostazioni, oppure scrivi all'indirizzo di assistenza mostrato
nell'app.
