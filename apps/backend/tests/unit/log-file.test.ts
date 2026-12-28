import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { LogFile } from '../../src/core/log-file';
import { createLogger } from '../../src/core/logger';

describe('LogFile', () => {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-registro-'));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('keeps the last files, and goes on in the one it finds', () => {
    const folder = join(root, 'cartella', 'nuova');
    const path = join(folder, 'server.log');
    for (let line = 1; line <= 40; line += 1) {
      // A server that starts again at every line.
      const short = new LogFile(path, 30);
      short.write(`riga ${line}\n`);
      short.close();
    }
    const file = new LogFile(path, 30);
    for (let line = 41; line <= 80; line += 1) file.write(`riga ${line}\n`);
    file.close();
    expect(readdirSync(folder).sort()).toEqual([
      'server.log',
      'server.log.1',
      'server.log.2',
      'server.log.3',
    ]);
    const text = ['.3', '.2', '.1', '']
      .map((end) => readFileSync(`${path}${end}`, 'utf8'))
      .join('');
    const lines = text.trim().split('\n');
    expect(lines.at(-1)).toBe('riga 80');
    expect(lines).toEqual(lines.map((_, index) => `riga ${81 - lines.length + index}`));
    expect(lines.length).toBeLessThan(30);
  });

  it('never stops the server, wherever it has to write', () => {
    const occupied = join(root, 'occupato');
    writeFileSync(occupied, '');
    expect(() => new LogFile(join(occupied, 'server.log')).write('riga\n')).not.toThrow();
    expect(() => new LogFile(root).write('riga\n')).not.toThrow();
  });

  it('is where the server writes, without the secrets', () => {
    const path = join(root, 'server.log');
    const config = { logLevel: 'info', env: 'production', version: '1' } as const;
    const logger = createLogger(config, new LogFile(path));
    logger.info({ body: { password: 'segreto' } }, 'pronto');
    logger.fatal({ err: new Error('finito') }, 'fermo');
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    expect(lines.map((line) => (JSON.parse(line) as { msg: string }).msg)).toEqual([
      'pronto',
      'fermo',
    ]);
    expect(lines.join()).not.toContain('segreto');
  });
});
