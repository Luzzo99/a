# API verificate

Verifica del 2026-12-22 sul codice di `tashfeenahmed/freellmapi` (commit `88b1b37`) e sulla documentazione di Claude Code. Il progetto cambia spesso: se un comportamento non torna, `GET /v1/openapi.json` descrive la versione installata.

## FreeLLMAPI

Porta 3001 per server e Docker; 31415 per l'app desktop, che prova le successive se è occupata.

| Endpoint | Autenticazione | Uso |
| --- | --- | --- |
| `GET /v1/openapi.json` | nessuna | `info.title` = `FreeLLMAPI`, per l'identificazione |
| `GET /livez`, `GET /readyz` | nessuna | stato; `readyz` dà 503 con `reason` se nessun provider è pronto |
| `POST /v1/messages`, `/v1/messages/count_tokens` | chiave unificata | protocollo Anthropic, anche in streaming e con strumenti |
| `GET /v1/models` | chiave unificata | `execution_status` (`ready`, `needsKey`, `exhausted`), `context_window`, `supported_parameters` |
| `GET /v1/providers` | chiave unificata | `healthy`, `rate_limited`, `invalid`, `unknown`; `resume_at`; `requests_remaining_pct` |
| `GET /v1/quota-forecast` | chiave unificata | richieste residue per pool, `low_balance`, reset |
| `GET /v1/usage` | chiave unificata | consumo del mese e tetti per chiave |
| `POST /mcp` (`list_models`) | chiave unificata | provider di ogni modello; disattivato nelle nuove installazioni |
| `/api/*` | sessione della dashboard | chiavi dei provider, catene, impostazioni: lo script non le usa |

La chiave è accettata come `Authorization: Bearer` o `x-api-key`. Le chiavi di profilo (`sk-cp-…`) fanno inferenza ma non leggono provider, quote e consumi.

Limiti da conoscere:

- Nessun campo indica se un modello è gratuito: la classificazione è nello script (`FREE`, `PAID`), ricavata da `docs/en/providers/01-supported-platforms.md`. Ciò che manca è trattato come non gratuito.
- `/v1/models` raggruppa lo stesso modello tra provider: `owned_by` è `freellmapi` e non rivela chi risponde. Lo dice l'header `X-Routed-Via`.
- `provider:id_modello` funziona nelle richieste ma non compare nell'elenco.
- Le quote sono note solo se il provider le comunica. Assente non vuol dire illimitata.

### Errori

| Stato e codice | Significato |
| --- | --- |
| 401 | chiave unificata errata |
| 404 `model_not_found` | modello rimosso o disabilitato |
| 413 `context_length_exceeded` | richiesta troppo grande per i modelli disponibili |
| 422 `no_tools_model`, `no_vision_model` | nessun modello con la capacità richiesta |
| 429 `rate_limit_exceeded` | candidati tutti al limite; vedi `Retry-After` |
| 429 `quota_exceeded` | tetto mensile impostato sulle chiavi |
| 502 `provider_authentication_failed` | chiavi dei provider rifiutate, non quella unificata |
| 502 `upstream_failed` | errori dei provider |
| 503 `no_providers_configured`, `provider_degraded`, `upstream_unhealthy` | nessun provider utilizzabile ora |

`X-Fallback-Trail` elenca i tentativi falliti prima della risposta.

## Claude Code

| Variabile | Perché |
| --- | --- |
| `ANTHROPIC_BASE_URL` | origine senza `/v1`: Claude Code aggiunge il percorso |
| `ANTHROPIC_AUTH_TOKEN` | chiave unificata; ha effetto al posto del login claude.ai |
| `ANTHROPIC_MODEL`, `ANTHROPIC_DEFAULT_{FABLE,OPUS,SONNET,HAIKU}_MODEL`, `CLAUDE_CODE_SUBAGENT_MODEL` | tutte le richieste, anche in background, usano il modello scelto |
| `CLAUDE_CODE_MAX_CONTEXT_TOKENS` | per gli ID sconosciuti Claude Code presume 1M di token |
| `CLAUDE_CODE_AUTO_COMPACT_WINDOW` | compattazione; minimo accettato 100.000 |
| `CLAUDE_CODE_AUTO_MODE_SERVER=0` | la revisione lato server della modalità auto non esiste dietro il gateway; dal 16 febbraio 2027 le versioni da 2.1.345 ignorano questo valore fuori dalle sessioni cloud |
| `CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY=1` | popola `/model`, ma solo con ID che contengono `claude` o `anthropic` |

- Il blocco `env` di un file di impostazioni prevale sulle variabili della shell. Per questo `launch` passa la configurazione con `--settings` e si ferma se trova altre credenziali nei file.
- Con un gateway non sono disponibili Remote Control e dettatura vocale.
- `freellmapi setup-claude`, il comando ufficiale del progetto, scrive invece la chiave in chiaro in `settings.json` e cambia tutte le sessioni.

Fonti: [REST API](https://github.com/tashfeenahmed/freellmapi/blob/main/docs/en/api/01-rest-api.md), [piattaforme](https://github.com/tashfeenahmed/freellmapi/blob/main/docs/en/providers/01-supported-platforms.md), [gateway LLM](https://code.claude.com/docs/en/llm-gateway), [connessione](https://code.claude.com/docs/en/llm-gateway-connect), [modelli](https://code.claude.com/docs/en/model-config), [variabili](https://code.claude.com/docs/en/env-vars).
