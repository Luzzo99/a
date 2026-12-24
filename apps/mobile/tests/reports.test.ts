import { AppError } from '@jarvis/shared';
import { API } from '@jarvis/types';
import { i18n } from '@/i18n';
import { reportAnswer } from '@/services/reports';
import { useFeedback, type DialogRequest } from '@/stores/feedback';
import { settle, signIn } from './support';

const MESSAGE = '5d1a3f9e-6c0b-4b3e-9a55-0000000000aa';
const dialog = () => useFeedback.getState().dialog as DialogRequest;
const notices = () => useFeedback.getState().toasts.map(({ text, tone }) => [tone, text]);

/** Chooses a reason, like a finger on the dialog. */
async function choose(value: string): Promise<void> {
  await settle();
  const open = dialog();
  if (open.kind !== 'choose') throw new Error('No reason was asked');
  open.onChoose(value as never);
  await settle();
}
async function comment(text: string): Promise<void> {
  const open = dialog();
  if (open.kind !== 'prompt') throw new Error('No comment was asked');
  open.onSubmit(text);
  await settle();
}

beforeAll(async () => {
  await i18n.changeLanguage('it');
  await signIn();
});
beforeEach(() => {
  server.reset();
  useFeedback.setState({ toasts: [], dialog: null });
});

it('tells the server which answer, why and with what comment', async () => {
  server.on(API.createReport);
  const reported = reportAnswer('message', MESSAGE);
  await choose('dangerous');
  await comment('Consiglia una dose sbagliata');
  await reported;
  expect(server.received(API.createReport).map(({ body }) => body)).toEqual([
    {
      kind: 'message',
      id: MESSAGE,
      reason: 'dangerous',
      note: 'Consiglia una dose sbagliata',
    },
  ]);
  expect(notices()).toEqual([['success', 'Segnalazione inviata. Grazie.']]);
});

it('sends nothing to who changes their mind, before or after the reason', async () => {
  const first = reportAnswer('goal', MESSAGE);
  await settle();
  dialog().onClose();
  await first;
  const second = reportAnswer('goal', MESSAGE);
  await choose('other');
  dialog().onClose();
  await second;
  expect(server.requests).toEqual([]);
  expect(notices()).toEqual([]);
});

it('says when it could not be sent', async () => {
  server.on(API.createReport, () => {
    throw new AppError('rate_limited', 'Troppe richieste. Riprova tra poco.');
  });
  const reported = reportAnswer('message', MESSAGE);
  await choose('wrong');
  await comment('');
  await reported;
  expect(notices()).toEqual([['error', 'Troppe richieste. Riprova tra poco.']]);
});
