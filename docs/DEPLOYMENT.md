# Installazione e pubblicazione

Per provare JARVIS bastano i passi del [README](../README.md#provalo). Questa guida serve per tenerlo
sempre acceso, collegare i servizi e portare l'app sui telefoni.

- [Un server con il tuo dominio](#un-server-con-il-tuo-dominio)
- [Il tuo computer](#il-tuo-computer)
- [Render](#render)
- [JARVIS in una pagina](#jarvis-in-una-pagina)
- [Servizi collegati](#servizi-collegati)
- [L'app sul telefono](#lapp-sul-telefono)
- [Pubblicazione sugli store](#pubblicazione-sugli-store)
- [Gestione](#gestione)

Le chiavi si scrivono soltanto nel file `.env` del server. Non finiscono mai nell'app, nel repository o in
una chat.

## Un server con il tuo dominio

**Che cosa serve.** Un server Linux con almeno 4 GB di memoria, [Docker](https://docs.docker.com/engine/install/)
con Compose, un dominio che punta al server, le porte 80 e 443 aperte.

```bash
git clone https://github.com/Luzzo99/a jarvis
cd jarvis/infrastructure/deployment
./prepare.sh jarvis.example.com     # crea .env con segreti nuovi
nano .env                           # scrivi OPENAI_API_KEY e ciò che ti serve
docker compose up -d --build
```

Dopo qualche minuto `https://jarvis.example.com` mostra l'app. **Crea subito il tuo account:** con
`MAX_ACCOUNTS=1`, il valore predefinito, il primo che si registra è l'unico.

**Conserva una copia di `.env` lontano dal server.** Senza, le copie di sicurezza non si aprono. Nei valori
che contengono `$` usa gli apici semplici.

| Servizio                                | Che cosa fa                                                          |
| --------------------------------------- | -------------------------------------------------------------------- |
| `caddy`                                 | Riceve le richieste, ottiene e rinnova il certificato `https`        |
| `api`                                   | Risponde all'app                                                     |
| `worker`                                | Agenti, obiettivi, automazioni, notifiche                            |
| `db`, `redis`                           | Dati e messaggi tra i processi, in una rete senza accesso a Internet |
| `backup`                                | Una copia cifrata del database ogni notte                            |
| `prometheus`, `alertmanager`, `grafana` | Misure, avvisi e grafici; partono solo con `--profile monitoring`    |

### Ogni giorno

```bash
docker compose ps                                    # stato
docker compose logs --tail 100 api worker            # log
git pull && docker compose up -d --build             # aggiornare: le migrazioni partono da sole
docker compose up -d --scale api=2 --scale worker=2  # più processi
```

Prima di un aggiornamento importante fai una copia. Durante la sostituzione chi sta usando l'app aspetta
qualche secondo e non perde la richiesta.

### Copie di sicurezza

Una copia parte ogni notte alle `BACKUP_HOUR` (ora UTC) e resta `BACKUP_DAYS` giorni nella cartella
`BACKUP_DIR`. Conta solo se si riesce a rileggerla fino in fondo. Copiala anche altrove: è cifrata.

```bash
# Subito
docker compose exec backup bash /scripts/backup.sh

# Ripristinare
docker compose stop api worker
docker compose exec backup bash /scripts/restore.sh jarvis-20260101T030000Z.dump.enc
docker compose start api worker
```

Il ripristino non cancella il database attuale: gli cambia nome e lo dice alla fine.

### Controllo e avvisi

```bash
docker compose --profile monitoring up -d
```

Con `ALERT_EMAIL` e `ALERT_SMTP_*` nel file `.env` arriva un'email quando il server non risponde, molte
richieste falliscono, le letture rallentano, i lavori si accumulano, manca una copia recente o arrivano
molti contenuti sospetti. I grafici si vedono solo da chi può entrare nel server:

```bash
ssh -L 3001:localhost:3001 utente@jarvis.example.com   # poi apri http://localhost:3001
```

L'utente di Grafana è `admin`, la password è `GRAFANA_PASSWORD` nel file `.env`.

### In casa, senza dominio

`docker compose up --build` nella cartella principale basta per il computer e per l'app installata sul
telefono, sulla stessa rete. Per comandare Home Assistant dalla rete locale aggiungi
`ALLOW_PRIVATE_INTEGRATIONS: 'true'` alle variabili del servizio `server` in `compose.yaml`. Dal browser del
telefono voce e notifiche non funzionano, perché i browser le concedono solo a indirizzi `https`.

## Il tuo computer

JARVIS può stare sul computer di chi lo usa, senza Docker e senza PostgreSQL: i dati vanno in una cartella. Su Windows
fa tutto l'installazione guidata, altrove si avvia a mano.

### Un PC con Windows

Serve Windows 11, oppure Windows 10 dalla versione 1809, a 64 bit, con 4 GB liberi e un account che possa amministrarlo.
La riga da incollare è nel [README](../README.md#sul-tuo-pc-con-windows). _Da verificare: è provata su Windows 11 e su
Windows Server di GitHub, non su un PC di casa né con un vero account Tailscale._

**Quanto dura.** Sui computer di GitHub da dieci a tredici minuti, tre e mezzo dei quali per chiudere il disco C:
all'account di JARVIS: su un disco con molti più file può volerci di più. Se si interrompe, la stessa riga riprende con
le stesse risposte.

**Che cosa mette sul computer:**

| Che cosa                                                        | Dove, o come si chiama                                                     |
| --------------------------------------------------------------- | -------------------------------------------------------------------------- |
| Server, programma del PC, Node.js, Claude Code; Git, se non c'è | `C:\Program Files\JARVIS`: copie sue, che non toccano quelle che hai già   |
| Dati, impostazioni e log                                        | `C:\ProgramData\JARVIS`, che apre solo chi amministra il PC                |
| Due attività pianificate, che partono con Windows               | «JARVIS Server» e «JARVIS Computer»; se si fermano, ripartono in un minuto |
| Un account Windows, con cui nessuno può entrare                 | `jarvis`                                                                   |
| Una regola del firewall, che gli chiude la rete di casa         | «JARVIS: niente rete di casa»                                              |
| Tailscale, se vuoi l'iPhone e non c'è                           | Il programma originale, che resta anche quando togli JARVIS                |
| Due voci nel menu Start, e una nelle app installate             | «JARVIS» e «Gestisci JARVIS»                                               |

Nelle tue impostazioni di Git scrive che ti fidi dei progetti di quella cartella: senza, Git si rifiuterebbe di
lavorare sui file che ha creato un altro account. I permessi del nuovo account, e i loro limiti, sono in
[SECURITY.md](SECURITY.md#il-computer-collegato).

**L'iPhone.** Tailscale dà al PC un indirizzo `https://nome-del-pc.….ts.net` che funziona soltanto dai dispositivi del tuo
account, ovunque siano: sul router non si apre nulla. Essendo `https`, funzionano anche microfono e notifiche. Tailscale
deve restare acceso anche sul telefono. Il PC deve essere acceso e sveglio: l'installazione può tenerlo sveglio quando è
collegato alla corrente. Da Altro → Ehi Siri si prepara «Ehi Siri, chiedi a JARVIS», che risponde senza aprirlo.

**Ogni giorno** basta «JARVIS» nel menu Start, o l'icona sull'iPhone. «Gestisci JARVIS» mostra il codice per il telefono,
dice com'è la situazione, cambia le cartelle dove può lavorare e chi risponde, ferma i lavori, fa una copia dei dati,
sceglie una nuova password, spegne il secondo fattore, rinnova l'accesso a Claude. Da un terminale aperto come
amministratore ci sono anche `jarvis-server` e `jarvis-computer`: il primo ha i
[comandi](#a-mano-su-qualsiasi-sistema) spiegati più avanti.

**Aggiornarlo.** La stessa riga, oppure «Gestisci JARVIS» → «Aggiorna JARVIS». La versione nuova si prepara accanto a
quella in uso; se poi non risponde torna quella di prima. I dati restano, e prima di cambiarli se ne fa una copia. Alla
fine chiudi e riapri JARVIS dove era rimasto aperto: una pagina non chiusa è ancora quella di prima.

**Toglierlo.** Da «App installate» di Windows o da «Gestisci JARVIS». I progetti restano dove sono, e i dati si
cancellano solo se lo chiedi. Windows tiene aperta la cartella personale dell'account `jarvis` finché non si riavvia: la
elimina da solo al prossimo **Riavvia** (con «Arresta il sistema» di solito Windows non riparte da capo).

**Se qualcosa non va:**

| Che cosa succede                             | Che cosa fare                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| «PowerShell è limitato…»                     | È acceso il Controllo intelligente delle app (Smart App Control), o il PC è di un'azienda. Sta in Sicurezza di Windows → Controllo delle app e del browser. È una difesa: spegnila solo se vuoi, e riaccendila alla fine, se il tuo Windows lo permette                                                                                                                                                           |
| L'iPhone non trova JARVIS                    | Tailscale è acceso sul telefono? Il PC è sveglio?                                                                                                                                                                                                                                                                                                                                                                 |
| Siri non fa parlare JARVIS                   | Se dice che c'è un problema o tace, il PC dorme o Tailscale è spento. In auto può essere CarPlay senza cavo, con cui [Tailscale può non funzionare](https://github.com/tailscale/tailscale/issues/10209): prova con il cavo. Se dice che il comando non è più collegato, per esempio perché hai cambiato la password: Altro → Ehi Siri → Chiedi a JARVIS → «Crea l'indirizzo», da mettere nel comando che hai già |
| JARVIS dice che l'accesso a Claude è scaduto | «Gestisci JARVIS» → «Accedi di nuovo a Claude»                                                                                                                                                                                                                                                                                                                                                                    |
| Hai perso il telefono con i codici           | «Gestisci JARVIS» → «Spegni il secondo fattore»: per accedere basta di nuovo la password                                                                                                                                                                                                                                                                                                                          |
| Non lavora in una cartella                   | «Gestisci JARVIS» → «Le cartelle dove può lavorare»                                                                                                                                                                                                                                                                                                                                                               |
| L'installazione si è fermata                 | Il motivo è scritto alla fine; i dettagli sono in `C:\ProgramData\JARVIS\install.log`. Poi rilancia la riga                                                                                                                                                                                                                                                                                                       |
| Altro                                        | I log sono in `server\log\server.log` e `computer\state\log.txt`, nella cartella dei dati                                                                                                                                                                                                                                                                                                                         |

**Solo il programma che lavora sul PC,** per un JARVIS che sta altrove (un tuo server, Render): in Altro → Computer
l'app dà la riga pronta, con dentro il codice.

**Un modello sul tuo PC.** Chi risponde può essere anche un modello locale, servito da un programma compatibile con
OpenAI come [Ollama](https://ollama.com). In «Gestisci JARVIS» scegli OpenAI con una chiave qualsiasi, poi in
`C:\ProgramData\JARVIS\server\jarvis.env` scrivi `OPENAI_BASE_URL='http://127.0.0.1:11434/v1'` e i nomi dei modelli in
`OPENAI_MODEL_SMART` e `OPENAI_MODEL_FAST`. _Da verificare: usare gli strumenti e ragionare su più passi chiede un modello
grande, e un PC che lo regga._

### A mano, su qualsiasi sistema

Serve Node.js 22.18 o successivo.

```bash
pnpm install --frozen-lockfile && pnpm build
node apps/backend/dist/main.js --settings=jarvis.env
```

```ini
# jarvis.env
NODE_ENV=production
MAX_ACCOUNTS=1
HOST=127.0.0.1
PUBLIC_URL=http://localhost:3000
WEB_DIR=apps/mobile/dist
DATA_DIR=/percorso/dei/dati
LOG_FILE=/percorso/dei/dati/server.log
JWT_SECRET=      # openssl rand -base64 48
ENCRYPTION_KEYS= # openssl rand -base64 32
AI_PROVIDER=claude
```

Lo stesso programma, con le stesse impostazioni e un comando in fondo, parla con il server acceso:

| Comando             | Che cosa fa                                                                      |
| ------------------- | -------------------------------------------------------------------------------- |
| `status`            | Dice come sta: indirizzo, account, dati, copie                                   |
| `stop`              | Lo ferma, dopo aver salvato tutto                                                |
| `copy`              | Fa subito una copia dei dati                                                     |
| `restore latest`    | Torna all'ultima copia, o a quella del file indicato. I dati di prima restano    |
| `code`              | Dà il codice per collegare un computer                                           |
| `password`          | Dà un indirizzo per scegliere una nuova password: vale mezz'ora e una volta sola |
| `second-factor-off` | Spegne il secondo fattore, per chi non ha più né telefono né codici di recupero  |

**Copie.** Ce n'è una al giorno in `DATA_DIR/backups`. Per tenerle su un altro disco scrivi la sua cartella in
`BACKUP_DIR`. Non sono cifrate: chi le legge, legge tutto. Conserva anche `jarvis.env`: senza `ENCRYPTION_KEYS` i
servizi collegati vanno ricollegati.

**Voce.** In Altro → Voce e personalità si scaricano le voci naturali: JARVIS allora parla senza servizi esterni, da
qualsiasi telefono. Il server le prende da GitHub (129 MB) e le tiene in `DATA_DIR/voice`: mentre parla occupa circa
250 MB di memoria in più. Sono offerte solo con `MAX_ACCOUNTS=1` e un processo unico (`ROLE=all`).

**Orecchie.** Nella stessa pagina si scarica l'ascolto privato (488 MB, in `DATA_DIR/ears`): JARVIS trascrive la voce da
solo, e dall'icona nella schermata Home dell'iPhone è l'unico modo di parlargli senza OpenAI. Per prepararlo servono 1,2 GB
liberi sul disco, poi ne occupa 0,7. Mentre ascolta usa circa 1,4 GB di memoria, che libera dopo cinque minuti di silenzio.
Valgono le condizioni della voce, e il computer deve avere più di 4,5 GB di memoria: in un contenitore conta il limite del
contenitore. Non serve una scheda video: 4 processori a 2,3 GHz impiegano circa un decimo di secondo per ogni secondo di
voce. Su un computer più lento le parole arrivano più tardi.

## Render

`render.yaml` crea server e database nel piano gratuito di [Render](https://render.com). I passi sono nel
[README](../README.md#sempre-online). Limiti del
[piano gratuito](https://render.com/docs/free): il server si ferma dopo 15 minuti senza visite, quindi
promemoria e automazioni aspettano; il database scade 30 giorni dopo la creazione e non ha copie. Per l'uso
quotidiano scegli piani a pagamento per entrambi in `render.yaml` (`plan`). _Da verificare: la
configurazione non è ancora stata provata su Render._

## JARVIS in una pagina

Per far provare JARVIS senza un server c'è una versione che sta in una sola pagina. Va aperta da
[claude.ai](https://claude.ai) come artifact: è lì che una pagina può chiedere le risposte a Claude.

```bash
pnpm --filter @jarvis/page voice   # una volta sola: scarica le voci naturali in apps/page/voice
pnpm build:page                    # app, server, database e voci, in apps/page/dist
```

Senza il primo comando la pagina funziona lo stesso e non offre le voci naturali.

Poi si chiede a Claude Code di creare un artifact con i file di quella cartella e queste capacità:

```json
{
  "sample": { "webSearch": true, "images": true },
  "downloads": {},
  "ui": { "claims": "all" },
  "speech": {}
}
```

Una volta creata, la pagina ha un indirizzo e non può scoprirlo da sola. Per avere anche «Ehi Siri, parla con JARVIS» si
costruisce di nuovo dicendole qual è, si aggiorna, e così ogni volta dopo:

```bash
JARVIS_PAGE_ADDRESS=https://claude.ai/artifact/… pnpm build:page
```

- **Chi la vede.** Nasce privata: il link funziona solo per chi l'ha creata, finché non decide di condividerla.
- **Chi paga le risposte.** Chi la apre: contano nei limiti del suo piano di Claude. La prima volta claude.ai
  gli chiede il permesso.
- **Il microfono.** Lo dà `speech`, in un browser che riconosce la voce (Safari, Chrome, Edge) e mai dentro l'app di
  Claude. La prima volta claude.ai chiede il permesso e ricarica la pagina, che riapre il punto dov'era.
- **Come si aggiorna.** Si caricano i file cambiati e si tolgono quelli che non ci sono più. Chi la usa ritrova
  i suoi dati, e le migrazioni partono da sole come sul server. Le voci (`dist/voice`, 148 MB) cambiano di rado, e vanno
  caricate in più volte: ogni invio ne porta al massimo 64.

Com'è fatta e che cosa le manca è spiegato in [ARCHITECTURE.md](ARCHITECTURE.md#jarvis-in-una-pagina).

## Servizi collegati

Ogni servizio è facoltativo: senza la sua configurazione l'app lo indica come «Non disponibile». Tutte le
variabili sono spiegate in [`apps/backend/.env.example`](../apps/backend/.env.example). Dopo una modifica a
`.env` esegui `docker compose up -d`.

### OpenAI

Crea una chiave in [platform.openai.com](https://platform.openai.com/api-keys) e imposta lì un limite di
spesa mensile. I modelli si scelgono con `OPENAI_MODEL_*`. Se quello scelto non può guardare le immagini, scrivi
`OPENAI_IMAGES=false`: l'app smette di offrire l'invio di foto.

### Claude, con il tuo piano

Al posto di una chiave JARVIS può usare il tuo piano Claude, attraverso [Claude Code](https://code.claude.com/docs)
installato sullo stesso computer. Serve un server **solo tuo**: il piano è personale, e JARVIS si rifiuta di partire
senza `MAX_ACCOUNTS=1`.

```bash
claude auth login      # con l'utente che fa girare il server
```

```ini
AI_PROVIDER=claude
MAX_ACCOUNTS=1
```

JARVIS non vede mai le credenziali: restano a Claude Code, nella sua cartella (`CLAUDE_CONFIG_DIR` per sceglierne
un'altra). Le risposte contano nei limiti del piano; quando finiscono, JARVIS dice a che ora riprendono. Il modello si
cambia con `CLAUDE_MODEL`. Senza OpenAI JARVIS legge con le voci naturali, o con quella del telefono, e ascolta da solo
con l'[ascolto privato](#a-mano-su-qualsiasi-sistema). Senza nemmeno quello ascolta con il riconoscimento vocale del
browser, e nell'app installata si detta con la tastiera.

### Email

`SMTP_URL=smtps://utente:password@smtp.example.com` e `MAIL_FROM`. Servono per il recupero della password e
per ricevere le risposte segnalate.

### Google

1. In [console.cloud.google.com](https://console.cloud.google.com) crea un progetto e attiva le API di
   Calendar, Gmail, People e Drive.
2. Configura la schermata di consenso, di tipo esterno, e aggiungiti tra gli utenti di prova.
3. Crea un client OAuth di tipo **Applicazione web** con indirizzo di ritorno
   `https://jarvis.example.com/v1/integrations/google/callback`.
4. Copia i valori in `GOOGLE_CLIENT_ID` e `GOOGLE_CLIENT_SECRET`.

Finché il progetto Google è «in prova» ammette
[100 utenti e chiede di ricollegarsi ogni 7 giorni](https://support.google.com/cloud/answer/15549945). Per
togliere questi limiti va pubblicato. Se altre persone collegano Gmail in lettura, Google chiede una verifica
e, per chi ne conserva i dati su un server,
[un controllo di sicurezza](https://developers.google.com/workspace/gmail/api/auth/scopes)
[da ripetere ogni anno](https://support.google.com/cloud/answer/13465431).

### Notifiche push

**Nel browser** funzionano senza configurare nulla, se `PUBLIC_URL` comincia con `https` e il server è acceso.
Ognuno le attiva in Altro → Notifiche. Su iPhone servono iOS 16.4 e
[JARVIS aggiunto alla schermata Home](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/),
aperto da lì. _Da verificare: provate con Chrome, non ancora su un iPhone vero._

**Nell'app installata** i promemoria suonano anche senza configurazione, perché li programma il telefono. Le
altre notifiche arrivano solo con l'app aperta, finché non aggiungi le chiavi:

- **iPhone:** crea una chiave APNs nel tuo account Apple Developer e compila `APNS_KEY` (il file `.p8` in
  base64), `APNS_KEY_ID`, `APNS_TEAM_ID` e `APNS_BUNDLE_ID`, l'identificativo dell'app.
- **Android:** crea un progetto Firebase con l'identificativo dell'app. L'account di servizio va in
  `FCM_SERVICE_ACCOUNT` (in base64), il file `google-services.json` serve per costruire l'app
  (`GOOGLE_SERVICES_JSON`).

### Home Assistant e API personalizzate

Si collegano dall'app, in Altro → Servizi collegati. Home Assistant chiede il suo indirizzo `https` e un
token di accesso a lunga durata.

## L'app sul telefono

| Modo                                        | iPhone | Android | Che cosa serve                                          | Notifiche push  |
| ------------------------------------------- | ------ | ------- | ------------------------------------------------------- | --------------- |
| Browser, poi «Aggiungi alla schermata Home» | sì     | sì      | niente                                                  | sì, con `https` |
| App già pronta da GitHub                    | sì     | sì      | un account GitHub; per iPhone un programma che la firmi | no              |
| App costruita con un Mac                    | sì     | sì      | Xcode 26.4 o successivo e un account Apple gratuito     | no              |
| App costruita nel cloud con EAS             | sì     | sì      | un account Expo; per iPhone Apple Developer a pagamento | sì              |
| App Store e Google Play                     | sì     | sì      | Apple Developer e Google Play Console                   | sì              |

Apple permette di installare un'app su un iPhone solo se è firmata con un account. Con
[quello gratuito](https://developer.apple.com/support/compare-memberships/) si firma da Xcode su un Mac e la
firma dura 7 giorni, poi si ripete l'installazione. Senza Mac Apple prevede solo
[quello a pagamento](https://expo.dev/blog/apple-developer-program-explained-free-vs-paid), 99 dollari
all'anno; in alternativa esistono programmi di terzi, descritti sotto.

L'indirizzo del server si scrive nella pagina di accesso, alla voce «Server». L'app accetta `http` solo per
indirizzi locali. L'indirizzo di un codespace non va bene per l'app installata: funziona solo nel browser che
ha fatto l'accesso a GitHub.

### Android, pronta

Nella pagina [Actions](https://github.com/Luzzo99/a/actions/workflows/native.yml) apri l'esecuzione più
recente in cui i lavori «App Android» e «Android» sono riusciti (quello dell'iPhone può mancare) e scarica
`jarvis-dev-android` in fondo alla pagina. Resta disponibile 90 giorni. È firmata per le prove, non per lo
store.

### iPhone, senza Mac

GitHub costruisce anche il file dell'app per iPhone, ma non può firmarlo: lo fa, con un account Apple gratuito,
un programma come [AltStore](https://faq.altstore.io/altstore-classic).

> AltStore non è di Apple e gli affidi un account Apple con la sua password: usane uno creato apposta, non
> quello che usi tutti i giorni.

1. Nella pagina [Actions](https://github.com/Luzzo99/a/actions/workflows/iphone-app.yml) apri l'esecuzione più
   recente riuscita, scarica `jarvis-dev-iphone` ed estrai `jarvis-dev.ipa`.
2. Installa AltStore Classic: [con un PC Windows](https://faq.altstore.io/altstore-classic/how-to-install-altstore-windows)
   oppure, da iOS 27 e nell'Unione europea,
   [solo con l'iPhone](https://onejailbreak.com/blog/altstore-classic-2-3-adds-sideloading-without-a-computer/).
3. In AltStore, alla voce **My Apps**, premi **+** e scegli il file.
4. Attiva **Impostazioni → Privacy e sicurezza → Modalità sviluppatore** e apri JARVIS Dev.
5. Nella pagina di accesso scrivi in «Server» l'indirizzo del tuo server.

Anche questa firma dura 7 giorni; AltStore la rinnova se lo apri prima. _Da verificare: il file viene
costruito e controllato, l'installazione non è mai stata provata._

### iPhone, con un Mac

```bash
npm install --global pnpm@10.28.0
pnpm install
npm start                    # il server, in una finestra del terminale

# In un'altra finestra, con l'iPhone collegato al Mac:
cd apps/mobile
APPLE_FREE_ACCOUNT=1 APP_IDENTIFIER=com.tuonome.jarvis \
  npx expo run:ios --device --configuration Release
```

1. Prima apri Xcode e aggiungi il tuo account Apple in **Settings → Accounts**.
2. Sull'iPhone attiva **Impostazioni → Privacy e sicurezza → Modalità sviluppatore**.
3. Al primo avvio autorizza lo sviluppatore in **Impostazioni → Generali → VPN e gestione dispositivo**.
4. Nella pagina di accesso scrivi in «Server» l'indirizzo per il telefono mostrato da `npm start`.

`APPLE_FREE_ACCOUNT=1` toglie le notifiche push, che
[la firma gratuita non ammette](https://developer.apple.com/forums/thread/718388): con un account a
pagamento non serve. _Da verificare: la configurazione è provata, l'installazione su un iPhone ancora no._

### Nel cloud, con EAS

```bash
npm install --global eas-cli
cd apps/mobile
eas login
eas init                                   # crea il progetto e ne mostra l'identificativo
export EAS_PROJECT_ID=quell-identificativo
eas env:set preview --name EAS_PROJECT_ID --value "$EAS_PROJECT_ID" --visibility plaintext
eas device:create                          # registra il tuo iPhone
eas build --profile preview --platform ios
```

Alla fine EAS mostra un collegamento da aprire sull'iPhone. EAS chiede l'accesso all'account Apple e crea
da solo i certificati.

| Profilo di `eas.json` | Per                                                                    |
| --------------------- | ---------------------------------------------------------------------- |
| `development`         | Sviluppare sul proprio telefono con aggiornamento immediato del codice |
| `simulator`           | Il simulatore di iPhone                                                |
| `preview`             | Provare la versione vera, installata da un collegamento                |
| `production`          | Gli store                                                              |

| Variabile              | Che cosa cambia                                                                           |
| ---------------------- | ----------------------------------------------------------------------------------------- |
| `APP_VARIANT`          | `production`: nome «JARVIS» e solo `https`; altrimenti «JARVIS Dev», installabile accanto |
| `APP_IDENTIFIER`       | Identificativo dell'app. Deve essere tuo: scegline uno basato su un tuo dominio           |
| `EXPO_PUBLIC_API_URL`  | Fissa l'indirizzo del server e nasconde la voce «Server»                                  |
| `EAS_PROJECT_ID`       | Il progetto EAS: serve anche per aggiornare l'app senza passare dallo store               |
| `GOOGLE_SERVICES_JSON` | Percorso di `google-services.json`, per le notifiche su Android                           |
| `APPLE_FREE_ACCOUNT`   | `1`: senza notifiche push, per la firma gratuita                                          |

## Pubblicazione sugli store

Il progetto contiene ciò che gli store controllano nell'app. Restano le scelte e i documenti di chi pubblica.

**Già nell'app**

- Consenso esplicito prima di inviare dati a OpenAI, con il nome del fornitore
  ([Apple 5.1.2(i)](https://developer.apple.com/news/?id=ey6d8onl)).
- Segnalazione delle risposte senza uscire dall'app
  ([Google Play](https://support.google.com/googleplay/android-developer/answer/13985936)).
- Avviso che si parla con un'intelligenza artificiale
  ([AI Act, articolo 50](https://www.goodwinlaw.com/en/insights/publications/2026/08/alerts-technology-dpc-eu-ai-act-transparency-obligations-now-in-force)).
- Eliminazione dell'account [dall'app](https://developer.apple.com/support/offering-account-deletion-in-your-app)
  e [dal web](https://support.google.com/googleplay/android-developer/answer/13327111): la pagina «Dati e
  privacy» della versione web.
- Collegamenti a informativa, termini e assistenza, se compili `PRIVACY_URL`, `TERMS_URL` e `SUPPORT_EMAIL`.
- Permessi del telefono chiesti solo quando servono, con la spiegazione.

**Da fare**

1. **Nome.** «JARVIS» è legato a marchi di altri: fai verificare che si possa usare, oppure cambialo in
   `app.config.ts`, nei testi e nelle icone.
2. **Identificativo.** Scegli `APP_IDENTIFIER` prima della prima pubblicazione: poi non si cambia più.
3. **Documenti.** Informativa sulla privacy, termini d'uso e contratto con OpenAI per il trattamento dei
   dati. [SECURITY.md](SECURITY.md#dati-personali) elenca quali dati si trattano, dove vanno e per quanto
   tempo.
4. **Server.** Uno pubblico con `EXPO_PUBLIC_API_URL`, `MAX_ACCOUNTS` più alto, email e notifiche
   configurate.
5. **Schede degli store.** Descrizione, schermate, fascia d'età, questionari sulla privacy, un account di
   prova per chi revisiona, con un server acceso e una chiave funzionante.
6. **Google Play.** Un account personale nuovo deve prima far provare l'app a
   [12 persone per 14 giorni](https://support.google.com/googleplay/android-developer/answer/14151465).
7. **Invio.** Imposta le variabili nell'ambiente `production` di EAS, poi:

   ```bash
   eas build --profile production --platform all
   eas submit --profile production --platform ios
   ```

**Da chiedere a un legale**, se il servizio è aperto ad altri: ruolo e obblighi secondo il GDPR (dati di
salute compresi, se le persone li raccontano), trasferimento dei dati fuori dall'Unione Europea, obblighi
dell'AI Act (compresa la marcatura di testi e voci generati), età minima, responsabilità per le azioni
svolte dagli agenti.

**Pagamenti.** Il server distingue già i piani `free` e `pro` con limiti diversi, ma non esiste ancora un
modo per acquistarli: negli store servirebbero gli acquisti in-app.

## Gestione

`docker compose exec db psql -U jarvis` apre il database.

```sql
-- Dare a una persona i limiti del piano pro
update users set plan = 'pro' where email = 'nome@example.com';

-- Leggere le risposte segnalate
select created_at, reason, note, content from reports order by created_at desc limit 20;

-- Chiedere di nuovo il consenso a tutti, per esempio dopo aver cambiato fornitore o informativa
update users set ai_consent_at = null;

-- Consumi di oggi
select u.email, d.tokens, d.voice_seconds
from usage_daily d join users u on u.id = d.user_id
where d.day = current_date order by d.tokens desc;
```

**Se qualcosa non va**

| Che cosa vedi                                          | Che cosa controllare                                                                                     |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| Il browser dice che il certificato non è valido        | Il dominio punta al server? Le porte 80 e 443 sono aperte? `docker compose logs caddy`                   |
| Il server non parte                                    | `docker compose logs api`: l'ultima riga dice quale variabile manca o è sbagliata                        |
| «Il servizio di intelligenza artificiale non risponde» | Chiave, credito e limite di spesa nell'account OpenAI                                                    |
| Le risposte cominciano ma non finiscono                | `docker compose ps worker`: il processo che le scrive è acceso?                                          |
| L'app non trova il server                              | L'indirizzo nella voce «Server», e che telefono e server siano sulla stessa rete                         |
| Dal browser del telefono non vanno voce o notifiche    | L'indirizzo deve iniziare con `https`; per le notifiche su iPhone, JARVIS va aperto dalla schermata Home |
| I promemoria non suonano                               | Altro → Notifiche mostra se il dispositivo le riceve; su Android anche il permesso «all'ora esatta»      |
