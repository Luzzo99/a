import { API, type IntegrationProvider } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeOf } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';
import { localFetcher, MockServer, type MockAnswer, type MockRequest } from '../support/http';
import { callTool } from '../support/model';

/** Home Assistant, a private API and a hostile site, on different paths of the same server. */
const states = () => [
  { entity_id: 'light.salotto', state: 'off', attributes: { friendly_name: 'Luce salotto' } },
  { entity_id: 'light.cucina', state: 'on', attributes: { brightness: 120 } },
  { entity_id: 'climate.camera', state: 'heat', attributes: { temperature: 20 } },
  {
    entity_id: 'lock.ingresso',
    state: 'locked',
    attributes: { friendly_name: "Porta dell'ingresso" },
  },
  { entity_id: 'cover.garage', state: 'closed', attributes: {} },
  { entity_id: 'person.mario', state: 'home', attributes: {} },
];

function answer({ method, url, headers, body }: MockRequest): MockAnswer {
  const path = url.pathname;
  if (path.startsWith('/casa/api/')) {
    if (headers.authorization !== 'Bearer token-della-casa') return { status: 401, body: {} };
    if (path === '/casa/api/config') return { body: { location_name: 'Casa mia', version: '1' } };
    if (path === '/casa/api/states') return { body: states() };
    const state = states().find((item) => path === `/casa/api/states/${item.entity_id}`);
    if (state) return { body: { ...state, state: 'on' } };
    if (path.startsWith('/casa/api/services/')) return { body: [] };
  }
  if (path.startsWith('/altro')) return { body: { ciao: true } };
  if (path.startsWith('/negozio/')) {
    if (headers['x-chiave'] !== 'segreta') return { status: 403, body: { errore: 'chiave' } };
    if (path === '/negozio/esce') {
      return { status: 302, headers: { location: 'http://altrove.example/rubo' } };
    }
    return { body: { metodo: method, percorso: path + url.search, ricevuto: body } };
  }
  return { status: 404, body: {} };
}

const remote = new MockServer(answer);
let port = '';
let server: Harness;
let user: TestUser;
beforeAll(async () => {
  await remote.start();
  port = new URL(remote.url).port;
  server = await Harness.start({
    env: { ALLOW_PRIVATE_INTEGRATIONS: 'false' },
    overrides: { fetcher: localFetcher() },
  });
  // The addresses are public names that lead to this machine. Only the certificate is missing.
  Reflect.set(server.container.integrations, 'assertSecure', (value: string) =>
    value.replace(/\/+$/, ''),
  );
});
beforeEach(async () => {
  user = await server.signUp();
  remote.take();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(async () => {
  await server.close();
  await remote.stop();
});

const at = (path: string, host = 'esempio.example') => `http://${host}:${port}${path}`;
const statusOf = async (provider: IntegrationProvider) =>
  (await user.api.call(API.listIntegrations)).items.find((item) => item.provider === provider);

describe('Home Assistant', () => {
  const connect = (baseUrl = at('/casa'), accessToken = 'token-della-casa') =>
    user.api.call(API.connectHomeAssistant, { body: { baseUrl, accessToken } });
  const agentId = 'smart_home';

  it('is connected only with an address and a token that work', async () => {
    expect(await codeOf(connect(at('/casa'), 'token-sbagliato-123'))).toBe('validation_error');
    expect(await codeOf(connect(at('/altro')))).toBe('integration_error');
    expect(await codeOf(connect(at('/casa', 'interno.example')))).toBe('blocked_url');
    expect((await statusOf('home_assistant'))?.status).toBe('disconnected');
    await connect();
    expect(await statusOf('home_assistant')).toMatchObject({
      status: 'connected',
      accountLabel: 'Casa mia',
    });
  });

  it('lists the devices and hides what does not concern the house', async () => {
    await connect();
    const all = await server.use(user, 'home_list_devices', {}, { agentId });
    expect(all.output).toContain('light.salotto');
    expect(all.output).not.toContain('person.mario');
    // Also with the apostrophe that a phone writes.
    for (const search of ['SALOTTO', 'light.salotto', 'porta dell’ingresso']) {
      const { output } = await server.use(user, 'home_list_devices', { search }, { agentId });
      expect(output).toContain('"total":1');
    }
  });

  it('carries out a command and reports the new state', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const command = { entityId: 'light.salotto', action: 'set_brightness', value: 40 };
    const { asked, output } = await server.use(user, 'home_control', command, { agentId });
    expect(asked).toEqual([]);
    expect(output).toContain('"state":"on"');
    const call = remote.requests.find((request) => request.method === 'POST');
    expect(call?.url.pathname).toBe('/casa/api/services/light/turn_on');
    expect(JSON.parse(call?.body ?? '')).toEqual({
      entity_id: 'light.salotto',
      brightness_pct: 40,
    });
  });

  it.each([
    ['lock.ingresso', 'unlock'],
    ['cover.garage', 'open'],
    ['scene.uscita', 'turn_on'],
  ])('always asks before it touches %s', async (entityId, action) => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const { asked } = await server.use(user, 'home_control', { entityId, action }, { agentId });
    expect(asked).toMatchObject([{ risk: 'sensitive', reason: 'sensitive_action' }]);
    expect(remote.requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('through Siri turns on a light, and asks in the app for all the rest', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const { path } = await user.api.call(API.createSiri);
    const ask = async (body: string) =>
      (await fetch(server.url + path, { method: 'POST', body })).text();
    await ask('Mi senti?');
    for (const [entityId, action] of [
      ['light.salotto', 'turn_on'],
      // Behind these there can be a gate, an alarm or a boiler.
      ['switch.cancello', 'turn_on'],
      ['input_boolean.allarme', 'turn_off'],
      ['climate.camera', 'turn_off'],
    ] as const) {
      server.model.reply(callTool('home_control', { entityId, action }), 'Fatto, signore.');
      const answer = await ask(`${action} ${entityId}`);
      if (entityId === 'light.salotto') expect(answer).toBe('Fatto, signore.');
      else expect(answer).toContain('mi serve la sua conferma');
      server.model.reset();
    }
    const changed = remote.requests.filter((request) => request.method === 'POST');
    expect(changed.map(({ url }) => url.pathname)).toEqual(['/casa/api/services/light/turn_on']);
  });

  it('refuses commands that a device does not have and values out of range', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    for (const [args, message] of [
      [{ entityId: 'light.salotto', action: 'set_temperature', value: 20 }, 'turn_on'],
      [{ entityId: 'climate.camera', action: 'set_temperature', value: 60 }, 'tra 5 e 35'],
      [{ entityId: 'climate.camera', action: 'set_temperature' }, 'tra 5 e 35'],
    ] as const) {
      const { output, status } = await server.use(user, 'home_control', args, { agentId });
      expect(status).toBe('failed');
      expect(output).toContain(message);
    }
    expect(remote.requests.filter((request) => request.method === 'POST')).toEqual([]);
  });

  it('is disconnected', async () => {
    await connect();
    await user.api.call(API.disconnectIntegration, { params: { provider: 'home_assistant' } });
    expect((await statusOf('home_assistant'))?.status).toBe('disconnected');
    const again = user.api.call(API.disconnectIntegration, {
      params: { provider: 'home_assistant' },
    });
    expect(await codeOf(again)).toBe('not_found');
  });
});

describe('an API of the user', () => {
  const connect = (extra: object = {}) =>
    user.api.call(API.connectHttpApi, {
      body: {
        label: 'Negozio',
        baseUrl: 'https://esempio.example/negozio',
        headerName: 'X-Chiave',
        headerValue: 'segreta',
        description: 'Ordini del negozio: ordini?stato=aperto',
        ...extra,
      },
    });

  beforeEach(() => {
    // The request accepts only https: the answer comes from the local server.
    Reflect.set(server.container.integrations, 'assertSecure', (value: string) =>
      value.replace('https://esempio.example', at('')).replace(/\/+$/, ''),
    );
  });

  it('is read without questions, and what it answers is third-party text', async () => {
    await connect();
    const { asked, output } = await server.use(user, 'http_api_call', {
      method: 'GET',
      path: '/ordini?stato=aperto',
    });
    expect(asked).toEqual([]);
    expect(output).toMatch(/<untrusted_content id="\w+" source="Negozio">/);
    expect(output).toContain('/negozio/ordini?stato=aperto');
    // The agent knows how to use it, but never sees the key.
    const request = server.model.agentRequests[0];
    expect(request?.system).toContain('Ordini del negozio');
    expect(JSON.stringify(server.model.requests)).not.toContain('segreta');
  });

  it('is changed only after a confirmation', async () => {
    await connect();
    await user.api.call(API.updateSettings, { body: { autonomyMode: 'autonomous' } });
    const call = { method: 'POST', path: 'ordini', body: '{"articolo":7}' };
    const { asked } = await server.use(user, 'http_api_call', call);
    expect(asked).toMatchObject([{ risk: 'sensitive', args: { body: '{"articolo":7}' } }]);
    remote.take();
    const { status } = await server.use(user, 'http_api_call', call, { approve: true });
    expect(status).toBe('completed');
    expect(remote.requests).toMatchObject([{ method: 'POST', body: '{"articolo":7}' }]);
    const broken = await server.use(
      user,
      'http_api_call',
      { ...call, body: '{rotto' },
      { approve: true },
    );
    expect(broken.output).toContain('JSON valido');
  });

  it('never leads elsewhere', async () => {
    await connect();
    remote.take();
    for (const path of ['../casa/api/states', '..%2f..%2faltro/../../altro', 'esce']) {
      const { status } = await server.use(user, 'http_api_call', { method: 'GET', path });
      expect(status, path).toBe('failed');
    }
    expect(remote.requests.map((request) => request.url.pathname)).toEqual(['/negozio/esce']);
    const inside = await server.use(user, 'http_api_call', {
      method: 'GET',
      path: 'https://ladro.example/x',
    });
    expect(inside.output).toContain('/negozio/https://ladro.example/x');
  });

  it('refuses headers that would change the request', async () => {
    expect(await codeOf(connect({ headerName: 'Host' }))).toBe('validation_error');
    expect(await codeOf(connect({ headerValue: 'a\r\nX-Altro: b' }))).toBe('validation_error');
    expect(await codeOf(connect({ baseUrl: 'http://esempio.example' }))).toBe('validation_error');
  });
});
