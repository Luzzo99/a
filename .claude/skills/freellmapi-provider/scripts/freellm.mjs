#!/usr/bin/env node
// FreeLLMAPI <-> Claude Code helper. No dependencies, Node >= 20.
// Never prints key material, never edits Claude Code settings files.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';

const CONFIG_DIR = process.env.FREELLMAPI_PROVIDER_HOME
  || path.join(os.homedir(), '.config', 'freellmapi-provider');
const KEY_FILE = path.join(CONFIG_DIR, 'key');
const CONFIG_FILE = path.join(CONFIG_DIR, 'config.json');
// 3001: server/Docker default. 31415+: desktop app, which scans upwards on conflict.
const DEFAULT_URLS = [3001, 31415, 31416, 31417].map(p => `http://127.0.0.1:${p}`);
const MIN_COMPACT_WINDOW = 100_000; // Claude Code rejects smaller auto-compact windows
const TIGHT_WINDOW = 60_000;

// Funding policy, from FreeLLMAPI docs/en/providers/01-supported-platforms.md.
// The gateway API exposes no free/paid flag, so anything not listed as free
// needs the user's authorization (fail closed).
const FREE = new Set(('google groq cerebras zro electronhub experiential bai anyapi powertokens puter cheapllm '
  + 'llmkiwi tokenreply radeon nvidia mistral openrouter cohere cloudflare zhipu ollama kilo pollinations llm7 '
  + 'huggingface ovh agnes siliconflow routeway bazaarlink aion requesty navy nara sealion orcarouter unorouter '
  + 'xkiro modelscope volcengine longcat xfyun aihorde inferbase simplellm '
  // Work without an account: web search (parallel, keenable) and decision-only services.
  + 'parallel keenable halx aisense classifierdev tanod').split(' '));
const PAID = {
  opencode: 'solo modelli a pagamento (il roster gratuito è riservato al client OpenCode)',
  reka: 'richiede credito prepagato per i nuovi account',
  ainative: 'solo piani a pagamento',
  sail: 'richiede un metodo di pagamento; oltre i 5 $/mese di credito addebita il consumo',
  qianfan: 'fatturazione a consumo attiva sull\'account',
  sambanova: 'livello gratuito ritirato',
  custom: 'endpoint definito dall\'utente: il costo non è verificabile',
};

class CliError extends Error {}
const fail = msg => { throw new CliError(msg); };

// ── Output ────────────────────────────────────────────────────────────────
let activeKey = '';
export function redact(text) {
  let s = String(text);
  if (activeKey) s = s.split(activeKey).join('[chiave nascosta]');
  return s
    .replace(/\b(freellmapi-)[0-9a-f]{16,}/gi, '$1[nascosta]')
    .replace(/\b(sk-|gsk_|AIza|hf_|nvapi-|csk-)[A-Za-z0-9_-]{8,}/g, '$1[nascosta]')
    // Gateway text is untrusted: drop terminal control characters.
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}
const out = s => process.stdout.write(redact(s) + '\n');
const warn = s => process.stderr.write(redact(`ATTENZIONE: ${s}`) + '\n');

// ── Local state ───────────────────────────────────────────────────────────
function readConfig() {
  let raw;
  try { raw = fs.readFileSync(CONFIG_FILE, 'utf8'); } catch { return {}; }
  try { return JSON.parse(raw); } catch { return fail(`${CONFIG_FILE} non è JSON valido.`); }
}
function writePrivate(file, content) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
const saveConfig = c => writePrivate(CONFIG_FILE, JSON.stringify(c, null, 2) + '\n');

function loadKey({ optional = false } = {}) {
  let key = process.env.FREELLMAPI_API_KEY?.trim();
  let source = 'FREELLMAPI_API_KEY';
  if (!key && fs.existsSync(KEY_FILE)) {
    if (process.platform !== 'win32' && (fs.statSync(KEY_FILE).mode & 0o077)) {
      fail(`${KEY_FILE} è leggibile da altri utenti. Esegui: chmod 600 "${KEY_FILE}"`);
    }
    key = fs.readFileSync(KEY_FILE, 'utf8').trim();
    source = KEY_FILE;
  }
  if (!key) {
    if (optional) return null;
    fail('Chiave unificata assente. In un terminale tuo (non nella chat) esegui: freellm.mjs key set');
  }
  activeKey = key;
  return { key, source };
}

// ── Endpoint ──────────────────────────────────────────────────────────────
export function normalizeUrl(value) {
  let u;
  try { u = new URL(value); } catch { fail(`URL non valido: ${value}`); }
  if (!/^https?:$/.test(u.protocol)) fail('L\'URL deve usare http o https.');
  if (u.username || u.password || u.search || u.hash) fail('L\'URL non deve contenere credenziali, query o frammenti.');
  // Claude Code appends /v1/messages itself.
  return u.origin + u.pathname.replace(/\/+$/, '').replace(/\/v1$/i, '');
}
export function isLoopback(url) {
  const h = new URL(url).hostname;
  return h === 'localhost' || h === '[::1]' || /^127(\.\d{1,3}){3}$/.test(h);
}
async function http(url, { key, method = 'GET', body, timeout = 10_000 } = {}) {
  const headers = {};
  if (key) headers.authorization = `Bearer ${key}`;
  if (body) Object.assign(headers, { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' });
  // redirect: manual, so the key can never follow a redirect to another host.
  const res = await fetch(url, {
    method, headers, redirect: 'manual', signal: AbortSignal.timeout(timeout),
    body: body && JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, json };
}
// Unauthenticated on purpose: the key is sent only once the server is identified.
async function identify(url) {
  try {
    const spec = await http(`${url}/v1/openapi.json`, { timeout: 2500 });
    if (spec.json?.info?.title !== 'FreeLLMAPI') return null;
    const [live, ready] = await Promise.all([
      http(`${url}/livez`, { timeout: 2500 }), http(`${url}/readyz`, { timeout: 2500 }),
    ]);
    return { url, version: live.json?.version ?? spec.json.info.version, live: live.status === 200,
      ready: ready.status === 200, reason: ready.json?.reason ?? null };
  } catch { return null; }
}
async function findGateway(opts) {
  const explicit = opts.url || process.env.FREELLMAPI_URL || readConfig().url;
  const candidates = explicit ? [normalizeUrl(explicit)] : DEFAULT_URLS;
  for (const url of candidates) {
    if (!isLoopback(url) && url.startsWith('http:') && !opts['allow-insecure-http']) {
      fail(`${url} è remoto e senza TLS: la chiave viaggerebbe in chiaro. Usa https, un tunnel SSH, o --allow-insecure-http su una rete fidata.`);
    }
  }
  const found = (await Promise.all(candidates.map(identify))).filter(Boolean);
  if (!found.length) {
    fail(`Nessun FreeLLMAPI trovato su: ${candidates.join(', ')}. Avvialo, oppure indica l'indirizzo con --url.`);
  }
  if (found.length > 1) warn(`Trovati più gateway (${found.map(g => g.url).join(', ')}); uso ${found[0].url}. Scegli con --url.`);
  return found[0];
}
async function connect(opts) {
  const gw = await findGateway(opts);
  const { key, source } = loadKey();
  return { gw, key, source };
}
async function api(ctx, route) {
  const r = await http(ctx.gw.url + route, { key: ctx.key });
  if (r.status !== 200 || !r.json) fail(explain(r));
  return r.json;
}

// ── Errors ────────────────────────────────────────────────────────────────
const BY_CODE = {
  no_providers_configured: 'Nessun provider configurato: aggiungi una chiave gratuita nella dashboard, pagina Keys.',
  provider_authentication_failed: 'Le chiavi dei PROVIDER sono rifiutate (non quella unificata): ricontrollale nella dashboard.',
  provider_checkin_required: 'Il provider richiede un check-in manuale sul suo sito.',
  quota_exceeded: 'Budget mensile delle chiavi esaurito: attendi il reset o usa un altro provider.',
  rate_limit_exceeded: 'Tutti i modelli candidati sono al limite: attendi il reset o usa il modello auto.',
  context_length_exceeded: 'Conversazione troppo lunga: usa /compact oppure un modello con finestra più ampia.',
  no_tools_model: 'Nessun modello disponibile supporta gli strumenti, indispensabili a Claude Code.',
  no_vision_model: 'Nessun modello con visione disponibile: abilitane uno o togli l\'immagine.',
  model_not_found: 'Modello non più disponibile: scegline un altro con models.',
  provider_degraded: 'Provider degradato: riprova più tardi o usa auto.',
  upstream_unhealthy: 'Troppi errori dai provider: riprova più tardi.',
  upstream_failed: 'I provider hanno fallito: riprova o cambia modello.',
};
const BY_STATUS = {
  401: 'Chiave unificata non valida o rigenerata: reimpostala con key set.',
  402: 'Il provider chiede un pagamento: non procedere senza autorizzazione.',
  403: 'Accesso negato: serve la chiave unificata, non una chiave di profilo (sk-cp-…).',
  404: 'Endpoint o modello inesistente: aggiorna FreeLLMAPI o controlla l\'ID con models.',
  413: BY_CODE.context_length_exceeded,
  429: BY_CODE.rate_limit_exceeded,
  502: BY_CODE.upstream_failed,
  503: 'Nessun provider utilizzabile ora: guarda providers.',
};
export function explain({ status, headers, json }) {
  if (status >= 300 && status < 400) return `HTTP ${status}: redirect non seguito per non esporre la chiave. Usa l'URL finale.`;
  const err = json?.error ?? {};
  const parts = [`HTTP ${status}${err.code ? ` (${err.code})` : ''}: ${BY_CODE[err.code] ?? BY_STATUS[status] ?? 'Errore del gateway.'}`];
  const retry = headers?.get('retry-after');
  if (retry) parts.push(`Riprova tra ${retry} s.`);
  if (headers?.get('x-block-cause')) parts.push(`Causa: ${headers.get('x-block-cause')}.`);
  if (err.message) parts.push(`Dettaglio: ${String(err.message).slice(0, 400)}`);
  return parts.join('\n  ');
}

// ── Funding guard ─────────────────────────────────────────────────────────
export function funding(platform) {
  if (Object.hasOwn(PAID, platform)) return { free: false, why: PAID[platform] };
  if (FREE.has(platform)) return { free: true, why: 'livello gratuito documentato' };
  return { free: false, why: 'non classificato: verifica il piano sul sito del provider' };
}
export function blockedProviders(providers, authorized = []) {
  return providers.filter(p => !funding(p.platform).free && !authorized.includes(p.platform));
}
async function guardFunding(ctx) {
  if (!ctx.gw.ready) {
    fail(`Il gateway non ha provider pronti (${ctx.gw.reason ?? 'motivo non indicato'}). ${ctx.gw.reason === 'no_upstreams_configured' ? BY_CODE.no_providers_configured : 'Dettagli: providers'}`);
  }
  const { providers } = await api(ctx, '/v1/providers');
  const blocked = blockedProviders(providers, readConfig().authorized);
  if (blocked.length) {
    // auto and same-model failover can reach any enabled provider, so the check
    // covers all of them, not just the one behind the chosen model.
    fail('Bloccato: questi provider attivi possono generare costi:\n'
      + blocked.map(p => `  - ${p.platform}: ${funding(p.platform).why}`).join('\n')
      + '\nDisattivali nella dashboard (pagina Keys), oppure, solo se l\'utente accetta i possibili costi: authorize <provider>');
  }
  return providers;
}

// ── Models ────────────────────────────────────────────────────────────────
// /v1/models groups the same model across providers and omits who serves it.
// The gateway's MCP tool does say, but MCP is off on fresh installs: null then.
async function platformsByModel(ctx) {
  const r = await http(`${ctx.gw.url}/mcp`, { key: ctx.key, method: 'POST', body: {
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'list_models', arguments: {} } } });
  const models = r.json?.result?.structuredContent?.models;
  return Array.isArray(models) ? new Map(models.map(m => [m.id, m.platforms])) : null;
}
const isRouter = m => m.execution_status === undefined;
const hasTools = m => (m.supported_parameters ?? []).includes('tools');
// `platforms`: providers with an enabled key, needed to accept "provider:model_id".
export function selectModel(models, { model, context, platforms = [] } = {}) {
  let window = null;
  if (context !== undefined) {
    window = Number(context);
    if (!Number.isInteger(window) || window < 1000) fail('--context richiede un numero di token, per esempio 128000.');
  }
  const pick = m => (window ? { ...m, context_window: window } : m);
  const id = model ?? 'auto';
  // auto:<strategy> is accepted by the gateway but not listed.
  const strategy = /^auto:(smart|fast|cheap|reliable|balanced)$/i.test(id);
  const hit = models.find(m => m.id === (strategy ? 'auto' : id));
  // "provider:model_id" is routed to that provider only, but never listed, so
  // its window is unknown: assume the pool's typical one rather than 1M.
  if (!hit && platforms.includes(id.split(':')[0])) {
    return pick({ id, strict: true, context_window: models.find(m => m.id === 'auto')?.context_window ?? 100_000 });
  }
  if (!hit) fail(`Modello "${id}" non presente nel gateway. Elenco: models`);
  if (!isRouter(hit)) {
    if (hit.execution_status !== 'ready') fail(`"${id}" non è utilizzabile ora (${hit.execution_status}).`);
    if (!hasTools(hit)) fail(`"${id}" non dichiara il supporto agli strumenti, indispensabili a Claude Code.`);
  } else if (hit.available === false) fail(`"${id}" non ha modelli disponibili.`);
  return pick(strategy ? { ...hit, id } : hit);
}

// ── Launch ────────────────────────────────────────────────────────────────
const CREDENTIAL_VARS = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_CUSTOM_HEADERS'];
const isCloudVar = k => /^CLAUDE_CODE_USE_/.test(k);

export function claudeEnv(url, model) {
  const env = {
    ANTHROPIC_BASE_URL: url,
    ANTHROPIC_MODEL: model.id,
    CLAUDE_CODE_SUBAGENT_MODEL: model.id,
    CLAUDE_CODE_ENABLE_GATEWAY_MODEL_DISCOVERY: '1',
    CLAUDE_CODE_AUTO_MODE_SERVER: '0',
  };
  for (const f of ['FABLE', 'OPUS', 'SONNET', 'HAIKU']) env[`ANTHROPIC_DEFAULT_${f}_MODEL`] = model.id;
  // Claude Code assumes 1M tokens for ids it does not know; free models hold far less.
  if (model.context_window > 0) {
    env.CLAUDE_CODE_MAX_CONTEXT_TOKENS = String(model.context_window);
    if (model.context_window >= MIN_COMPACT_WINDOW) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(model.context_window);
  }
  return env;
}
export function childEnv(base, env, key) {
  const child = { ...base };
  for (const k of Object.keys(child)) {
    if (CREDENTIAL_VARS.includes(k) || isCloudVar(k) || k === 'FREELLMAPI_API_KEY' || k === 'CLAUDE_CODE_AUTO_COMPACT_WINDOW') delete child[k];
  }
  Object.assign(child, env, { ANTHROPIC_AUTH_TOKEN: key });
  if (isLoopback(env.ANTHROPIC_BASE_URL)) {
    const list = [base.NO_PROXY || base.no_proxy, '127.0.0.1', 'localhost', '::1'].filter(Boolean).join(',');
    child.NO_PROXY = list;
    child.no_proxy = list;
  }
  return child;
}
function settingsFiles(cwd) {
  const managed = { win32: 'C:\\Program Files\\ClaudeCode', darwin: '/Library/Application Support/ClaudeCode' }[process.platform] ?? '/etc/claude-code';
  let dropIns = [];
  try { dropIns = fs.readdirSync(path.join(managed, 'managed-settings.d')).filter(f => f.endsWith('.json')).map(f => path.join(managed, 'managed-settings.d', f)); } catch { /* none */ }
  const files = [
    ...[path.join(managed, 'managed-settings.json'), ...dropIns].map(file => ({ file, managed: true })),
    { file: path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json') },
  ];
  for (let dir = cwd; ; dir = path.dirname(dir)) {
    for (const n of ['settings.json', 'settings.local.json']) files.push({ file: path.join(dir, '.claude', n) });
    if (path.dirname(dir) === dir) break;
  }
  return files;
}
// A settings `env` block beats the process environment, so a credential there
// would be sent to the gateway in place of ours. Names are reported, not values.
export function settingsConflicts(files, key, url) {
  const found = new Set();
  for (const { file, managed } of files) {
    let s;
    try { s = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
    if (s.apiKeyHelper) found.add(`${file}: apiKeyHelper`);
    for (const [k, v] of Object.entries(s.env ?? {})) {
      if (CREDENTIAL_VARS.includes(k) && v && !(k === 'ANTHROPIC_AUTH_TOKEN' && v === key)) found.add(`${file}: env.${k}`);
      if (isCloudVar(k) && v && v !== '0') found.add(`${file}: env.${k}`);
      if (managed && k === 'ANTHROPIC_BASE_URL' && v !== url) found.add(`${file}: env.${k} (gestito)`);
    }
  }
  return [...found];
}
// Windows: spawn() without a shell runs only .exe files, and a shell would mangle
// the JSON argument. So find claude.exe, or the program behind npm's claude.cmd.
export function findClaude(env = process.env, home = os.homedir(), platform = process.platform) {
  if (platform !== 'win32') return ['claude'];
  const isFile = f => fs.statSync(f, { throwIfNoEntry: false })?.isFile();
  const pathVar = Object.entries(env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? '';
  const dirs = pathVar.split(';').map(d => d.trim().replace(/^"|"$/g, '')).filter(Boolean);
  // Default install folders, for terminals whose PATH was never updated.
  dirs.push(path.join(home, '.local', 'bin'));
  if (env.LOCALAPPDATA) dirs.push(path.join(env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links'));
  if (env.APPDATA) dirs.push(path.join(env.APPDATA, 'npm'));
  for (const dir of dirs) {
    const exe = path.join(dir, 'claude.exe');
    if (isFile(exe)) return [exe];
    if (!isFile(path.join(dir, 'claude.cmd'))) continue;
    const pkg = path.join(dir, 'node_modules', '@anthropic-ai', 'claude-code');
    try {
      const { bin } = JSON.parse(fs.readFileSync(path.join(pkg, 'package.json'), 'utf8'));
      const target = path.join(pkg, typeof bin === 'string' ? bin : bin.claude);
      if (isFile(target)) return /\.[cm]?js$/.test(target) ? [process.execPath, target] : [target];
    } catch { /* not an npm install: keep looking */ }
  }
  return fail('Claude Code non trovato. Installalo con: irm https://claude.ai/install.ps1 | iex');
}
async function launch(opts, args) {
  if (args.some(a => /^--(settings|model|fallback-model)(=|$)/.test(a))) {
    fail('--settings, --model e --fallback-model sono gestiti da launch: usa --model/--fallback prima di "--".');
  }
  const ctx = await connect(opts);
  const conflicts = settingsConflicts(settingsFiles(process.cwd()), ctx.key, ctx.gw.url);
  if (conflicts.length) {
    fail(`Queste impostazioni sostituirebbero la connessione o invierebbero altre credenziali al gateway:\n  - ${conflicts.join('\n  - ')}\nRimuovile o usa un CLAUDE_CONFIG_DIR separato.`);
  }
  const platforms = (await guardFunding(ctx)).map(p => p.platform);
  const { data } = await api(ctx, '/v1/models');
  const model = selectModel(data, { ...opts, platforms });
  if (model.strict) warn(`${model.id} non è verificabile dall'elenco: provalo prima con test --model. Contesto assunto: ${model.context_window} token (--context per correggerlo).`);
  let fallback = [];
  if (!opts['no-fallback']) {
    const wanted = opts.fallback?.split(',').map(s => s.trim()).filter(Boolean) ?? ['auto'];
    if (wanted.length > 3) fail('Claude Code accetta al massimo 3 modelli di fallback.');
    fallback = wanted.map(id => selectModel(data, { model: id, platforms }).id).filter(id => id !== model.id);
  }
  if (model.context_window && model.context_window < TIGHT_WINDOW) {
    warn(`${model.id} ha solo ${model.context_window} token di contesto: Claude Code ne usa gran parte per istruzioni e strumenti.`);
  }
  const env = claudeEnv(ctx.gw.url, model);
  const argv = ['--settings', JSON.stringify({ env })];
  if (fallback.length) argv.push('--fallback-model', fallback.join(','));
  argv.push(...args);
  process.stderr.write(redact(`FreeLLMAPI ${ctx.gw.url} · modello ${model.id} · fallback ${fallback.join(', ') || (model.id.startsWith('auto') ? 'interno al gateway' : 'nessuno')}\n`
    + 'Le risposte vengono da modelli gratuiti, non da Claude. Prompt e codice sono inviati ai provider che li servono.\n'));
  if (opts['dry-run']) {
    out(JSON.stringify({ command: 'claude', args: argv, env: { ...env, ANTHROPIC_AUTH_TOKEN: '[chiave nascosta]' } }, null, 2));
    return 0;
  }
  const [program, ...prefix] = findClaude();
  return new Promise((resolve, reject) => {
    const child = spawn(program, [...prefix, ...argv], { stdio: 'inherit', env: childEnv(process.env, env, ctx.key) });
    const ignore = () => {};
    process.on('SIGINT', ignore); // the terminal already signals the child
    child.on('error', e => reject(new CliError(e.code === 'ENOENT' ? 'Comando claude non trovato nel PATH.' : e.message)));
    child.on('exit', (code, signal) => resolve(code ?? 128 + (os.constants.signals[signal] ?? 0)));
  });
}

// ── Commands ──────────────────────────────────────────────────────────────
const table = rows => {
  const w = rows[0].map((_, i) => Math.max(...rows.map(r => String(r[i] ?? '-').length)));
  rows.forEach(r => out(r.map((c, i) => String(c ?? '-').padEnd(w[i])).join('  ').trimEnd()));
};
function readHidden(prompt) {
  if (!process.stdin.isTTY) return fs.readFileSync(0, 'utf8');
  return new Promise((resolve, reject) => {
    process.stderr.write(prompt);
    let value = '';
    process.stdin.setRawMode(true).setEncoding('utf8').resume();
    const done = fn => { process.stdin.setRawMode(false).pause(); process.stderr.write('\n'); fn(); };
    process.stdin.on('data', chunk => {
      for (const c of chunk) {
        if (c === '\r' || c === '\n') return done(() => resolve(value));
        if (c === '\u0003') return done(() => reject(new CliError('Annullato.')));
        value = c === '\u007f' || c === '\b' ? value.slice(0, -1) : value + c;
      }
    });
  });
}
const commands = {
  async detect(opts) {
    const gw = await findGateway(opts);
    out(`FreeLLMAPI ${gw.version} su ${gw.url}`);
    out(`Stato: ${gw.live ? 'attivo' : 'non funzionante'}, ${gw.ready ? 'provider pronti' : `nessun provider pronto (${gw.reason})`}`);
    if (opts.save) { saveConfig({ ...readConfig(), url: gw.url }); out('Indirizzo salvato.'); }
  },
  async key(opts, [action = 'status']) {
    if (action === 'set') {
      const key = (await readHidden('Chiave unificata FreeLLMAPI (non viene mostrata): ')).trim();
      if (!/^\S{8,}$/.test(key)) fail('Chiave vuota o non valida.');
      if (key.startsWith('sk-ant-')) fail('Questa è una chiave Anthropic: serve quella unificata di FreeLLMAPI.');
      writePrivate(KEY_FILE, key + '\n');
      out(`Chiave salvata in ${KEY_FILE}${process.platform === 'win32' ? ' (protetta dai permessi della tua cartella utente)' : ' (solo il tuo utente può leggerla)'}.`);
    } else if (action === 'clear') {
      fs.rmSync(KEY_FILE, { force: true });
      out('Chiave locale rimossa.');
    } else if (action === 'status') {
      const k = loadKey({ optional: true });
      out(k ? `Chiave presente (origine: ${k.source}).` : 'Chiave assente.');
    } else fail('Uso: key set|status|clear');
  },
  async providers(opts) {
    const ctx = await connect(opts);
    const { providers } = await api(ctx, '/v1/providers');
    if (opts.json) return out(JSON.stringify(providers.map(p => ({ ...p, funding: funding(p.platform) })), null, 2));
    if (!providers.length) return out('Nessun provider configurato: aggiungi una chiave gratuita nella dashboard, pagina Keys.');
    const auth = readConfig().authorized ?? [];
    table([['PROVIDER', 'STATO', 'CHIAVI', 'RICHIESTE', 'RIPRESA', 'COSTO'], ...providers.map(p => [
      p.platform, p.status, p.keys, p.requests_remaining_pct == null ? null : `${p.requests_remaining_pct}%`, p.resume_at,
      funding(p.platform).free ? 'gratuito' : `${auth.includes(p.platform) ? 'AUTORIZZATO' : 'BLOCCATO'} - ${funding(p.platform).why}`,
    ])]);
    for (const p of providers) if (p.last_error) out(`${p.platform}: ${p.last_error}`);
  },
  async models(opts) {
    const ctx = await connect(opts);
    const { data } = await api(ctx, '/v1/models');
    const byId = await platformsByModel(ctx);
    if (opts.provider && !byId) {
      fail('Il gateway indica i provider di ogni modello solo con il server MCP attivo (dashboard, Keys > Agent compatibility). '
        + 'Per vincolare un provider usa --model provider:id_modello o una catena --model auto:<nome>.');
    }
    const rows = data
      .map(m => ({ ...m, platforms: byId?.get(m.id) }))
      .filter(m => (isRouter(m) ? !opts.provider : opts.all || (m.execution_status === 'ready' && hasTools(m)))
        && (!opts.provider || m.platforms?.includes(opts.provider)));
    if (opts.json) return out(JSON.stringify(rows, null, 2));
    if (!rows.length) return out('Nessun modello corrispondente.');
    table([['MODELLO', 'STATO', 'CONTESTO', 'STRUMENTI', 'PROVIDER'], ...rows.map(m => [
      m.id, m.execution_status ?? (m.available ? 'router' : 'non disponibile'), m.context_window,
      isRouter(m) ? null : hasTools(m) ? 'sì' : 'no', m.platforms?.join(',')])]);
  },
  async quota(opts) {
    const ctx = await connect(opts);
    const [forecast, usage] = await Promise.all([api(ctx, '/v1/quota-forecast'), api(ctx, '/v1/usage')]);
    if (opts.json) return out(JSON.stringify({ forecast, usage }, null, 2));
    if (forecast.pools.length) {
      table([['PROVIDER', 'POOL', 'RESIDUE', 'LIMITE', 'RESET', 'AVVISO'], ...forecast.pools.map(p => [
        p.platform, p.pool, p.remaining, p.limit, p.reset_at, p.low_balance ? 'QUASI ESAURITO' : null])]);
    } else out('Nessun provider ha ancora comunicato limiti di richieste (non significa illimitato).');
    out(`\nConsumo ${usage.month}: ${usage.requests} richieste, ${usage.tokens} token. Azzeramento: ${usage.resetsAt}`);
    for (const k of usage.byKey ?? []) {
      const cap = [k.requestCap && `max ${k.requestCap} richieste`, k.tokenCap && `max ${k.tokenCap} token`].filter(Boolean).join(', ');
      out(`  ${k.platform} (chiave #${k.keyId ?? '-'}): ${k.requests} richieste, ${k.tokens} token${cap ? ` [${cap}]` : ''}`);
    }
  },
  async test(opts) {
    const ctx = await connect(opts);
    const platforms = (await guardFunding(ctx)).map(p => p.platform);
    const model = selectModel((await api(ctx, '/v1/models')).data, { ...opts, platforms });
    const r = await http(`${ctx.gw.url}/v1/messages`, { key: ctx.key, method: 'POST', timeout: 120_000, body: {
      model: model.id, max_tokens: 512,
      tools: [{ name: 'report_status', description: 'Report the status.', input_schema: { type: 'object', properties: { status: { type: 'string' } }, required: ['status'] } }],
      messages: [{ role: 'user', content: 'Call the report_status tool with status "ok".' }],
    } });
    if (r.status !== 200) fail(explain(r));
    const used = r.json?.content?.some(b => b.type === 'tool_use' && b.name === 'report_status');
    out(`Richiesto: ${model.id}\nHa risposto: ${r.headers.get('x-routed-via') ?? r.json?.model}`);
    if (r.headers.get('x-fallback-trail')) out(`Fallback: ${r.headers.get('x-fallback-trail')}`);
    if (!used) fail('Il modello ha risposto senza chiamare lo strumento: poco adatto a Claude Code.');
    out('Chiamata agli strumenti: OK (consumata 1 richiesta di quota)');
  },
  async authorize(opts, [platform]) {
    if (!platform) fail('Uso: authorize <provider>');
    const c = readConfig();
    saveConfig({ ...c, authorized: [...new Set([...(c.authorized ?? []), platform])] });
    out(`${platform} autorizzato: può generare costi. Per annullare: revoke ${platform}`);
  },
  async revoke(opts, [platform]) {
    if (!platform) fail('Uso: revoke <provider>');
    const c = readConfig();
    saveConfig({ ...c, authorized: (c.authorized ?? []).filter(p => p !== platform) });
    out(`Autorizzazione rimossa: ${platform}`);
  },
};
const HELP = `Uso: freellm.mjs <comando> [opzioni]
  detect [--save]            trova il gateway (senza inviare la chiave)
  key set|status|clear       gestisce la chiave unificata, mai mostrata
  providers                  stato dei provider e possibili costi
  models [--all] [--provider NOME]
                             modelli pronti con strumenti
  quota                      limiti residui e consumo del mese
  test                       una richiesta reale con strumenti
  launch [--dry-run] [-- argomenti di claude]
  authorize|revoke PROVIDER  consenso ai provider non gratuiti
Opzioni: --url URL  --model ID  --context TOKEN  --fallback ID,ID  --no-fallback
         --json  --allow-insecure-http
ID modello: auto, auto:smart|fast|reliable, auto:<catena>, un ID di models,
            oppure provider:id_modello per usare solo quel provider`;

export async function main(argv) {
  const split = argv.indexOf('--');
  const own = split < 0 ? argv : argv.slice(0, split);
  const rest = split < 0 ? [] : argv.slice(split + 1);
  let parsed;
  try {
    parsed = parseArgs({ args: own, allowPositionals: true, options: {
      url: { type: 'string' }, model: { type: 'string' }, provider: { type: 'string' }, context: { type: 'string' }, fallback: { type: 'string' },
      'no-fallback': { type: 'boolean' }, 'dry-run': { type: 'boolean' }, 'allow-insecure-http': { type: 'boolean' },
      json: { type: 'boolean' }, all: { type: 'boolean' }, save: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
  } catch (e) { fail(e.message); }
  const [command, ...positionals] = parsed.positionals;
  if (!command || parsed.values.help) { out(HELP); return 0; }
  if (parsed.values.provider && command !== 'models') fail('--provider filtra solo models. Per scegliere il provider: --model provider:id_modello');
  if (command === 'launch') return launch(parsed.values, [...positionals, ...rest]);
  if (!Object.hasOwn(commands, command)) fail(`Comando sconosciuto: ${command}\n${HELP}`);
  await commands[command](parsed.values, positionals);
  return 0;
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(new URL(import.meta.url))) {
  main(process.argv.slice(2)).then(code => { process.exitCode = code; }, e => {
    const network = e?.name === 'TimeoutError' || e?.message === 'fetch failed';
    process.stderr.write(redact(`ERRORE: ${network ? 'il gateway non risponde (rete o timeout).' : e instanceof CliError ? e.message : e?.stack}`) + '\n');
    process.exitCode = 1;
  });
}
