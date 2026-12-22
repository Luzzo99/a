---
name: freellmapi-provider
description: Integra e gestisce FreeLLMAPI in Claude Code come provider alternativo basato su modelli gratuiti. Usa questa skill quando l'utente nomina FreeLLMAPI o freellmapi, vuole avviare Claude Code con modelli gratuiti o senza abbonamento, chiede quali provider o modelli gratuiti sono disponibili, quanta quota resta, come scegliere o cambiare provider o modello del gateway, o riceve errori 401, 429, 502, 503 da un gateway FreeLLMAPI locale (porte 3001 o 31415). Non serve per altri gateway (LiteLLM, OpenRouter diretto, Bedrock) né per l'API Anthropic.
compatibility: Node.js 20 o successivo, Claude Code da terminale e un'istanza FreeLLMAPI in esecuzione e raggiungibile.
---

# FreeLLMAPI come provider di Claude Code

FreeLLMAPI è un gateway che l'utente esegue in proprio: riunisce i livelli gratuiti di molti provider e parla il protocollo Anthropic Messages, quello di Claude Code. Tutto passa dallo script di questa skill, che non stampa mai le chiavi e non modifica le impostazioni di Claude Code:

```bash
node "${CLAUDE_SKILL_DIR}/scripts/freellm.mjs" <comando>
```

## Cosa dire all'utente la prima volta

- Rispondono modelli gratuiti di terzi, non Claude, anche se il selettore mostra nomi Claude. Qualità e affidabilità sono inferiori.
- Anthropic non supporta l'uso di Claude Code con modelli non Claude: il collegamento funziona, ma senza assistenza.
- Prompt, codice e file letti arrivano ai provider, e alcuni li usano per l'addestramento. Sconsiglialo per codice riservato.
- La sessione in corso non può cambiare provider: serve una nuova sessione avviata con `launch` da un terminale sulla macchina che raggiunge il gateway. Non vale per le sessioni cloud.

## Percorso

1. **Trova il gateway:** `detect`. Prova le porte predefinite e verifica che sia davvero FreeLLMAPI prima di usare la chiave. Per un altro indirizzo: `detect --url URL --save`. Se non c'è, rimanda alla [guida di installazione](https://github.com/tashfeenahmed/freellmapi/blob/main/docs/en/install/01-install.md); non installarlo senza richiesta.
2. **Chiave:** `key status`. Se manca, chiedi all'utente di eseguire `key set` **in un terminale suo**, con il percorso completo dello script: l'inserimento è nascosto. La chiave unificata è nella dashboard di FreeLLMAPI, pagina Keys.
3. **Provider e quote:** `providers`, poi `quota`.
4. **Modello:** `models` elenca quelli pronti che supportano gli strumenti, senza i quali Claude Code non lavora.
5. **Prova:** `test --model ID`. È una richiesta vera e consuma quota: eseguila una volta, non in ciclo.
6. **Avvio:** dai all'utente il comando `launch` da eseguire nel suo terminale, perché la sessione è interattiva. `launch --dry-run` mostra la configurazione senza avviare. Tu puoi eseguire solo la forma non interattiva: `launch -- -p "richiesta"`.

Per tornare a Claude basta avviare `claude` normalmente: `launch` vale per un solo processo. Se l'utente vuole un comando fisso, proponi un alias di shell.

## Scelta di modello e provider

| Obiettivo | Opzione |
| --- | --- |
| Lasciar scegliere al gateway (consigliato) | nessuna, cioè `auto` |
| Preferire qualità, velocità o affidabilità | `--model auto:smart`, `auto:fast`, `auto:reliable` |
| Un modello preciso, su qualsiasi provider che lo offre | `--model ID` |
| Un solo provider | `--model provider:id_modello --no-fallback` |
| Un gruppo di provider scelto dall'utente | catena creata nella dashboard, poi `--model auto:<nome>` |

`id_modello` è quello usato dal provider: lo mostra `test` alla riga "Ha risposto", nella forma `provider/id_modello`. Preferisci finestre di almeno 100.000 token, perché istruzioni e strumenti di Claude Code occupano molto spazio.

## Fallback ed errori

Ci sono due livelli: il gateway passa da solo a un altro provider quando uno fallisce; se il modello scelto non risponde più, Claude Code passa a `auto` (oppure a `--fallback ID,ID`, massimo 3). Nessuno dei due arriva all'API Anthropic a pagamento.

Lo script spiega già ogni errore. Riferisci la causa e il tempo di attesa; non aggirare un limite ripetendo le richieste o creando altri account. Per i casi non chiari leggi [references/api.md](references/api.md).

## Costi: serve il consenso dell'utente

`test` e `launch` si bloccano se nel gateway è attivo un provider a pagamento, personalizzato o non classificato, perché il fallback potrebbe raggiungerlo. In quel caso:

1. Riporta quali provider e perché.
2. Proponi per prima cosa di disattivarli nella dashboard.
3. Esegui `authorize <provider>` solo dopo un sì esplicito dell'utente a quel provider e ai possibili costi. Una richiesta generica come "fallo funzionare" non è un consenso. `revoke` lo annulla.

"Gratuito" qui significa che il provider ha un livello gratuito documentato. Il gateway non sa se l'account dell'utente ha la fatturazione attiva: consiglia chiavi di account senza metodo di pagamento, o con un limite di spesa impostato.

## Chiavi

Non chiedere chiavi in chat, non leggere il file della chiave, non stampare `FREELLMAPI_API_KEY` e non scriverla in file del progetto. Le chiavi dei singoli provider si inseriscono nella dashboard, che le cifra. Se una chiave finisce in chat o in un commit, consiglia di rigenerarla.
