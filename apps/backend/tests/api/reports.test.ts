import { API } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { codeOf, eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';

const SUPPORT = 'assistenza@jarvis.test';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start({
    env: {
      PRIVACY_URL: 'https://jarvis.test/informativa',
      TERMS_URL: 'https://jarvis.test/termini',
      SUPPORT_EMAIL: SUPPORT,
    },
  });
});
beforeEach(async () => {
  user = await server.signUp();
  server.mailer.sent.length = 0;
});
afterEach(async () => {
  server.model.reset();
  server.mailer.available = true;
  await server.idle();
});
afterAll(() => server.close());

/** Something that JARVIS wrote. */
async function answer(content: string, owner = user) {
  server.model.reply(content);
  const { conversationId, last } = await server.say(owner, 'Dimmi una cosa');
  if (last.type !== 'run.completed' || !last.message) throw new Error('No answer');
  return { conversationId, id: last.message.id };
}
const report = (id: string, extra: object = {}, owner = user) =>
  owner.api.call(API.createReport, {
    body: { kind: 'message', id, reason: 'offensive', ...extra },
  });
const saved = async () =>
  (
    await server.db.query('select kind, reason, note, content from reports where user_id = $1', [
      user.user.id,
    ])
  ).rows;

describe('a report', () => {
  it('reaches who runs the server, with the answer and without saying who sent it', async () => {
    const { id, conversationId } = await answer('Una risposta sgradevole');
    await report(id, { note: '  Mi ha insultato  ' });
    await eventually(() => expect(server.mailer.sent).toHaveLength(1));
    const [mail] = server.mailer.sent;
    expect(mail).toMatchObject({
      to: SUPPORT,
      subject: 'JARVIS: risposta segnalata (offensiva)',
    });
    expect(mail?.text).toContain('Mi ha insultato');
    expect(mail?.text).toContain('Una risposta sgradevole');
    expect(JSON.stringify(mail)).not.toContain(user.user.email);
    expect(JSON.stringify(mail)).not.toContain(user.user.id);

    // It stays readable also when the conversation is gone.
    await user.api.call(API.deleteConversation, { params: { id: conversationId } });
    expect(await saved()).toEqual([
      {
        kind: 'message',
        reason: 'offensive',
        note: 'Mi ha insultato',
        content: 'Una risposta sgradevole',
      },
    ]);
  });

  it('can be about the result of a goal', async () => {
    const goal = await user.api.call(API.createGoal, {
      body: { objective: 'Riordina la casa', mode: 'manual' },
    });
    const params = { id: goal.id };
    await server.idle();
    // It waits for the plan to be approved: there is nothing to report yet.
    expect(await codeOf(report(goal.id, { kind: 'goal' }))).toBe('not_found');
    await user.api.call(API.decidePlan, { params, body: { decision: 'approve' } });
    await server.idle();
    const { result } = await user.api.call(API.getGoal, { params });
    expect(result).toBeTruthy();
    await report(goal.id, { kind: 'goal', reason: 'wrong' });
    expect(await saved()).toEqual([{ kind: 'goal', reason: 'wrong', note: '', content: result }]);
  });

  it('is only about what JARVIS wrote to the same person', async () => {
    const { id, conversationId } = await answer('Ciao');
    const other = await server.signUp();
    expect(await codeOf(report(id, {}, other))).toBe('not_found');
    const { items } = await user.api.call(API.listMessages, {
      params: { id: conversationId },
      query: {},
    });
    const own = items.find((message) => message.role === 'user');
    expect(await codeOf(report(own?.id ?? ''))).toBe('not_found');
    expect(await saved()).toEqual([]);
  });

  it('is kept also when it cannot be sent', async () => {
    const { id } = await answer('Ciao');
    server.mailer.available = false;
    await report(id);
    server.mailer.available = true;
    const broken = vi
      .spyOn(server.mailer, 'send')
      .mockRejectedValue(new Error('Il server della posta non risponde'));
    await report(id, { reason: 'other' });
    await eventually(() => expect(server.takeErrors()).toHaveLength(1));
    broken.mockRestore();
    expect(server.mailer.sent).toEqual([]);
    expect(await saved()).toHaveLength(2);
  });

  it('cannot be used to flood who runs the server', async () => {
    const { id } = await answer('Ciao');
    for (let count = 0; count < 20; count += 1) await report(id);
    expect(await codeOf(report(id))).toBe('rate_limited');
  });

  it('belongs to the data of the person', async () => {
    const { id } = await answer('Ciao');
    await report(id, { note: 'Non mi piace' });
    const { data } = await user.api.download(API.exportData);
    const { reports } = JSON.parse(Buffer.from(data).toString()) as { reports: object[] };
    expect(reports).toMatchObject([{ reason: 'offensive', note: 'Non mi piace', content: 'Ciao' }]);
    await user.api.call(API.deleteAccount, {
      body: { password: user.password, confirm: 'ELIMINA' },
    });
    expect(await saved()).toEqual([]);
  });
});

describe('who runs the server', () => {
  it('is reachable from the app, also before signing in', async () => {
    expect(await server.client().call(API.getCapabilities)).toMatchObject({
      privacyUrl: 'https://jarvis.test/informativa',
      termsUrl: 'https://jarvis.test/termini',
      supportEmail: SUPPORT,
    });
  });
});
