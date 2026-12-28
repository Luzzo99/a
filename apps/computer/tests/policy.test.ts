import fs from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { Workspace } from './support/workspace';

describe('the rules of the owner of the computer', () => {
  it('allow nothing when they are not there', async () => {
    const { rules } = await Workspace.create();
    fs.rmSync(rules.path);
    expect(rules.read()).toMatchObject({ account: null, folders: [] });
  });

  it('are not taken as missing by who may not read them', async () => {
    const { rules } = await Workspace.create();
    const closed = Object.assign(new Error('operation not permitted'), { code: 'EPERM' });
    vi.spyOn(fs, 'statSync').mockImplementation(() => {
      throw closed;
    });
    syncBuiltinESMExports();
    onTestFinished(() => {
      vi.restoreAllMocks();
      syncBuiltinESMExports();
    });
    expect(() => rules.read()).toThrow(
      'Le regole si leggono solo da un terminale aperto come amministratore',
    );
  });

  it('stop everything when what is written there makes no sense', async () => {
    const { rules } = await Workspace.create();
    await writeFile(rules.path, '{"folders":');
    expect(() => rules.read()).toThrow('non si legge');
    await writeFile(rules.path, '{"folders": "C:\\\\"}');
    expect(() => rules.read()).toThrow('non è valido: folders');
  });
});
