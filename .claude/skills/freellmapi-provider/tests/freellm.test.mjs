// node --test .claude/skills/freellmapi-provider/tests/
// The last tests drive the real `claude` CLI when it is installed; they never leave localhost.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startMock, KEY } from './mock-gateway.mjs';
import { normalizeUrl, isLoopback, childEnv, settingsConflicts, redact, findClaude } from '../scripts/freellm.mjs';

const SCRIPT = fileURLToPath(new URL('../scripts/freellm.mjs', import.meta.url));
const hasClaude = spawnSync('claude', ['--version']).status === 0;
const posix = process.platform !== 'win32';

async function setup(t, state) {
  const gw = await startMock(state);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freellm-'));
  t.after(() => { gw.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const run = (args, { env = {}, input = '' } = {}) => new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { cwd: dir, env: {
      PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, FREELLMAPI_PROVIDER_HOME: path.join(dir, 'cfg'),
      CLAUDE_CONFIG_DIR: path.join(dir, 'claude'), FREELLMAPI_URL: gw.url, FREELLMAPI_API_KEY: KEY, ...env } });
    let text = '';
    child.stdout.on('data', d => { text += d; });
    child.stderr.on('data', d => { text += d; });
    child.stdin.end(input);
    child.on('close', code => { assert.ok(!text.includes(KEY), 'key leaked in output'); resolve({ code, text }); });
  });
  return { gw, dir, run };
}
const settings = (dir, value) => {
  fs.mkdirSync(path.join(dir, 'claude'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'claude', 'settings.json'), JSON.stringify(value));
};

test('URL rules', () => {
  assert.equal(normalizeUrl('http://localhost:3001/v1/'), 'http://localhost:3001');
  assert.throws(() => normalizeUrl('http://u:p@localhost'));
  assert.throws(() => normalizeUrl('file:///etc/passwd'));
  assert.ok(isLoopback('http://[::1]:3001') && !isLoopback('http://127.0.0.1.evil.com'));
});

test('detect identifies the gateway without sending the key', async t => {
  const { gw, run } = await setup(t);
  const r = await run(['detect', '--save']);
  assert.equal(r.code, 0, r.text);
  assert.ok(gw.seen.length && gw.seen.every(s => !s.headers.authorization && !s.headers['x-api-key']));
});

test('another product on the port never receives the key', async t => {
  const { gw, run } = await setup(t, { title: 'Other' });
  assert.equal((await run(['models'])).code, 1);
  assert.ok(gw.seen.every(s => !s.headers.authorization));
});

test('the key does not follow redirects', async t => {
  const other = await startMock();
  t.after(other.close);
  const { run } = await setup(t, { redirect: other.url });
  const r = await run(['providers']);
  assert.equal(r.code, 1);
  assert.match(r.text, /redirect/);
  assert.equal(other.seen.length, 0);
});

test('plain http to a remote host is refused', async t => {
  const { run } = await setup(t);
  assert.match((await run(['detect', '--url', 'http://192.0.2.1:3001'])).text, /senza TLS/);
});

test('key file: stored privately, loose permissions refused', async t => {
  const { dir, run } = await setup(t);
  const env = { FREELLMAPI_API_KEY: '' };
  assert.equal((await run(['key', 'set'], { env, input: KEY + '\n' })).code, 0);
  const file = path.join(dir, 'cfg', 'key');
  if (posix) assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal((await run(['models'], { env })).code, 0);
  if (posix) { fs.chmodSync(file, 0o644); assert.match((await run(['models'], { env })).text, /chmod 600/); }
  assert.match((await run(['key', 'set'], { env, input: 'sk-ant-api03-xxxxxxxx' })).text, /Anthropic/);
});

test('providers, models and quota', async t => {
  const { run } = await setup(t);
  assert.match((await run(['providers'])).text, /groq +healthy +1 +80% +- +gratuito/);
  const m = (await run(['models'])).text;
  assert.match(m, /big-tools/);
  assert.doesNotMatch(m, /no-tools|tired/);
  const q = (await run(['quota'])).text;
  assert.match(q, /QUASI ESAURITO/);
  assert.match(q, /max 5000 token/);
});

test('paid and unclassified providers block until authorized', async t => {
  const { gw, run } = await setup(t, { providers: [{ platform: 'opencode', status: 'healthy', keys: 1 }, { platform: 'brandnew', status: 'healthy', keys: 1 }] });
  for (const cmd of ['test', 'launch']) {
    const r = await run([cmd]);
    assert.equal(r.code, 1);
    assert.match(r.text, /opencode[\s\S]*brandnew/);
  }
  assert.ok(gw.seen.every(s => s.path !== '/v1/messages'));
  await run(['authorize', 'opencode']); await run(['authorize', 'brandnew']);
  assert.equal((await run(['test'])).code, 0);
  await run(['revoke', 'opencode']);
  assert.equal((await run(['test'])).code, 1);
});

test('test reports who answered, and errors are explained', async t => {
  const { gw, run } = await setup(t);
  assert.match((await run(['test', '--model', 'big-tools'])).text, /Richiesto: big-tools[\s\S]*groq\/big-tools[\s\S]*rate_limited[\s\S]*OK/);
  gw.state.noToolCall = true;
  assert.equal((await run(['test'])).code, 1);
  gw.state.fail = () => ({ status: 429, headers: { 'retry-after': '42' }, error: { code: 'quota_exceeded', message: `spent ${KEY}` } });
  assert.match((await run(['test'])).text, /Budget mensile[\s\S]*42 s/);
  assert.match((await run(['models'], { env: { FREELLMAPI_API_KEY: 'freellmapi-ffffffffffffffffffffffff' } })).text, /401/);
  gw.state.notReady = 'no_upstreams_configured';
  assert.match((await run(['test'])).text, /Nessun provider configurato/);
});

test('unusable models are refused', async t => {
  const { run } = await setup(t);
  for (const m of ['tired', 'no-tools', 'missing']) assert.equal((await run(['launch', '--dry-run', '--model', m])).code, 1);
  assert.equal((await run(['launch', '--dry-run', '--model', 'auto:smart'])).code, 0);
});

test('provider selection', async t => {
  const { gw, run } = await setup(t);
  const strict = await run(['launch', '--dry-run', '--no-fallback', '--context', '131072', '--model', 'groq:llama-x']);
  assert.equal(strict.code, 0, strict.text);
  assert.match(strict.text, /"ANTHROPIC_MODEL": "groq:llama-x"[\s\S]*"CLAUDE_CODE_MAX_CONTEXT_TOKENS": "131072"/);
  assert.equal((await run(['launch', '--dry-run', '--model', 'mistral:x'])).code, 1); // no key for it
  assert.match((await run(['models', '--provider', 'groq'])).text, /MCP/);
  gw.state.mcp = true;
  const listed = (await run(['models', '--provider', 'groq'])).text;
  assert.match(listed, /big-tools/);
  assert.doesNotMatch(listed, /small-tools|auto/);
});

test('launch environment', async t => {
  const { run } = await setup(t);
  const auto = (await run(['launch', '--dry-run'])).text;
  assert.match(auto, /"CLAUDE_CODE_MAX_CONTEXT_TOKENS": "104857"/);
  assert.doesNotMatch(auto, /--fallback-model/);
  const small = (await run(['launch', '--dry-run', '--model', 'small-tools'])).text;
  assert.match(small, /ATTENZIONE/);
  assert.doesNotMatch(small, /AUTO_COMPACT_WINDOW/);
  assert.match(small, /"--fallback-model",\s+"auto"/);
  assert.equal((await run(['launch', '--', '--settings', 'x'])).code, 1);
});

test('real credentials and cloud switches never reach the child', () => {
  const env = childEnv({ ANTHROPIC_API_KEY: 'real', ANTHROPIC_CUSTOM_HEADERS: 'x', CLAUDE_CODE_USE_BEDROCK: '1', NO_PROXY: 'corp' }, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:1' }, KEY);
  assert.deepEqual([env.ANTHROPIC_API_KEY, env.ANTHROPIC_CUSTOM_HEADERS, env.CLAUDE_CODE_USE_BEDROCK], [undefined, undefined, undefined]);
  assert.equal(env.ANTHROPIC_AUTH_TOKEN, KEY);
  assert.match(env.NO_PROXY, /^corp,127\.0\.0\.1/);
});

test('conflicting settings block launch, by name only', async t => {
  const { gw, dir, run } = await setup(t);
  settings(dir, { env: { ANTHROPIC_API_KEY: 'sk-ant-secretsecret' } });
  const r = await run(['launch']);
  assert.equal(r.code, 1);
  assert.match(r.text, /env\.ANTHROPIC_API_KEY/);
  assert.doesNotMatch(r.text, /secretsecret/);
  assert.ok(gw.seen.every(s => s.path !== '/v1/messages'));
  settings(dir, { env: { ANTHROPIC_AUTH_TOKEN: KEY } });
  assert.deepEqual(settingsConflicts([{ file: path.join(dir, 'claude', 'settings.json') }], KEY, gw.url), []);
});

test('Windows: finds claude.exe, npm installs and default folders', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freellm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const put = (f, text = '') => { const p = path.join(dir, f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); return p; };
  const find = env => findClaude(env, dir, 'win32');
  assert.throws(() => find({ Path: '' }), /non trovato/);
  const pkg = 'npm/node_modules/@anthropic-ai/claude-code/';
  put('npm/claude.cmd');
  put(pkg + 'package.json', '{"bin":{"claude":"bin/claude.exe"}}');
  const exe = put(pkg + 'bin/claude.exe');
  assert.deepEqual(find({ Path: `C:/x;${dir}/npm` }), [exe]);
  assert.deepEqual(find({ APPDATA: dir }), [exe]);
  put(pkg + 'package.json', '{"bin":{"claude":"cli.js"}}');
  const js = put(pkg + 'cli.js');
  assert.deepEqual(find({ PATH: `${dir}/npm` }), [process.execPath, js]);
  const native = put('.local/bin/claude.exe');
  assert.deepEqual(find({}), [native]);
});

test('redaction strips keys and terminal escapes', () => {
  assert.equal(redact('/x/freellmapi-provider/key'), '/x/freellmapi-provider/key');
  assert.equal(redact(KEY), 'freellmapi-[nascosta]');
  assert.equal(redact('gsk_abcdefghijkl \u001b[31mx'), 'gsk_[nascosta] [31mx');
});

test('real claude CLI talks to the gateway', { skip: !hasClaude }, async t => {
  const { gw, dir, run } = await setup(t);
  settings(dir, { env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:9' } }); // launch must win over this
  const r = await run(['launch', '--model', 'big-tools', '--', '-p', 'hi'], { env: { ANTHROPIC_API_KEY: 'sk-ant-real', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } });
  assert.equal(r.code, 0, r.text);
  assert.match(r.text, /MOCK-OK/);
  const calls = gw.seen.filter(s => s.path === '/v1/messages');
  assert.ok(calls.length && calls.every(c => c.body.model === 'big-tools' && c.headers.authorization === `Bearer ${KEY}`));
  assert.ok(!JSON.stringify(gw.seen).includes('sk-ant-real'));
});

test('real claude CLI falls back to auto', { skip: !hasClaude }, async t => {
  const { gw, run } = await setup(t, { fail: b => b.model === 'big-tools' && { status: 404, error: { type: 'not_found_error', message: 'model gone', code: 'model_not_found' } } });
  const r = await run(['launch', '--model', 'big-tools', '--', '-p', 'hi'], { env: { CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } });
  assert.match(r.text, /MOCK-OK/, r.text);
  assert.ok(gw.seen.some(s => s.body?.model === 'auto'));
});
