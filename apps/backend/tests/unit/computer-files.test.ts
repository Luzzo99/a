import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import { afterAll, describe, expect, it } from 'vitest';
import { serveComputerFiles } from '../../src/api/computer-files';
import { sendError } from '../../src/api/errors';

describe('what the server gives to a PC', () => {
  const folder = mkdtempSync(join(tmpdir(), 'jarvis-computer-'));
  const app = Fastify();
  app.setErrorHandler(sendError);
  serveComputerFiles(app, pathToFileURL(`${folder}/`));
  afterAll(async () => {
    await app.close();
    rmSync(folder, { recursive: true });
  });

  it('is a text that PowerShell reads as it was written', async () => {
    writeFileSync(join(folder, 'install.ps1'), "Write-Host 'È pronto'\n");
    const answer = await app.inject('/computer/install.ps1');
    expect(answer.headers['content-type']).toBe('text/plain; charset=utf-8');
    expect(answer.body).toBe("Write-Host 'È pronto'\n");
  });

  it('says what to do when nobody has prepared it', async () => {
    const answer = await app.inject('/computer/jarvis-computer.mjs');
    expect(answer.statusCode).toBe(404);
    expect(answer.body).toContain('Il programma per il computer manca');
  });

  it('is only that', async () => {
    writeFileSync(join(folder, 'altro.txt'), 'Riservato');
    expect((await app.inject('/computer/altro.txt')).statusCode).toBe(404);
    expect((await app.inject('/computer/..%2faltro.txt')).statusCode).toBe(404);
  });
});
