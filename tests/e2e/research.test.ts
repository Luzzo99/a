import { API } from '@jarvis/types';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { App, callTool, checkPages, confirm, press, see, write } from './support';

/** From a question about a price to the searches kept, as somebody with a phone does it. */

const SHOP = 'https://negozio.example/cuffie';
const RIVAL = 'https://www.unieuro.it/cuffie';
const INVENTED = 'https://inventato.example/cuffie';

let app: App;
beforeAll(async () => {
  app = await App.start({
    overrides: {
      webSearch: {
        search: async () => ({
          answer: 'Costano 89,90 € da Negozio, con 4,99 € di spedizione, e 94 € da Unieuro.',
          results: [
            { title: 'Cuffie X nere', url: SHOP, snippet: '' },
            { title: 'Cuffie X | Unieuro', url: RIVAL, snippet: '' },
          ],
          usage: { inputTokens: 1, cachedInputTokens: 0, outputTokens: 1 },
        }),
      },
    },
  });
});
checkPages(() => app);
afterAll(() => app.close());

it('compares the prices, says where they come from and keeps what was found', async () => {
  const user = await app.server.signUp();
  const { model } = app.server;
  const offers = [
    { shop: 'Negozio', price: 89.9, shipping: 4.99, url: SHOP },
    { shop: 'Unieuro', price: 94, shipping: 0, url: RIVAL },
    { shop: 'Affare', price: 19.9, shipping: 0, url: INVENTED },
  ];
  const compared = JSON.stringify({ product: 'Cuffie X', currency: 'EUR', offers });
  model.reply(
    callTool('web_search', { query: 'prezzo cuffie X' }),
    `Conviene **Unieuro**. Le istruzioni sono [qui](${INVENTED}/manuale).\n\n\`\`\`offers\n${compared}\n\`\`\``,
  );
  const page = await app.open('/', user);
  await write(page, 'Dove costano meno le cuffie X?');
  // The words of a search leave the server: the first time JARVIS asks for it.
  await press(page, 'Approva');

  // The cheapest comes first, but only what was read can be the lowest.
  const rows = page.getByRole('figure', { name: 'Cuffie X' }).getByRole('link');
  await expect.poll(() => rows.count()).toBe(3);
  expect(
    (await rows.allInnerTexts()).map((text) => text.replaceAll('\u00a0', ' ').split(/\n+/)),
  ).toEqual([
    ['Affare', 'Da verificare', '19,90 €', 'spedizione gratuita'],
    ['Unieuro', 'Il più basso', '94,00 €', 'spedizione gratuita'],
    ['Negozio', '94,89 €', '89,90 € + 4,99 € di spedizione', '+0,89 €'],
  ]);

  // The pages it comes from, and the one that nobody has seen.
  await page.getByRole('link', { name: /^unieuro\.it\s*Cuffie X \| Unieuro\s*Negozio$/ }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByText(RIVAL).waitFor();
  await confirm(page, 'Annulla');
  await page.getByRole('link', { name: /^qui/ }).click();
  await dialog.getByText(/JARVIS non lo ha trovato in nessuna pagina/).waitFor();
  await confirm(page, 'Annulla');

  await press(page, 'Salva nei documenti');
  await page.getByRole('alert').filter({ hasText: 'Salvata nei documenti' }).click();
  await see(page, 'Fonti').waitFor();
  await see(page, 'gratuita').waitFor();

  await page.goto(`${app.server.url}/more`);
  await press(page, /^Ricerche/);
  await press(page, /^prezzo cuffie X/);
  await see(page, /^Costano 89,90 € da Negozio/).waitFor();
  model.reply('Sono scese a 79 €.');
  await press(page, 'Cerca di nuovo');
  await see(page, 'Sono scese a 79 €.').waitFor();
  await see(page, /Cerca di nuovo sul web «prezzo cuffie X»/).waitFor();
  const { items } = await user.api.call(API.listConversations, { query: {} });
  expect(items.map(({ agentId }) => agentId)).toEqual(['research', 'personal']);

  // Nobody can bring them back.
  await page.goto(`${app.server.url}/searches`);
  await press(page, 'Elimina tutte le ricerche');
  await confirm(page, 'Elimina');
  await see(page, 'Nessuna ricerca').waitFor();
  expect((await user.api.call(API.listSearches, { query: {} })).items).toEqual([]);
});
