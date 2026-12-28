import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const project = (name: string) => readFileSync(new URL(`../../../../${name}`, import.meta.url));

/** What can be checked everywhere. The installation itself is tried on a real Windows: `tests/windows`. */
describe('the installer for Windows', () => {
  const bytes = project('infrastructure/windows/install.ps1');
  const text = bytes.toString('utf8');

  it('is understood also by a PowerShell that reads it as an old text of Windows', () => {
    // There a letter of more than one byte can become a quotation mark, which ends a text too early.
    const quotes = [0x82, 0x84, 0x91, 0x92, 0x93, 0x94];
    const wrong = text
      .split('\n')
      .filter((line) => Buffer.from(line).some((byte) => quotes.includes(byte)));
    expect(wrong).toEqual([]);
  });

  it('has no name followed by a question mark, which Windows would read as part of the name', () => {
    const wrong = text.split('\n').filter((line) => /"[^"]*\$\w+\?[^"]*"/.test(line));
    expect(wrong).toEqual([]);
  });

  it('has no mark at its beginning, which would stop who runs it from its address', () => {
    expect(text.startsWith('# JARVIS')).toBe(true);
  });

  it('is started by the same line wherever it is written, from the branch that it installs', () => {
    const line = /irm (https:\/\/\S+\/install\.ps1) \| iex/;
    const [, branch] = /\[string\] \$Ref = '([^']+)'/.exec(text)!;
    const address = `https://raw.githubusercontent.com/luzzo99/a/${branch}/infrastructure/windows/install.ps1`;
    const places = [
      'infrastructure/windows/install.ps1',
      'README.md',
      'apps/mobile/src/services/computers.ts',
    ];
    for (const place of places) {
      expect(line.exec(project(place).toString())?.[1], place).toBe(address);
    }
  });

  it('prepares the server with the pnpm of this project', () => {
    const { packageManager } = JSON.parse(project('package.json').toString()) as {
      packageManager: string;
    };
    const [, version] = packageManager.split('@');
    expect(text).toContain(`Version = '${version}'`);
    expect(text).toContain(`/pnpm-${version}.tgz`);
  });

  it('brings the Node.js that the server is tried with', () => {
    const [, version] = /FROM node:([\d.]+)/.exec(
      project('infrastructure/docker/Dockerfile').toString(),
    )!;
    expect(text).toContain(`Version = '${version}'`);
    expect(text).toContain(`/node-v${version}-win-x64.zip`);
    expect(text).toContain(`/node-v${version}-win-arm64.zip`);
  });

  it('knows the sum of everything it gets from others', () => {
    const files = [...text.matchAll(/'(https:\/\/[^']+\.(?:zip|tgz|exe|msi))',\s+'(\w+)'/g)];
    expect(files).toHaveLength(10);
    for (const [, url, sum] of files) expect(sum, url).toMatch(/^[0-9a-f]{64}$/);
  });
});
