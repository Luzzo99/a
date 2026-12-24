# JARVIS ULTIMATE

Un assistente personale che conversa a testo e a voce, ricorda, porta a termine obiettivi con agenti
specializzati, usa strumenti e servizi collegati e svolge automazioni. L'app è per iPhone, Android e
browser; il server, il database e le chiavi restano tuoi.

## Provalo

Serve una **chiave OpenAI** ([platform.openai.com](https://platform.openai.com/api-keys), a consumo).
Senza chiave JARVIS parte in modalità demo: puoi girare l'app e usarne le funzioni, ma la voce è spenta
e le risposte non sono generate da un'intelligenza artificiale. L'app lo dichiara.

La chiave va soltanto dove indicato qui sotto. Non scriverla mai in una chat o nel codice.

### Dal browser, con il tuo account GitHub

Va bene anche dal telefono e non serve installare nulla. GitHub Codespaces avvia il progetto su un suo
computer; gli account personali hanno
[un certo numero di ore gratuite al mese](https://docs.github.com/en/billing/concepts/product-billing/github-codespaces).

1. Apri [codespaces.new/Luzzo99/a](https://codespaces.new/Luzzo99/a/tree/claude/fervent-johnson-sb79s5).
2. Incolla la chiave in `OPENAI_API_KEY`, oppure lascia vuoto per la modalità demo, e crea il codespace.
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

[`render.yaml`](render.yaml) descrive il server per [Render](https://render.com), un servizio di hosting
con un piano gratuito.

1. Crea un account su Render e collega il tuo GitHub.
2. Scegli **New**, poi **Blueprint**, e indica questo repository e il suo ramo.
3. In `OPENAI_API_KEY` incolla la chiave, oppure scrivi `demo` per provare senza.
4. Conferma e aspetta che il servizio sia attivo, poi apri il suo indirizzo `https`.
5. Crea subito il tuo account: è l'unico ammesso, dopo le iscrizioni si chiudono (`MAX_ACCOUNTS`).
6. Su iPhone, da Safari: **Condividi**, poi **Aggiungi alla schermata Home**.

Il piano gratuito basta per una prova, non per l'uso quotidiano: il server si addormenta dopo 15
minuti senza visite, quindi promemoria e automazioni partono solo mentre è sveglio, e
[il database scade dopo 30 giorni](https://render.com/docs/free).
