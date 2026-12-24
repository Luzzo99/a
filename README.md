# JARVIS ULTIMATE

Un assistente personale che conversa a testo e a voce, ricorda, porta a termine obiettivi con agenti
specializzati, usa strumenti e servizi collegati e svolge automazioni. L'app è per iPhone, Android e
browser; il server, il database e le chiavi restano tuoi.

## Provalo

Serve una **chiave OpenAI** ([platform.openai.com](https://platform.openai.com/api-keys), a consumo).
Senza chiave JARVIS parte in modalità demo: puoi girare l'app e usarne le funzioni, ma la voce è spenta
e le risposte non sono generate da un'intelligenza artificiale. L'app lo dichiara.

La chiave va soltanto nella configurazione del server. Non scriverla mai in una chat o nel codice.

### Sul computer, con un comando

Servono [Node.js](https://nodejs.org) 22.18 o successivo e [pnpm](https://pnpm.io/installation).

```bash
git clone https://github.com/Luzzo99/a.git jarvis
cd jarvis
pnpm start
```

Poi apri <http://localhost:3000>. La prima volta scarica le librerie e prepara l'app, in qualche minuto.
Per usare la chiave crea il file `apps/backend/.env` con una riga: `OPENAI_API_KEY=la-tua-chiave`.

Dal telefono, sulla stessa rete Wi-Fi, apri l'indirizzo che compare nel terminale. I browser però
concedono il microfono solo agli indirizzi `https`: per parlare con JARVIS dal telefono serve la
versione online, o l'app installata.

### Sul computer, con Docker

```bash
echo "OPENAI_API_KEY=la-tua-chiave" > .env   # facoltativo
docker compose up --build
```

Poi apri <http://localhost:3000>.

### Online, anche solo dal telefono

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
