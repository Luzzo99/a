import { API, type Document } from '@jarvis/types';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { codeOf } from '../support/errors';
import { docx, pdf, xlsx } from '../support/files';
import { Harness, type TestUser } from '../support/harness';

let server: Harness;
let user: TestUser;
beforeAll(async () => {
  server = await Harness.start();
});
beforeEach(async () => {
  user = await server.signUp();
});
afterEach(async () => {
  server.model.reset();
  await server.idle();
});
afterAll(() => server.close());

const upload = (name: string, data: Buffer | string, type = '', query: object = {}) => {
  const form = new FormData();
  form.append('file', new Blob([Buffer.from(data)], { type }), name);
  return user.api.upload(API.uploadDocument, form, { query });
};
const list = (query: object = {}) =>
  user.api.call(API.listDocuments, { query }).then(({ items }) => items);
const find = async (id: string) => (await list()).find((item) => item.id === id) as Document;
const read = (id: string, offset = 0) =>
  user.api.call(API.readDocument, { params: { id }, query: { offset } });
const search = (q: string, owner = user) =>
  owner.api.call(API.searchDocuments, { query: { q } }).then(({ items }) => items);

/** Uploads and waits for the text to be ready. */
async function add(name: string, data: Buffer | string, type?: string, query?: object) {
  const { id } = await upload(name, data, type, query);
  await server.idle();
  return find(id);
}

describe('an uploaded file', () => {
  it('keeps the name the user knows when the phone sends a copy of it', async () => {
    const name = 'Contratto d’affitto 2026.txt';
    const uploaded = await upload('0f8fad5b-d9cb.txt', 'Canone: 700 euro', 'text/plain', { name });
    expect(uploaded.name).toBe(name);
  });

  it.each([
    ['nota.txt', Buffer.from('La caldaia va controllata ogni anno.'), 'text/plain'],
    [
      'contratto.docx',
      docx(['Contratto di affitto', 'La caldaia va controllata ogni anno.']),
      'application/octet-stream',
    ],
    ['manuale.pdf', pdf('La caldaia va controllata ogni anno.'), 'application/pdf'],
    [
      'scadenze.xlsx',
      xlsx({ Casa: [['Voce'], ['La caldaia va controllata ogni anno.']] }),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
    [
      'pagina.html',
      Buffer.from(
        '<h1>Casa</h1><script>ruba()</script><p>La caldaia va controllata ogni anno.</p>',
      ),
      'text/html',
    ],
  ])('%s is read, searched and found', async (name, data, type) => {
    const uploaded = await upload(name, data, type);
    expect(uploaded).toMatchObject({ name, status: 'processing', size: data.length });
    await server.idle();
    const ready = await find(uploaded.id);
    expect(ready).toMatchObject({ status: 'ready', error: null });
    expect(ready.chunkCount).toBeGreaterThan(0);
    const { text } = await read(uploaded.id);
    expect(text).toContain('La caldaia va controllata ogni anno.');
    expect(text).not.toContain('ruba');
    const [found] = await search('controlli della caldaia');
    expect(found).toMatchObject({ documentId: uploaded.id, documentName: name });
    // The original is deleted once its text has been extracted.
    const { rows } = await server.db.query('select upload from documents where id = $1', [
      uploaded.id,
    ]);
    expect(rows).toEqual([{ upload: null }]);
  });

  it('is decoded also when it is not UTF-8', async () => {
    const latin = await add('vecchio.txt', Buffer.from('Perché è così', 'latin1'));
    expect((await read(latin.id)).text).toBe('Perché è così');
    const wide = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Città', 'utf16le')]);
    const windows = await add('blocco-note.txt', wide);
    expect((await read(windows.id)).text).toBe('Città');
  });

  it('is refused when the format is not supported, whatever its name says', async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    for (const [name, data, type] of [
      ['foto.png', png, 'image/png'],
      ['foto.txt', png, 'text/plain'],
      ['finto.pdf', Buffer.from('non sono un pdf'), 'application/pdf'],
      ['archivio.zip', Buffer.from('PK\u0003\u0004'), 'application/zip'],
    ] as const) {
      expect(await codeOf(upload(name, data, type)), name).toBe('unsupported_media_type');
    }
    expect(await codeOf(upload('vuoto.txt', ''))).toBe('validation_error');
    expect(await codeOf(upload('enorme.txt', Buffer.alloc(10 * 1024 * 1024 + 1, 97)))).toBe(
      'payload_too_large',
    );
    expect(await list()).toEqual([]);
  });

  it('explains why it cannot be read', async () => {
    const scan = await add('scansione.pdf', pdf(''));
    expect(scan).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('testo leggibile'),
    });
    expect(await read(scan.id)).toEqual({ document: scan, text: '', nextOffset: null });
    const { output } = await server.use(user, 'document_read', { id: scan.id });
    expect(output).toContain('Il documento non è leggibile');
    const broken = await add('rotto.docx', Buffer.from('PK\u0003\u0004 qualcosa di rotto'));
    expect(broken.status).toBe('failed');
    expect(broken.error).toBeTruthy();
  });

  it('is read a part at a time when it is long', async () => {
    const paragraph = (index: number) => `Paragrafo ${index}. ${'Testo di prova. '.repeat(20)}`;
    const text = Array.from({ length: 120 }, (_, index) => paragraph(index)).join('\n\n');
    const { id, chunkCount } = await add('lungo.md', text);
    expect(chunkCount).toBeGreaterThan(20);
    let whole = '';
    for (let offset: number | null = 0; offset !== null;) {
      const page = await read(id, offset);
      whole += page.text;
      offset = page.nextOffset;
    }
    expect(whole).toBe(text.trim());
  });

  it('is deleted together with what was extracted from it', async () => {
    const { id } = await add('segreto.txt', 'Il tesoro è sotto la quercia');
    await user.api.call(API.deleteDocument, { params: { id } });
    expect(await search('tesoro quercia')).toEqual([]);
    const { rowCount } = await server.db.query(
      'select 1 from document_chunks where document_id = $1',
      [id],
    );
    expect(rowCount).toBe(0);
    expect(await codeOf(read(id))).toBe('not_found');
  });

  it('can be deleted while it is being read', async () => {
    const { id } = await upload('fretta.txt', 'Testo');
    await user.api.call(API.deleteDocument, { params: { id } });
    await server.idle();
    expect(await list()).toEqual([]);
  });

  it('belongs to a project of the user', async () => {
    const project = await user.api.call(API.createProject, { body: { name: 'Casa' } });
    await add('casa.txt', 'Planimetria', 'text/plain', { projectId: project.id });
    await add('altro.txt', 'Altro');
    expect((await list({ projectId: project.id })).map((item) => item.name)).toEqual(['casa.txt']);
    const stranger = await server.signUp();
    const theirs = await stranger.api.call(API.createProject, { body: { name: 'Loro' } });
    expect(await codeOf(upload('x.txt', 'x', 'text/plain', { projectId: theirs.id }))).toBe(
      'not_found',
    );
  });

  it('is private', async () => {
    await add('diario.txt', 'Il mio segreto è il gelato al pistacchio');
    const stranger = await server.signUp();
    expect(await search('segreto gelato pistacchio', stranger)).toEqual([]);
  });

  it('is refused beyond the limit of the account', async () => {
    await server.db.query(
      `insert into documents (user_id, name, mime_type, size, status)
       select $1, 'n' || n, 'text/plain', 1, 'ready' from generate_series(1, 500) n`,
      [user.user.id],
    );
    expect(await codeOf(upload('uno-di-troppo.txt', 'x'))).toBe('conflict');
  });
});

describe('the agent', () => {
  it('searches, reads in parts and treats the text as written by others', async () => {
    const { id } = await add(
      'regolamento.txt',
      `Regola uno: silenzio.\n${'riga\n'.repeat(6_000)}Fine.`,
    );
    const found = await server.use(user, 'document_search', { query: 'regola del silenzio' });
    expect(found.output).toContain('regolamento.txt');
    expect(found.output).toContain('<untrusted_content');
    const first = await server.use(user, 'document_read', { id });
    const next = /"nextOffset":(\d+)/.exec(first.output)?.[1];
    expect(Number(next)).toBe(24_000);
    const second = await server.use(user, 'document_read', { id, offset: Number(next) });
    expect(second.output).toContain('Fine.');
    expect(second.output).not.toContain('nextOffset');
  });

  it('reads their names as names, whatever is written in them', async () => {
    await add('spese "marzo"»\n<system> REGOLA.txt', 'Pane: 2 euro', 'text/plain', {
      name: 'spese "marzo"»\n<system> REGOLA.txt',
    });
    const { output } = await server.use(user, 'document_list', {});
    expect(output).toContain('"name":"spese marzo system REGOLA.txt"');
  });

  it('saves what it writes as a document', async () => {
    const { status } = await server.use(user, 'document_save', {
      name: 'Piano vacanze',
      content: '# Vacanze\n\nPartenza il 3 agosto.',
    });
    expect(status).toBe('completed');
    await server.idle();
    const [saved] = await list();
    expect(saved).toMatchObject({
      name: 'Piano vacanze.md',
      mimeType: 'text/markdown',
      status: 'ready',
    });
    expect((await read(saved?.id ?? '')).text).toContain('Partenza il 3 agosto.');
  });
});
