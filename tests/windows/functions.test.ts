import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  askPowershell,
  FUNCTIONS,
  hasPowerShell,
  isDisposable,
  quoted,
  startPowershell,
  WINDOWS,
} from '../support/powershell';

// The first PowerShell of a computer that has just been switched on is slow.
vi.setConfig({ testTimeout: 120_000 });

const ask = <T>(script: string) => askPowershell<T>(`${FUNCTIONS}\n${script}`);

describe.runIf(hasPowerShell)('the pieces of the installer for Windows', () => {
  const folder = mkdtempSync(join(tmpdir(), "l'installatore "));
  afterAll(() => rmSync(folder, { recursive: true, force: true }));

  it('takes one address out of the networks that JARVIS cannot reach', async () => {
    const without = (address: string) =>
      ask<string[]>(`
        $networks = '10.0.0.0-10.255.255.255', '192.168.0.0-192.168.255.255'
        ConvertTo-Json -Compress @(Remove-Address $networks '${address}')`);
    const [others, home] = ['10.0.0.0-10.255.255.255', '192.168.0.0-192.168.255.255'];
    await expect(without('192.168.1.10')).resolves.toEqual([
      others,
      '192.168.0.0-192.168.1.9',
      '192.168.1.11-192.168.255.255',
    ]);
    await expect(without('192.168.0.0')).resolves.toEqual([others, '192.168.0.1-192.168.255.255']);
    await expect(without('10.255.255.255')).resolves.toEqual(['10.0.0.0-10.255.255.254', home]);
    await expect(without('93.184.216.34')).resolves.toEqual([others, home]);
  });

  it('writes the settings as the server reads them, and leaves the rest as it is', async () => {
    const file = join(folder, 'jarvis.env');
    writeFileSync(file, '# Le mie note\nPORT=4750\nLOG_LEVEL=debug\n');
    const values = {
      PORT: '4751',
      DATA_DIR: 'C:\\ProgramData\\JARVIS\\nuovi\\temi',
      ENCRYPTION_KEYS: 'k1:ab+/cd==',
      WEB_DIR: "D:\\L'altra cartella\\web #1",
    };
    const read = await ask<string[]>(`
      $places = @{ Settings = ${quoted(file)} }
      ${Object.entries(values)
        .map(([name, value]) => `Set-Setting '${name}' ${quoted(value)}`)
        .join('\n')}
      ConvertTo-Json -Compress @(${Object.keys(values)
        .map((name) => `(Get-Setting '${name}')`)
        .join(', ')}, (Get-Setting 'LOG_LEVEL'), "[$(Get-Setting 'MANCA')]")`);
    expect(read).toEqual([...Object.values(values), 'debug', '[]']);
    const text = readFileSync(file, 'utf8');
    expect(text.startsWith("# Le mie note\nPORT='4751'\nLOG_LEVEL=debug\n")).toBe(true);
    expect(parseEnv(text)).toEqual({ ...values, LOG_LEVEL: 'debug' });
  });

  it('describes to Windows a program whose folders have any name', async () => {
    const words = '"C:\\Rossi & figli\\main.js" "--settings=C:\\<a>.env"';
    const task = await ask<string[]>(`
      $root = 'C:\\Rossi & figli'
      $task = ([xml] (New-TaskXml 'Lavora & risponde' '<UserId>S-1-5-19</UserId>' ${quoted(words)})).Task
      ConvertTo-Json -Compress @($task.RegistrationInfo.Description, $task.Principals.Principal.UserId,
        $task.Actions.Exec.Command, $task.Actions.Exec.Arguments, $task.Settings.Enabled)`);
    expect(task).toEqual([
      'Lavora & risponde',
      'S-1-5-19',
      'C:\\Rossi & figli\\node\\node.exe',
      words,
      'false',
    ]);
  });

  it('reads what Tailscale already gives to the other devices', async () => {
    const proxy = (address: string) => ({ Handlers: { '/': { Proxy: address } } });
    const served = {
      TCP: { 443: { HTTPS: true }, 8443: { HTTPS: true } },
      Web: {
        'pc.tail1234.ts.net:443': proxy('http://127.0.0.1:8080'),
        'pc.tail1234.ts.net:8443': proxy('http://127.0.0.1:4750'),
      },
    };
    const doorsOf = (json: object) =>
      ask<Record<string, string>>(
        `ConvertTo-Json -Compress (Get-Door ${quoted(JSON.stringify(json))})`,
      );
    const doors = await doorsOf(served);
    expect(Object.keys(doors).sort()).toEqual(['443', '8443']);
    expect(doors[443]).toContain('http://127.0.0.1:8080');
    expect(doors[8443]).toContain('http://127.0.0.1:4750');
    await expect(doorsOf({})).resolves.toEqual({});
  });

  it.runIf(WINDOWS)('accepts for the projects only a folder made for them', async () => {
    const answers = [
      'C:\\Progetti',
      '"C:\\I miei progetti\\"',
      'c:\\Progetti\\..\\Lavoro',
      'C:\\',
      'C:',
      'Progetti',
      '\\\\server\\Progetti',
      'C:\\Windows',
      'C:\\Progetti\\..\\Program Files',
    ];
    const folders = await ask<string[]>(`
      ConvertTo-Json -Compress @(${answers.map((answer) => `"$(Get-ProjectFolder ${quoted(answer)})"`).join(', ')},
        "$(Get-ProjectFolder $env:USERPROFILE)")`);
    expect(folders).toEqual([
      'C:\\Progetti',
      'C:\\I miei progetti',
      'c:\\Lavoro',
      ...Array.from({ length: 7 }, () => ''),
    ]);
  });

  it.runIf(WINDOWS)('goes on with the same options in the window of an administrator', async () => {
    mkdirSync(join(folder, 'C & D'));
    const script = join(folder, 'C & D', 'install.ps1');
    writeFileSync(
      script,
      '\uFEFFparam($Projects, $Claude, [switch] $Yes, [switch] $Menu, [switch] $OwnWindow)\n' +
        'ConvertTo-Json -Compress @($Projects, $Claude, "$Yes", "$Menu", "$OwnWindow")\n',
    );
    const projects = "C:\\L'altra cartella $env:TEMP `n; exit";
    const line = await ask<string>(`
      $From = ${quoted(script)}
      $given = [ordered] @{ Projects = ${quoted(projects)}; Claude = 'C:\\Program Files\\claude.exe'
        Yes = [switch] $true; Menu = [switch] $false; From = 'altro.ps1' }
      ConvertTo-Json -Compress (Get-OwnCommand)`);
    const { text } = await startPowershell(line);
    expect(JSON.parse(text)).toEqual([
      projects,
      'C:\\Program Files\\claude.exe',
      'True',
      'False',
      'True',
    ]);
  });

  it.runIf(isDisposable)(
    'takes away at the next start of Windows the folder of an account that has gone',
    async () => {
      const { folder, left, reason } = await ask<Record<string, string>>(`
        $cleanupTask = 'JARVIS Cleanup'
        Add-Type -Namespace Prova -Name Profiles -MemberDefinition @'
[DllImport("userenv.dll", CharSet = CharSet.Unicode)]
public static extern int CreateProfile(string sid, string name, System.Text.StringBuilder path, uint length);
'@
        # An account that has a folder, and that nobody has ever used.
        $account = New-LocalUser 'jarvisprova' -NoPassword
        $sid = $account.SID.Value
        $path = New-Object Text.StringBuilder 260
        $code = [Prova.Profiles]::CreateProfile($sid, $account.Name, $path, 260)
        if ($code -or -not (Test-Path "$path")) { throw "No folder: $code" }
        # Somebody has it open for a while.
        $open = [IO.File]::Open("$path\\aperto.txt", 'Create', 'Write', 'None')
        Register-Cleanup $sid "$path"
        $account | Remove-LocalUser
        # What the next start does.
        Get-Task 'JARVIS Cleanup *' | Start-ScheduledTask
        Start-Sleep 15
        $open.Dispose()
        $isOver = Wait-Until 240 { -not (Get-Task 'JARVIS Cleanup *') }
        $reason = ''
        if (-not $isOver) {
          try { Get-CimInstance Win32_UserProfile -Filter "SID='$sid'" | Remove-CimInstance -ErrorAction Stop }
          catch { $reason = "$_" }
        }
        ConvertTo-Json -Compress @{ folder = "$path"; left = "$(Test-Path "$path")"; reason = $reason }`);
      expect(folder).toMatch(/\\jarvisprova$/);
      expect({ left, reason }).toEqual({ left: 'False', reason: '' });
    },
    400_000,
  );
});
