import { API } from '@jarvis/types';
import type { Page } from 'playwright';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { docx } from '../../apps/backend/tests/support/files';
import { App, checkPages, confirm, press, see, type, type TestUser, pick } from './support';

let app: App;
let user: TestUser;
beforeAll(async () => {
  app = await App.start();
});
beforeEach(async () => {
  user = await app.server.signUp();
});
checkPages(() => app);
afterAll(() => app.close());

async function upload(page: Page, name: string, buffer: Buffer): Promise<void> {
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    press(page, 'Carica un documento'),
  ]);
  await chooser.setFiles({ name, mimeType: 'application/octet-stream', buffer });
}

describe('the memory', () => {
  it('is written, found, corrected and deleted', async () => {
    const page = await app.open('/memory', user);
    await press(page, 'Nuovo ricordo');
    await type(page, 'Cosa devo ricordare', 'Preferisco i voli del mattino');
    await pick(page, 'Preferenze');
    await page.getByRole('switch', { name: 'Sempre presente' }).click();
    await press(page, 'Aggiungi');
    await see(page, 'Preferisco i voli del mattino').waitFor();
    await pick(page, 'Eventi');
    await see(page, 'Nessun ricordo').waitFor();

    await type(page, 'Cerca nei ricordi', 'voli del mattino');
    await press(page, /^Preferisco i voli del mattino/);
    await see(page, /^Aggiunto da te/).waitFor();
    await type(page, 'Cosa devo ricordare', 'Preferisco i voli della sera');
    await press(page, 'Salva');
    await type(page, 'Cerca nei ricordi', '');
    await pick(page, 'Tutti');
    await press(page, /^Preferisco i voli della sera/);
    await press(page, 'Elimina ricordo');
    await confirm(page, 'Elimina');
    await see(page, 'Nessun ricordo').waitFor();
    expect((await user.api.call(API.listMemories, { query: {} })).items).toEqual([]);
  });

  it('says when it is switched off, and is emptied at once', async () => {
    await user.api.call(API.createMemory, { body: { content: 'Ho un gatto' } });
    const page = await app.open('/settings/privacy', user);
    await page.getByRole('switch', { name: 'Memoria' }).click();
    await press(page, /^Cancella tutti i ricordi/);
    await page.getByRole('dialog').getByText('per sempre 1 ricordo').waitFor();
    await page.getByRole('dialog').getByRole('button').last().click();
    await see(page, '1 ricordo cancellato').waitFor();
    await page.goto(`${app.server.url}/memory`);
    await see(page, 'La memoria è spenta').waitFor();
    await see(page, 'Nessun ricordo').waitFor();
  });
});

describe('a document', () => {
  it('is uploaded, read, found and explained', async () => {
    const page = await app.open('/documents', user);
    const text = ['Contratto di affitto', 'Il canone è di 700 euro al mese.'];
    await upload(page, 'Affitto.docx', docx(text));
    await see(page, 'JARVIS lo sta leggendo').waitFor();
    await press(page, /^Affitto\.docx/);
    await see(page, 'Il canone è di 700 euro al mese.').waitFor();

    app.server.model.reply('Paghi **700 euro** ogni mese.');
    await press(page, 'Riassumi con JARVIS');
    await see(page, 'Paghi 700 euro ogni mese.').waitFor();
    expect(page.url()).toContain('/chat/');

    await page.goto(`${app.server.url}/documents`);
    await type(page, 'Cerca nei documenti', 'canone di affitto');
    await press(page, /^Affitto\.docx .*700 euro/);
    await press(page, 'Elimina documento');
    await confirm(page, 'Elimina');
    await see(page, 'Niente nei tuoi documenti').waitFor();
    await type(page, 'Cerca nei documenti', '');
    await see(page, 'Nessun documento').waitFor();
  });

  it('that cannot be read says why', async () => {
    const page = await app.open('/documents', user);
    await upload(page, 'foto.png', Buffer.from('89504e470d0a1a0a', 'hex'));
    await page.getByRole('alert').waitFor();
    app.takeProblems();
    await upload(page, 'rotto.pdf', Buffer.from('%PDF-1.4 niente'));
    await press(page, /^rotto\.pdf Non è stato possibile leggerlo/);
    await see(page, /danneggiat|non è (stato )?possibile/i).waitFor();
    await press(page, 'Elimina documento');
    await page.getByRole('dialog').getByText('rotto.pdf').waitFor();
  });
});

describe('a project', () => {
  it('keeps together things to do, documents and conversations', async () => {
    const page = await app.open('/projects', user);
    await press(page, 'Nuovo progetto');
    await type(page, 'Nome', 'Trasloco');
    await type(page, 'Descrizione (facoltativo)', 'Casa nuova a giugno');
    await press(page, 'Aggiungi');
    await see(page, 'Casa nuova a giugno').waitFor();

    await press(page, 'Nuova cosa da fare');
    await type(page, 'Cosa c’è da fare', 'Comprare le scatole');
    await press(page, 'Aggiungi');
    await see(page, 'Comprare le scatole').waitFor();
    await upload(page, 'preventivo.txt', Buffer.from('Il furgone costa 200 euro'));
    await press(page, /^preventivo\.txt/);
    await see(page, 'Il furgone costa 200 euro').waitFor();
    await page.goBack();

    await press(page, 'Nuova chat');
    app.server.model.reply('Prenota il furgone');
    await page.getByPlaceholder('Scrivi a JARVIS').fill('Da dove comincio?');
    await press(page, 'Invia');
    await see(page, 'Prenota il furgone').waitFor();
    const { items } = await user.api.call(API.listProjects);
    const { id } = items[0] as { id: string };
    const inside = { query: { projectId: id } };
    expect((await user.api.call(API.listTodos, inside)).items).toHaveLength(1);
    expect((await user.api.call(API.listDocuments, inside)).items).toHaveLength(1);
    expect((await user.api.call(API.listConversations, inside)).items).toHaveLength(1);

    await page.goto(`${app.server.url}/projects/${id}`);
    await press(page, 'Modifica progetto');
    await page.getByRole('tab', { name: 'Completato' }).click();
    await press(page, 'Salva');
    await see(page, 'Completato').waitFor();
    await press(page, 'Modifica progetto');
    await press(page, 'Elimina progetto');
    await confirm(page, 'Elimina');
    await see(page, 'Buon').waitFor();
    await page.goto(`${app.server.url}/projects`);
    await see(page, 'Nessun progetto').waitFor();
    // What was in it is still there.
    expect((await user.api.call(API.listTodos, { query: {} })).items).toHaveLength(1);
  });
});

describe('the finances', () => {
  it('add up what goes in and out', async () => {
    const page = await app.open('/finance', user);
    await press(page, 'Nuovo movimento');
    await type(page, 'Importo', 'dodici');
    await see(page, 'Scrivi un importo').waitFor();
    await type(page, 'Importo', '1.012,50');
    await pick(page, 'Casa');
    await type(page, 'Descrizione (facoltativo)', 'Divano');
    await press(page, 'Aggiungi');
    await see(page, 'Divano').waitFor();

    await press(page, 'Nuovo movimento');
    await page.getByRole('tab', { name: 'Entrata' }).click();
    await type(page, 'Importo', '2000');
    await pick(page, 'Stipendio');
    await press(page, 'Aggiungi');
    await see(page, /^Saldo del mese: 987,50/).waitFor();

    await press(page, /^Divano/);
    await press(page, 'Elimina movimento');
    await see(page, /^Saldo del mese: 2\.?000,00/).waitFor();
    await press(page, 'Mese precedente');
    await see(page, 'Nessun movimento in questo mese').waitFor();

    await page.goto(`${app.server.url}/settings/dashboard`);
    await page.getByRole('switch', { name: 'Finanze del mese' }).click();
    await press(page, 'Sposta su Finanze del mese');
    const place = async () => {
      const { dashboard } = await user.api.call(API.getSettings);
      return dashboard.slice(dashboard.findIndex(({ id }) => id === 'finance')).slice(0, 2);
    };
    await expect.poll(place).toMatchObject([{ id: 'finance', visible: true }, { id: 'memory' }]);
    await page.goto(app.server.url);
    await see(page, 'Finanze del mese').waitFor();
    await see(page, /^2\.?000,00/).waitFor();
  });
});

describe('an agent of the user', () => {
  it('is created, answers and is deleted', async () => {
    const page = await app.open('/agents', user);
    await press(page, 'Nuovo agente');
    await type(page, 'Nome', 'Sommelier');
    await type(page, 'Di cosa si occupa', 'Consiglia i vini adatti ai piatti');
    await type(page, 'Istruzioni', 'Proponi sempre un vino italiano.');
    await press(page, 'Aggiungi');
    await press(page, /^Sommelier/);
    await press(page, 'Parla con questo agente');
    app.server.model.reply('Un Barolo.');
    await page.getByPlaceholder('Scrivi a JARVIS').fill('Che vino con il brasato?');
    await press(page, 'Invia');
    await see(page, 'Un Barolo.').waitFor();
    await see(page, 'Sommelier').waitFor();
    expect(app.server.model.agentRequests.at(-1)?.system).toContain('un vino italiano');

    await page.goto(`${app.server.url}/agents`);
    await press(page, /^Sommelier/);
    await press(page, 'Elimina agente');
    await confirm(page, 'Elimina');
    await see(page, 'Crea un agente con istruzioni').waitFor();
  });
});
