import { API } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeComputer } from '../../apps/backend/tests/support/computer';
import {
  App,
  callTool,
  checkPages,
  confirm,
  inView,
  press,
  see,
  type,
  write,
  type TestUser,
} from './support';

let app: App;
let user: TestUser;
beforeAll(async () => {
  // How long JARVIS waits for a short task before saying that it goes on by itself.
  app = await App.start({ overrides: { computerWait: { patienceMs: { chat: 500 } } } });
});
checkPages(() => app);
afterAll(() => app.close());

const linked = async (): Promise<FakeComputer> => {
  user = await app.server.signUp();
  const computer = await FakeComputer.link(app.server, user);
  return computer.connect();
};

describe('a computer', () => {
  it('is linked with the code read in the app, and opens as soon as it arrives', async () => {
    user = await app.server.signUp();
    const page = await app.open('/more', user);
    await press(page, 'Computer');
    await see(page, 'Nessun computer collegato').waitFor();
    await page.getByRole('button', { name: 'Collega un computer' }).last().click();
    await press(page, 'Crea il codice');
    const line = await see(page, /install\.ps1/).innerText();
    expect(line).toContain(`irm ${app.server.url}/computer/install.ps1`);
    const code = /-Code ([A-Z\d]{4}-[A-Z\d]{4})$/.exec(line)?.[1] ?? '';

    const computer = await FakeComputer.link(app.server, user, { code });
    await page.getByRole('alert').getByText('«MSI» è collegato').waitFor();
    await see(page, /con un account suo, «jarvis»/).waitFor();
    await see(page, 'C:\\Progetti').waitFor();
    await computer.connect();
    await see(page, 'In linea').waitFor();

    await press(page, 'Cambia nome');
    await type(page, 'Nome del computer', 'PC dello studio');
    await confirm(page, 'Salva');
    await see(page, 'PC dello studio').waitFor();
    await press(page, 'Scollega');
    await confirm(page, 'Scollega');
    await see(page, 'Nessun computer collegato').waitFor();
    // Its channel is closed at once: the key that it holds opens nothing any more.
    await computer.closed;
    await expect(computer.connect()).rejects.toThrow();
  });

  it('works under the eyes of who asked, and puts everything back when told to', async () => {
    const computer = await linked();
    const { model } = app.server;
    const page = await app.open('/chat/new', user);
    model.reply(
      callTool('computer_code', {
        project: 'negozio',
        instructions: 'Correggi il totale del carrello',
      }),
      'Ci sto lavorando.',
    );
    await write(page, 'Il totale del carrello è sbagliato: correggilo');
    await press(page, 'Approva');
    await see(page, 'Ci sto lavorando.').waitFor();
    const id = await computer.nextTask();
    await computer.report(id, { output: 'Apro il progetto\n', step: 'Leggo src/cart.ts' });
    // In the conversation too it says what it is doing.
    const step = see(page, 'Leggo src/cart.ts');
    await step.waitFor();
    await expect.poll(() => inView(step)).toBe(true);
    await step.click();
    await page.waitForURL(/\/computers\/tasks\//);
    await see(page, 'Apro il progetto').waitFor();
    await computer.report(id, { output: 'Eseguo 12 prove\n', step: 'Eseguo le prove' });
    await see(page, /Eseguo 12 prove/).waitFor();
    await see(page, 'Eseguo le prove').waitFor();

    model.reply('Ho corretto il totale: le prove passano.');
    await computer.finish(id, {
      text: 'Ora lo sconto **viene contato**.',
      changes: [{ path: 'src/cart.ts', change: 'modified', added: 3, removed: 1 }],
      undoable: true,
    });
    await see(page, /Ora lo sconto/).waitFor();
    await see(page, 'src/cart.ts').waitFor();
    await see(page, '+3 −1').waitFor();
    computer.answers.undo = () => ({ restored: ['src/cart.ts'] });
    await press(page, 'Annulla le modifiche');
    await confirm(page, 'Annulla le modifiche');
    await page.getByRole('alert').getByText('Ripristinato 1 file').waitFor();
    await see(page, /^Annullato/).waitFor();
    expect(computer.requests('undo')).toEqual([{ taskId: id }]);
    await press(page, 'Apri la conversazione');
    await see(page, 'Ho corretto il totale: le prove passano.').waitFor();
    await computer.disconnect();
  });

  it('stops at once, whatever it is doing', async () => {
    const computer = await linked();
    const stopped: string[] = [];
    computer.onStop = (id) => {
      stopped.push(id);
      void computer.stopTask(id);
    };
    const run = { folder: 'negozio', command: 'npm run build' };
    const page = await app.open('/computers', user);
    await see(page, /^Chiedi a JARVIS/).waitFor();
    await app.server.use(user, 'computer_run', run, { approve: true });
    await app.server.use(user, 'computer_run', { ...run, command: 'npm test' }, { approve: true });
    const first = await computer.nextTask();
    await computer.report(first, { output: 'Compilo\n', step: 'Compilo src/main.ts' });
    await see(page, 'Compilo src/main.ts').waitFor();
    await press(page, 'Ferma tutto');
    await page.getByRole('alert').getByText('Fermati 2 lavori').waitFor();
    expect(stopped.sort()).toEqual(computer.tasks.map(({ id }) => id).sort());
    await expect.poll(() => page.getByRole('button', { name: 'Ferma tutto' }).count()).toBe(0);
    await see(page, /^negozio · Fermato/).waitFor();
    const { items } = await user.api.call(API.listComputerTasks, { query: {} });
    expect(items.map(({ status }) => status)).toEqual(['stopped', 'stopped']);
    await computer.disconnect();
  });
});
