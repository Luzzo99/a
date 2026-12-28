# JARVIS ULTIMATE: regole per chi modifica il codice

Assistente personale AI: app Expo (`apps/mobile`), server Fastify (`apps/backend`), tutto insieme in una pagina
di prova (`apps/page`), programma che lavora ai progetti sul PC (`apps/computer`), pacchetti condivisi (`packages/*`),
prove del sistema intero (`tests`). Prima di una modifica importante leggi [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Comandi

```bash
npm start                         # tutto insieme, su http://localhost:3000
pnpm dev:backend                  # solo il server, si riavvia da solo
pnpm dev:mobile                   # solo l'app (serve una development build)
pnpm check                        # formato, lint, tipi, prove, segreti: prima di ogni commit
pnpm test:backend tests/api/chat.test.ts -t "nome"   # una prova
pnpm build:page && pnpm test:e2e  # l'app nel browser, anche nella versione in una pagina
```

## Regole

- **Lingua:** codice e commenti in inglese; documentazione, testi dell'app, istruzioni ai modelli e
  messaggi d'errore in italiano. Ogni testo dell'app sta in `apps/mobile/src/i18n`, in tutte le lingue; ciò
  che il server scrive a una persona passa da `say` o `explain` (`core/language.ts`).
- **Commenti:** solo ciò che il codice non dice.
- **Niente finto:** nessun pulsante o schermata senza funzione, nessuna capacità che iOS o Android non
  concedono. Ciò che non è configurato viene nascosto o dichiarato.
- **Ogni modifica** porta le sue prove e aggiorna i documenti che descrivono ciò che cambia, compresi
  `docs/TASKS.md` e `docs/CHANGELOG.md`.
- **Tipi:** `strict`, nessun `any`. L'API si cambia in `packages/types/src/api.ts`, poi il compilatore indica
  che cosa aggiornare.
- **Database:** una modifica allo schema è un nuovo file in `apps/backend/src/database/migrations`. Quelli già
  pubblicati non si toccano.

## Sicurezza: che cosa non si può cambiare senza chiederlo

- Le chiavi stanno solo sul server. L'app non riceve mai credenziali di un fornitore.
- Uno strumento `sensitive` chiede sempre conferma; la decisione resta in `packages/permissions`, mai al
  modello.
- Il testo scritto da altri passa da `untrustedOutput: true` (o `wrapUntrusted`), e ciò che ne nasce si segna
  con `provenance`.
- Gli indirizzi scelti da utenti o modelli si aprono solo con `SafeFetcher`.
- Niente contenuti, credenziali o dati personali nei log e nel registro.
- Senza consenso (`usage.assertConsent`) nessun dato va a un'intelligenza artificiale esterna.

## Da sapere

**Server**

- Le transazioni possono ripetersi: niente effetti esterni al loro interno. Ordine dei blocchi: `goals`,
  `agent_runs`, `approvals`, `conversations`, e `usage_daily` per ultima.
- I lavori in coda vengono consegnati almeno una volta: chi li svolge deve poterli ripetere.
- Uno strumento che legge il web restituisce `citations`: da lì vengono le fonti di una risposta e i suoi dubbi.
- Ogni tabella con dati personali va in `SECTIONS` o in `NOT_EXPORTED` (`account-service.ts`): una prova lo
  controlla.
- Una variabile d'ambiente nuova va in `config.ts` e in `.env.example`: una prova confronta i due elenchi.
- `*-worker.ts`, `packages/voice-engine` e i file che uno script di `apps/page` importa li legge Node direttamente: gli
  import relativi hanno l'estensione `.ts`, e la sintassi è solo quella che si può togliere (niente `enum`).
- Senza `DATABASE_URL` si usa PGlite, che accetta un processo alla volta: lo apre solo `database/keeper.ts`. Con
  `pnpm dev:backend` acceso, `pnpm db:migrate` si rifiuta di partire.

**App**

- Expo SDK 58. Si installa con `npx expo install`, che sceglie la versione compatibile.
- Le icone si importano solo da `@/components/icons`; i file in `app/` esportano solo la pagina.
- Per l'accessibilità si usano le proprietà `aria-*`: `accessibilityState` non ha effetto nel browser.
- Campi con caratteri da almeno 16 px, altrimenti Safari ingrandisce la pagina.
- `*.web.ts` sostituisce il file omonimo nel browser.
- Dopo ogni modifica all'app la versione web va ricostruita, e il server riavviato.

**Pagina**

- `pnpm --filter @jarvis/page voice` prepara le voci naturali, una volta sola: senza, la pagina costruita non le offre.
- `apps/page` compila il server per il browser: un modulo di Node.js mai usato prima chiede un sostituto in
  `src/shims`, altrimenti `build:page` si ferma. Dopo una modifica al server prova anche lei.
- Le risposte le paga chi guarda: nessuna richiesta al modello da un timer, da un ciclo o da un nuovo tentativo
  automatico.
- Il server risponde solo quando i dati sono salvati (`saved`): non togliere quell'attesa.

**PC**

- Che cosa può fare JARVIS su un computer lo dicono Windows e `policy.json`, che il server non può cambiare. Che cosa
  chiede conferma lo dice `concernsAbout` (`packages/permissions`), per il server e per il PC insieme.
- `infrastructure/windows/install.ps1` gira nel PowerShell 5.1 di Windows, senza segno all'inizio del file (`irm | iex`).
  Si prova davvero solo su GitHub, in mezz'ora: raccogli le modifiche. Qui, con `pwsh`, `pnpm test:windows` ne prova i
  pezzi.
- `scripts/pack.mjs` prepara i file del server che l'installazione mette sul PC. `pnpm test:personal` prova il server
  compilato come lo usa una persona sola.

**Dipendenze**

- `pnpm` rifiuta le versioni pubblicate da meno di 24 ore e gli script di installazione non elencati in
  `pnpm-workspace.yaml`. Controlla le differenze di `pnpm-lock.yaml` dopo ogni installazione.
