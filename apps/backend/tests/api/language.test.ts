import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { eventually } from '../support/errors';
import { Harness, type TestUser } from '../support/harness';

/** Somebody who reads English, on a server that thinks in Italian. */
let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
  user = await server.signUp({ displayName: 'Mary', locale: 'en' });
});
afterAll(() => server.close());

const latest = async () =>
  (await user.api.call(API.listNotifications, { query: {} })).items.map(({ title, body }) => ({
    title,
    body,
  }));

it('describes the agents in the language of the person', async () => {
  const { items } = await user.api.call(API.listAgents);
  const descriptions = items.map(({ description }) => description);
  expect(descriptions).toHaveLength(11);
  expect(descriptions[0]).toMatch(/^General assistant/);
  const other = await server.signUp();
  const italian = (await other.api.call(API.listAgents)).items;
  expect(italian.filter(({ description }) => descriptions.includes(description))).toEqual([]);
});

it('tells how a goal ended, and why', async () => {
  const step = (key: string, dependsOn: string[]) => ({
    key,
    title: key,
    agentId: 'personal',
    instructions: key,
    dependsOn,
    successCriteria: key,
  });
  server.model.structured('plan', () => ({
    steps: [step('flights', []), step('hotel', ['flights'])],
  }));
  server.model.reply({ error: new AppError('ai_refused', 'Richiesta rifiutata') });
  const { id: conversationId } = await user.api.call(API.createConversation, { body: {} });
  const goal = await user.api.call(API.createGoal, {
    body: { objective: 'Plan a trip to Lisbon', conversationId },
  });
  await server.idle();

  const reason = 'flights: JARVIS cannot do this.';
  const done = await user.api.call(API.getGoal, { params: { id: goal.id } });
  expect(done).toMatchObject({ status: 'failed', error: reason });
  expect(done.steps[1]).toMatchObject({
    status: 'skipped',
    error: 'A step it depends on has failed',
  });
  const told = `I could not complete the goal. ${reason}`;
  expect((await latest())[0]).toEqual({ title: 'Goal not completed', body: told });
  const { items } = await user.api.call(API.listMessages, {
    params: { id: conversationId },
    query: {},
  });
  expect(items.map(({ content }) => content)).toEqual([told]);
});

it('says why a document cannot be read', async () => {
  const form = new FormData();
  form.append('file', new Blob(['%PDF-1.4 nothing'], { type: 'application/pdf' }), 'broken.pdf');
  const { id } = await user.api.upload(API.uploadDocument, form);
  await server.idle();
  const { items } = await user.api.call(API.listDocuments, { query: {} });
  expect(items.find((item) => item.id === id)).toMatchObject({
    status: 'failed',
    error: 'Something in the request is not valid.',
  });
});

it('writes about the account', async () => {
  const device = { name: 'Pixel', platform: 'android' as const };
  await server.client().call(API.login, {
    body: { email: user.user.email, password: user.password, device },
  });
  expect((await latest())[0]).toEqual({
    title: 'New sign-in',
    body: expect.stringMatching(/^Sign-in from Pixel\. If it was not you/),
  });

  await server.client().call(API.forgotPassword, { body: { email: user.user.email } });
  await eventually(() => expect(server.mailer.sent).toHaveLength(1));
  const [mail] = server.mailer.sent;
  expect(mail).toMatchObject({
    subject: 'Reset your JARVIS password',
    text: expect.stringMatching(/^Hello Mary,\n\nto choose a new password/),
    html: expect.stringContaining('>Reset the password</a>'),
  });
});
