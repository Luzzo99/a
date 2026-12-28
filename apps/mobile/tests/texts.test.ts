import { ErrorCodeSchema } from '@jarvis/types';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '@/i18n/en';
import { it as italian } from '@/i18n/it';
import { newId } from '@/services/id';
import { spokenText } from '@/services/voice/script';

type Texts = { [key: string]: string | Texts };
const flat = (texts: Texts, prefix = ''): [string, string][] =>
  Object.entries(texts).flatMap(([key, value]) =>
    typeof value === 'string' ? [[prefix + key, value]] : flat(value, `${prefix}${key}.`),
  );
/** How JARVIS says it to who is given the "Lei", with the ending of a plural after it. */
const FORMAL = /_formal(_one|_other)?$/;
const variables = (text: string) => [...text.matchAll(/\{\{(\w+)/g)].map(([, name]) => name).sort();

describe('the texts', () => {
  const english = new Map(flat(en as Texts));
  const all = flat(italian as unknown as Texts);

  it('have a polite form only in Italian, each beside the other one', () => {
    const polite = all.filter(([key]) => FORMAL.test(key));
    expect(polite.length).toBeGreaterThan(5);
    expect([...english.keys()].filter((key) => FORMAL.test(key))).toEqual([]);
    const plain = new Map(all);
    const alone = polite.filter(([key, text]) => {
      const other = plain.get(key.replace(FORMAL, '$1'));
      return !text.trim() || !other || variables(text).join() !== variables(other).join();
    });
    expect(alone).toEqual([]);
  });

  it('exist in every language, with the same variables', () => {
    const all = flat(italian as unknown as Texts).filter(([key]) => !FORMAL.test(key));
    expect([...english.keys()].sort()).toEqual(all.map(([key]) => key).sort());
    const different = all.filter(
      ([key, text]) =>
        // In the singular the number can be a word.
        !key.endsWith('_one') &&
        variables(text).join() !== variables(english.get(key) ?? '').join(),
    );
    expect(different).toEqual([]);
    expect(all.filter(([key, text]) => !text.trim() || !english.get(key)?.trim())).toEqual([]);
  });

  it('explain every error of the server', () => {
    expect(Object.keys(italian.errors.codes).sort()).toEqual([...ErrorCodeSchema.options].sort());
  });

  it('call the pages as JARVIS does when it says where to go', () => {
    const root = join(__dirname, '../../..');
    const said = ['apps/backend/src', 'packages/agent-sdk/src', 'apps/mobile/src/i18n']
      .flatMap((folder) =>
        readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
          .filter((file) => file.endsWith('.ts'))
          .map((file) => readFileSync(join(root, folder, file), 'utf8')),
      )
      .flatMap((code) => [...code.matchAll(/(?:Altro|More) > ([^.,:'"`}]+)/g)])
      .map(([, page]) => page);
    expect(said.length).toBeGreaterThan(5);
    const names: string[] = [
      ...Object.values(italian.more),
      ...Object.values(en.more),
      // Still to be written: until then no computer can be linked, and nobody reads these.
      'Computer',
      'Computers',
    ];
    expect([...new Set(said)].filter((page) => !names.includes(page!))).toEqual([]);
  });
});

describe('an answer read aloud', () => {
  it('keeps the words and leaves out the signs', () => {
    expect(
      spokenText(
        '## Il programma\n\nEcco **tre** cose, come [scritto qui](https://example.com):\n\n- la `prima`\n- la *seconda*\n\n> Fine',
      ),
    ).toBe('Il programma\nEcco tre cose, come scritto qui:\nla prima\nla seconda\nFine');
  });

  it('skips what makes no sense by voice', () => {
    expect(
      spokenText(
        'Ecco:\n\n```js\nlet a = 1;\n```\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n---\n\nFatto.',
      ),
    ).toBe('Ecco:\nFatto.');
  });
});

it('identifiers are random and in the form the server accepts', () => {
  const ids = Array.from({ length: 200 }, newId);
  expect(new Set(ids).size).toBe(200);
  for (const id of ids) {
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  }
});
