# Roadmap

Stati usati in tutta la documentazione:

- **Completata:** scritta e provata in automatico, anche con servizi simulati.
- **Da verificare:** scritta e provata con servizi simulati; manca la conferma con quello vero.
- **In corso:** ci si sta lavorando.
- **Bloccata:** non può proseguire senza qualcosa che ha solo il proprietario del progetto.

Il dettaglio di ogni funzione è in [TASKS.md](TASKS.md). Queste nove fasi hanno costruito la prima versione; dal
28 dicembre 2026 si lavora alle dodici tappe di [MARK3.md](MARK3.md#tappe).

| Fase                                | Stato      | Risultato                                                                            |
| ----------------------------------- | ---------- | ------------------------------------------------------------------------------------ |
| 1. Fondamenta                       | Completata | Monorepo, versioni compatibili verificate, regole di qualità                         |
| 2. Pacchetti                        | Completata | Contratto dell'API, permessi, agenti, motore AI, memoria                             |
| 3. Server                           | Completata | API, orchestratore, strumenti, automazioni, voce, sicurezza, notifiche               |
| 4. App                              | Completata | iPhone, Android e browser con lo stesso codice                                       |
| 5. Infrastruttura                   | Completata | Docker, installazione con dominio, copie cifrate, monitoraggio, controlli automatici |
| 6. Verifica del sistema intero      | In corso   | Browser, sicurezza, carico e installazione completati; prove sui telefoni in corso   |
| 7. Verifica con i servizi veri      | Bloccata   | Serve una chiave OpenAI; poi Google, notifiche push, un dominio                      |
| 8. App installata su un iPhone vero | Bloccata   | Serve chi firmi l'app: un Mac, un account Apple Developer o un programma di terzi    |
| 9. Pubblicazione sugli store        | Bloccata   | Servono account degli store, nome utilizzabile, documenti legali                     |

## Che cosa serve dal proprietario

1. **Una chiave OpenAI**, da inserire nel server e mai in una chat. Con la chiave si esegue la
   [prima prova vera](TESTING.md#prima-prova-con-una-chiave-vera).
2. **Un Mac o un account Apple Developer**, per l'app installata su iPhone; in alternativa un programma di
   terzi: [come fare](DEPLOYMENT.md#lapp-sul-telefono).
3. **Un server con un dominio**, per usarlo ogni giorno con promemoria e automazioni sempre attivi.
4. **Scelte per la pubblicazione**: nome, licenza del codice, informativa e termini
   ([elenco completo](DEPLOYMENT.md#pubblicazione-sugli-store)).

## Dopo la prima versione

In ordine di utilità. Nessuna di queste funzioni compare nell'app finché non esiste.

1. Accesso a due fattori e con Apple o Google.
2. Allegare foto e file direttamente a un messaggio.
3. Acquisto del piano pro dagli store.
4. Altri servizi collegati: Outlook, Microsoft 365, Slack, Notion.
5. Widget e comandi rapidi per iPhone e Android.
6. Altre lingue oltre a italiano e inglese.
7. Verifica di sicurezza indipendente, prima di aprire il servizio al pubblico.
