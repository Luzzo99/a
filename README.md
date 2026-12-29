# JARVIS ULTIMATE

Un assistente personale che conversa a testo e a voce, ricorda, porta a termine obiettivi con agenti
specializzati, usa strumenti e servizi collegati e svolge automazioni. L'app è per iPhone, Android e
browser; il server, il database e le chiavi restano tuoi.

[Provalo](#provalo) · [Che cosa sa fare](#che-cosa-sa-fare) · [Stato](#stato) ·
[Sviluppo](#sviluppo) · [Documentazione](#documentazione)

## Provalo

Il modo più rapido, anche dal telefono, è la versione in una pagina: non chiede né chiavi né
installazioni, ma non ha tutto. Per la versione completa serve una **chiave OpenAI**
([platform.openai.com](https://platform.openai.com/api-keys), a consumo). Senza chiave parte in modalità demo:
puoi girare l'app e usarne le funzioni, ma la voce è spenta e le risposte non sono generate da
un'intelligenza artificiale. L'app lo dichiara.

La chiave va soltanto dove indicato qui sotto. Non scriverla mai in una chat o nel codice.

### In una pagina

App, server e database stanno in una pagina privata di [claude.ai](https://claude.ai) e girano nel browser di
chi la apre. Risponde Claude, con l'account di chi guarda e nei limiti del suo piano.

1. Apri il link della pagina, che ha solo chi l'ha creata:
   [così se ne crea una](docs/DEPLOYMENT.md#jarvis-in-una-pagina).
2. Scrivi il tuo nome e dai il consenso.
3. Alla prima domanda claude.ai chiede il permesso di usare Claude: consenti.

**Per parlargli** tocca il nucleo: ti ascolta, capisce dalle pause quando hai finito e risponde a voce. La prima volta
claude.ai chiede il permesso di usare il microfono e poi riapre la pagina: tocca di nuovo il nucleo. Serve Safari,
Chrome o Edge: nell'app di Claude il microfono non è concesso, e si usa quello della tastiera. Se non lo senti, alza il
volume e togli la modalità silenziosa. La sua voce si scarica da Altro → Voce e personalità, e da Altro → Ehi Siri si
prepara il comando rapido che lo apre dicendo «Ehi Siri, parla con JARVIS».

Mancano le notifiche a pagina chiusa e i servizi collegati. I dati restano solo in quel browser, che può cancellarli.

### Sul tuo PC con Windows

È la versione completa, e con un piano Claude non c'è altro da pagare: server, dati e voce restano sul tuo PC, lo apri
dall'iPhone ovunque sei, e può lavorare ai tuoi progetti con Claude Code.

1. Premi il tasto Windows, scrivi `PowerShell` e aprilo.
2. Incolla questa riga e premi Invio. Quando Windows chiede il permesso, rispondi **Sì**.

   ```powershell
   irm https://raw.githubusercontent.com/luzzo99/a/claude/fervent-johnson-sb79s5/infrastructure/windows/install.ps1 | iex
   ```

3. Rispondi alle domande. Prima di cominciare ti elenca ciò che cambierà sul computer, e aspetta il tuo sì.
4. Quando serve si apre il browser: per accedere a Claude e a Tailscale, e per creare il tuo account di JARVIS.
5. Sull'iPhone installa Tailscale dall'App Store e accedi con lo stesso account. Inquadra il codice che compare sul
   PC, poi in Safari tocca **Condividi → Aggiungi alla schermata Home**.

La stessa riga, più avanti, lo aggiorna. Che cosa mette sul PC, che cosa può toccare e come si toglie è in
[DEPLOYMENT.md](docs/DEPLOYMENT.md#un-pc-con-windows). _È provato su due Windows di GitHub, non ancora su un PC di casa._

### Dal browser, con il tuo account GitHub

Va bene anche dal telefono e non serve installare nulla. GitHub Codespaces avvia il progetto su un suo
computer; gli account personali hanno
[un certo numero di ore gratuite al mese](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces).

1. Apri [codespaces.new/Luzzo99/a](https://codespaces.new/Luzzo99/a/tree/claude/fervent-johnson-sb79s5).
2. In **Branch** deve comparire `claude/fervent-johnson-sb79s5`: se c'è altro, sceglilo. Incolla la chiave in
   `OPENAI_API_KEY`, oppure lascia vuoto per la modalità demo, e premi **Create codespace**.
3. Aspetta qualche minuto, finché nel terminale compare «JARVIS è pronto».
4. Apri l'indirizzo indicato, oppure **Open in Browser** nell'avviso che compare.

L'indirizzo funziona solo nel browser in cui hai fatto l'accesso a GitHub. Il codespace si ferma da solo
quando non lo usi: per riprendere, riaprilo da [github.com/codespaces](https://github.com/codespaces).

### Sul computer, con un comando

Serve [Node.js](https://nodejs.org) 22.18 o successivo. Scarica il progetto, apri il terminale nella sua
cartella e scrivi:

```bash
npm start
```

Poi apri <http://localhost:3000>. La prima volta scarica le librerie e prepara l'app, in qualche minuto.
Per usare la chiave crea il file `apps/backend/.env` con una riga: `OPENAI_API_KEY=la-tua-chiave`.

Dal telefono, sulla stessa rete Wi-Fi, apri l'altro indirizzo che compare nel terminale. I browser però
concedono il microfono solo agli indirizzi `https`: per parlare con JARVIS dal telefono scegli uno degli
altri modi, o l'app installata.

### Sul computer, con Docker

```bash
echo "OPENAI_API_KEY=la-tua-chiave" > .env   # facoltativo
docker compose up --build
```

Poi apri <http://localhost:3000>.

### Sempre online

[Render](https://render.com) è un servizio di hosting con un piano gratuito: prepara da solo server e
database seguendo [`render.yaml`](render.yaml). Si fa tutto dal browser, anche quello del telefono.

1. Apri
   [render.com/deploy](https://render.com/deploy?repo=https://github.com/Luzzo99/a/tree/claude/fervent-johnson-sb79s5)
   e accedi con il tuo account GitHub.
2. In `OPENAI_API_KEY` incolla la chiave, oppure scrivi `demo` per provare senza.
3. Conferma e aspetta che il servizio sia attivo, poi apri il suo indirizzo `https`.
4. Crea subito il tuo account: è l'unico ammesso, dopo le iscrizioni si chiudono (`MAX_ACCOUNTS`).
5. Su iPhone, da Safari: **Condividi** (nelle versioni recenti è nel menu **•••**), poi **Aggiungi alla
   schermata Home**. Aprilo da lì, accedi di nuovo e in **Altro → Notifiche** attiva le notifiche: i promemoria
   arrivano anche a JARVIS chiuso.

Il piano gratuito basta per una prova, non per l'uso quotidiano: il server si addormenta dopo 15
minuti senza visite, quindi promemoria e automazioni partono solo mentre è sveglio, e
[il database scade dopo 30 giorni](https://render.com/docs/free).

### App installata sul telefono

Per Android c'è un'app già pronta. Su iPhone Apple fa installare solo app firmate: serve un Mac con Xcode, un
account Apple Developer, oppure un programma di terzi che firmi il file costruito da GitHub. Tutti i modi, con
le avvertenze, sono in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#lapp-sul-telefono).

## Che cosa sa fare

- **Conversare** a testo e a voce, senza premere nulla mentre si parla e con la possibilità di interromperlo: in tempo
  reale con OpenAI, altrimenti con il riconoscimento vocale del browser o, se JARVIS è sul tuo computer, con il suo, che
  non manda la voce a nessuno. Legge da solo le risposte, anche nelle chat scritte, con una voce sua, naturale e gratuita,
  che lavora sul posto (o con una delle altre dieci), e ti chiama «signore» finché non scegli altro. Dall'iPhone si apre
  anche con «Ehi Siri, parla con JARVIS» o con il tasto Azione; se sta sul tuo computer o su un server risponde anche a
  «Ehi Siri, chiedi a JARVIS», senza aprirsi. Cronologia, ricerca, dettatura.
- **Guardare:** gli mandi una foto o un documento e gli chiedi che cosa c'è dentro.
- **Cercare sul web** e dire da dove viene ogni risposta: che sito è, se ha letto la pagina, quali indirizzi e prezzi
  sono da verificare. Confronta i prezzi e conserva le ricerche.
- **Ricordare** fatti, preferenze e progetti. I ricordi si leggono, si correggono e si eliminano.
- **Imparare:** correggi una risposta e la volta dopo ne tiene conto. Nota ciò che va male, che è rimasto a metà o che
  fai sempre allo stesso modo, e propone una soluzione.
- **Portare a termine obiettivi:** pianifica, affida i passi a undici agenti (più quelli che crei tu),
  controlla i risultati, riprova e consegna una sintesi.
- **Lavorare in squadra:** durante una risposta consulta gli specialisti che servono, anche insieme, e unisce ciò
  che trovano. Fa i conti sulle tue tabelle e li disegna in un grafico.
- **Organizzare la giornata:** agenda con impegni, scadenze e calendari collegati, note scritte o dettate, riepilogo
  da ascoltare o da ricevere ogni mattina.
- **Agire da solo quando serve:** promemoria, attività programmate, avvio da altri servizi.
- **Usare strumenti:** web, documenti, finanze, codice, Google Calendar, Gmail, Contatti, Drive, Home
  Assistant, calendario e contatti del telefono, API tue.
- **Programmare sul tuo PC:** corregge un errore, aggiunge una funzione o crea un'applicazione con Claude Code,
  PowerShell e Git, fa girare le prove e ti dice che cosa ha cambiato. Lavora con un account Windows suo, che vede solo
  le cartelle che scegli; un tasto ferma tutto, un altro rimette i file com'erano.
- **Chiedere prima di agire.** Tre modalità: manuale, assistita, autonoma controllata. Inviare un'email o
  aprire una serratura richiede sempre un sì.

## Stato

Versione 0.1.0. L'intero sistema è provato in automatico: oltre 3.000 prove su server, app, browser,
sicurezza, carico e installazione. **Non è ancora stato provato con una chiave OpenAI vera né su un telefono
vero:** per farlo servono una chiave e un telefono, che ha solo chi possiede il progetto. Lo stato di ogni
funzione è in [docs/TASKS.md](docs/TASKS.md).

## Sviluppo

Servono [Node.js](https://nodejs.org) 22.18 o successivo e [pnpm](https://pnpm.io) 10.28.

```bash
pnpm install
pnpm dev:backend     # il server, con un database incorporato
pnpm check           # formato, lint, tipi, prove, segreti
```

| Cartella         | Contenuto                                                |
| ---------------- | -------------------------------------------------------- |
| `apps/mobile`    | L'app per iPhone, Android e browser (React Native, Expo) |
| `apps/backend`   | Il server (Fastify, PostgreSQL, Redis)                   |
| `apps/page`      | Tutto JARVIS in una pagina, per provarlo                 |
| `packages`       | Contratto dell'API, permessi, agenti, motore AI, memoria |
| `infrastructure` | Docker, installazione, copie di sicurezza, monitoraggio  |
| `tests`          | Prove del sistema intero                                 |
| `docs`           | Documentazione                                           |

## Documentazione

- [ARCHITECTURE.md](docs/ARCHITECTURE.md): com'è fatto, perché, come estenderlo
- [DEPLOYMENT.md](docs/DEPLOYMENT.md): installarlo, collegare i servizi, portarlo sui telefoni e negli store
- [SECURITY.md](docs/SECURITY.md): difese, dati personali, rischi che restano
- [TESTING.md](docs/TESTING.md): che cosa è provato, come, con quali risultati
- [MARK3.md](docs/MARK3.md): la trasformazione in corso, che cosa manca e in quale ordine
- [ROADMAP.md](docs/ROADMAP.md) e [TASKS.md](docs/TASKS.md): fasi e stato di ogni funzione
- [CHANGELOG.md](docs/CHANGELOG.md): che cosa cambia tra una versione e l'altra
- [CLAUDE.md](CLAUDE.md): regole per chi modifica il codice, persone o agenti

## Licenza

Il proprietario non ha ancora scelto una licenza: senza, il codice si può leggere ma tutti i diritti
restano riservati.

Le voci naturali non sono nel repository: chi le vuole le scarica. Sono i modelli
[Supertonic 3](https://github.com/supertone-inc/supertonic) di Supertone Inc., che JARVIS rende più veloci. La loro
[licenza](https://huggingface.co/Supertone/supertonic-3/blob/main/LICENSE), la BigScience Open RAIL-M, vieta alcuni usi:
per esempio imitare qualcuno senza il suo consenso. Chi distribuisce JARVIS con le voci deve consegnarla insieme a loro
e pretendere gli stessi divieti: prima va letta per intero.

Neanche il modello dell'ascolto privato è nel repository. È [Parakeet TDT 0.6B v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3)
di NVIDIA, con licenza [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/deed.it), nella versione ridotta preparata da
[sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx). Chi lo distribuisce deve dire di chi è, dare l'indirizzo della
licenza e avvertire che è stato ridotto: il file `NOTICE`, che JARVIS gli scrive accanto, lo fa già.
