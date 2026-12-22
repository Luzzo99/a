// Fake FreeLLMAPI. Response shapes copied from server/src/routes/{status,proxy,anthropic}.ts
// at commit 88b1b37. It proves the helper against those shapes, not against a live install.
import http from 'node:http';

export const KEY = 'freellmapi-0123456789abcdef0123456789abcdef';
const router = (id, extra) => ({ id, object: 'model', owned_by: 'freellmapi', context_window: 104857, available: true, ...extra });
// The gateway always groups models, so owned_by never names the provider.
const row = (id, _platform, context_window, status, tools = true) => ({ id, object: 'model', owned_by: 'freellmapi', context_window,
  available: status !== 'needsKey', execution_status: status, supported_parameters: tools ? ['tools'] : ['temperature'] });
export const MODELS = [
  router('auto', { max_context_window: 800000 }), router('fusion'), router('auto:coding'),
  row('small-tools', 'groq', 8192, 'ready'), row('big-tools', 'groq', 209715, 'ready'),
  row('no-tools', 'google', 104857, 'ready', false), row('tired', 'google', 104857, 'exhausted'),
];

export function startMock(state = {}) {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const { pathname } = new URL(req.url, 'http://x');
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ method: req.method, path: pathname, headers: req.headers, body });
    const send = (status, json, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(json)); };
    if (pathname === '/v1/openapi.json') return send(200, { info: { title: state.title ?? 'FreeLLMAPI', version: '0.4.1' } });
    if (pathname === '/livez') return send(200, { status: 'ok', version: '0.4.1', uptime_s: 1 });
    if (pathname === '/readyz') return state.notReady ? send(503, { status: 'unavailable', reason: state.notReady }) : send(200, { status: 'ok', ready_upstreams: 2 });
    if (state.redirect) { res.writeHead(302, { location: state.redirect }); return res.end(); }
    const token = req.headers['x-api-key'] ?? req.headers.authorization?.replace('Bearer ', '');
    if (token !== KEY) return send(401, { error: { message: `Invalid API key ${token}`, type: 'authentication_error' } });
    if (pathname === '/v1/providers') return send(200, { providers: state.providers ?? [
      { platform: 'groq', name: 'Groq', status: 'healthy', keys: 1, requests_remaining_pct: 80 },
      { platform: 'google', name: 'Google Gemini', status: 'rate_limited', keys: 1, resume_at: '2026-12-23T08:00:00.000Z' }], counts: {} });
    if (pathname === '/v1/quota-forecast') return send(200, { pools: [{ platform: 'groq', pool: 'groq::account', remaining: 12, limit: 14400, reset_at: '2026-12-23T00:00:00.000Z', low_balance: true }] });
    if (pathname === '/v1/usage') return send(200, { object: 'usage', month: '2026-12', resetsAt: '2027-01-01T00:00:00.000Z', requests: 5, tokens: 1234, byPlatform: [], byKey: [{ keyId: 1, platform: 'groq', requests: 5, tokens: 1234, requestCap: null, tokenCap: 5000 }] });
    if (pathname === '/v1/models') return send(200, { object: 'list', data: MODELS });
    if (pathname === '/mcp') return state.mcp
      ? send(200, { jsonrpc: '2.0', id: 1, result: { structuredContent: { models: [{ id: 'big-tools', platforms: ['groq'] }, { id: 'small-tools', platforms: ['google'] }] } } })
      : send(403, { jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'MCP server is disabled.' } });
    if (pathname === '/v1/messages/count_tokens') return send(200, { input_tokens: 10 });
    if (pathname === '/v1/messages') {
      const failure = state.fail?.(body);
      if (failure) return send(failure.status, { type: 'error', error: failure.error }, failure.headers);
      const tool = body.tools?.some(t => t.name === 'report_status') && !state.noToolCall;
      const content = tool ? { type: 'tool_use', id: 'toolu_1', name: 'report_status', input: { status: 'ok' } } : { type: 'text', text: 'MOCK-OK' };
      const message = { id: 'msg_1', type: 'message', role: 'assistant', model: 'big-tools', content: [content], stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null, usage: { input_tokens: 5, output_tokens: 3 } };
      const headers = { 'x-routed-via': 'groq/big-tools', 'x-fallback-attempts': '1', 'x-fallback-trail': 'google/tired key1=rate_limited' };
      if (!body.stream) return send(200, message, headers);
      res.writeHead(200, { 'content-type': 'text/event-stream', ...headers });
      const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
      ev('message_start', { message: { ...message, content: [], stop_reason: null } });
      ev('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
      ev('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'MOCK-OK' } });
      ev('content_block_stop', { index: 0 });
      ev('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } });
      ev('message_stop', {});
      return res.end();
    }
    return send(404, { error: { message: 'No endpoint', code: 'unknown_endpoint' } });
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    url: `http://127.0.0.1:${server.address().port}`, seen, state, close: () => { server.closeAllConnections(); server.close(); } })));
}
