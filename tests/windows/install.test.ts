import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { API, type Computer, type ComputerTask, type ComputerTaskEvent } from '@jarvis/types';
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import { calling, FakeClaudeCode } from '../../packages/ai-engine/tests/support/claude-code';
import { Person } from '../support/person';
import { PersonalServer } from '../support/personal';
import {
  askPowershell,
  FUNCTIONS,
  install,
  INSTALLER,
  quoted,
  WINDOWS,
} from '../support/powershell';

/**
 * The whole installation, on a computer that nobody uses: it creates an account, changes the
 * permissions of the disks and installs programs. So it wants to be told that it can.
 */
const isOurs = WINDOWS && process.env.JARVIS_TEST_COMPUTER === 'disposable';

const MINUTE = 60_000;
const ROOT = 'C:\\Program Files\\JARVIS';
const DATA = 'C:\\ProgramData\\JARVIS';
const PROJECTS = 'C:\\I miei progetti';
/** What stands in for others has to be where every account can read. */
const STAGE = 'C:\\Program Files\\JarvisProva';
const repository = fileURLToPath(new URL('../../', import.meta.url));

/** All that the installation can leave on a computer. */
const STATE = `
$key = [Microsoft.Win32.Registry]::LocalMachine.OpenSubKey('SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment')
$rights = "$env:TEMP\\rights.inf"
secedit /export /cfg $rights /areas USER_RIGHTS /quiet | Out-Null
$folders = @([IO.DriveInfo]::GetDrives() | Where-Object { "$($_.DriveType)" -eq 'Fixed' } | ForEach-Object { $_.Name }) + $env:PUBLIC
$menu = "$env:ProgramData\\Microsoft\\Windows\\Start Menu\\Programs"
$uninstall = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall'
$power = 'STANDBYIDLE', 'HIBERNATEIDLE' | ForEach-Object { powercfg /query SCHEME_CURRENT SUB_SLEEP $_ | Select-Object -Last 3 }
ConvertTo-Json -Compress -Depth 3 ([ordered] @{
  permissions = @($folders | ForEach-Object { "$_ $(@((Get-Acl $_).Access | ForEach-Object { "$($_.IdentityReference) $($_.AccessControlType) $($_.FileSystemRights) $($_.InheritanceFlags) $($_.PropagationFlags)" } | Sort-Object) -join '; ')" })
  path = @("$($key.GetValue('Path', '', 'DoNotExpandEnvironmentNames'))" -split ';' | Where-Object { $_ })
  accounts = @(Get-LocalUser | ForEach-Object { $_.Name })
  profiles = @(Get-CimInstance Win32_UserProfile | ForEach-Object { $_.LocalPath })
  tasks = @(Get-ScheduledTask -TaskPath '\\' -ErrorAction SilentlyContinue | ForEach-Object { $_.TaskName })
  rules = @(Get-NetFirewallRule -DisplayName 'JARVIS*' -ErrorAction SilentlyContinue | ForEach-Object { $_.Name })
  rights = @(Get-Content $rights | Where-Object { $_ -like 'Se*' } | ForEach-Object { "$_" })
  apps = @(Get-ChildItem $uninstall | ForEach-Object { "$($_.GetValue('DisplayName'))" })
  menu = @(Get-ChildItem $menu | ForEach-Object { $_.Name })
  programs = @(Get-ChildItem $env:ProgramFiles | ForEach-Object { $_.Name })
  data = @(Get-ChildItem $env:ProgramData | ForEach-Object { $_.Name })
  power = @($power | ForEach-Object { "$_" })
  git = @(git config --global --get-all safe.directory | ForEach-Object { "$_" })
})`;
type State = Record<string, string[]>;
const stateOf = async (): Promise<State> => {
  const state = Object.entries(await askPowershell<State>(STATE));
  return Object.fromEntries(state.map(([name, values]) => [name, values.sort()]));
};
/** Windows can keep the folder of an account until it starts again: a task takes away each of them then. */
const afterRestart = (state: State): State => {
  const { profiles = [], tasks = [] } = state;
  const isLeft = (path: string) => /\\jarvis(\.[^\\]*)?$/i.test(path);
  const isCleanup = (name: string) => name.startsWith('JARVIS Cleanup ');
  expect(tasks.filter(isCleanup)).toHaveLength(profiles.filter(isLeft).length);
  return {
    ...state,
    profiles: profiles.filter((path) => !isLeft(path)),
    tasks: tasks.filter((name) => !isCleanup(name)),
  };
};
/** Installed by us and left there, because the person could use it for something else. */
const withoutTailscale = (state: State): State =>
  Object.fromEntries(
    Object.entries(state).map(([name, values]) => [
      name,
      values.filter((value) => !/tailscale/i.test(value)),
    ]),
  );

/** Tries one thing at a time, and tells how each one has gone. */
const attempts = (tries: Record<string, string>) => `\uFEFF$ErrorActionPreference = 'Stop'
$said = [ordered] @{}
function Reach([string] $Address, [int] $Port) {
  $client = New-Object Net.Sockets.TcpClient
  if (-not $client.ConnectAsync($Address, $Port).Wait(15000)) { throw (New-Object TimeoutException) }
}
function Run { $text = & $args[0] $args[1..99]; if ($LASTEXITCODE) { throw "$($args[0]) $LASTEXITCODE" }; $text }
${Object.entries(tries)
  .map(
    ([name, action]) => `
try { $null = & { ${action} }; $said[${quoted(name)}] = 'yes' }
catch {
  $cause = $_.Exception.GetBaseException()
  $said[${quoted(name)}] = if ($cause -is [Net.Sockets.SocketException]) { "$($cause.SocketErrorCode)" } else { $cause.GetType().Name }
}`,
  )
  .join('')}
ConvertTo-Json -Compress $said
`;
const DENIED = 'UnauthorizedAccessException';

describe.runIf(isOurs)('JARVIS on a computer with Windows', () => {
  let claude: FakeClaudeCode;
  let person: Person;
  let before: State;
  let withData: State;
  let source: string;
  /** Kept to install it again without preparing it again. */
  let ready: string;
  const work = mkdtempSync(join(tmpdir(), 'jarvis-prova-'));
  const claudeFile = join(STAGE, 'claude.mjs');

  const settings = () => parseEnv(readFileSync(join(DATA, 'server', 'jarvis.env'), 'utf8'));
  const address = () => `http://127.0.0.1:${settings().PORT}`;
  const answers = async (url: string) =>
    (await fetch(`${url}/health/ready`).catch(() => null))?.ok ?? false;
  const until = async (what: string, seconds: number, condition: () => Promise<boolean>) => {
    for (const end = Date.now() + seconds * 1_000; !(await condition()); await sleep(1_000)) {
      if (Date.now() > end) throw new Error(`Not in ${seconds} seconds: ${what}`);
    }
  };
  const command = (program: string, ...words: string[]) => {
    const { stdout, stderr, status } = spawnSync(
      `"${join(ROOT, 'bin', `${program}.cmd`)}" ${words.join(' ')}`,
      { shell: true, encoding: 'utf8' },
    );
    return { text: stdout + stderr, code: status };
  };
  const computers = async (): Promise<Computer[]> =>
    (await person.api.call(API.listComputers)).items;
  /** Has JARVIS use one of his tools on the PC, and waits for the end of the work. */
  const onComputer = async (tool: string, args: object): Promise<ComputerTask> => {
    claude.converse(calling(tool, args), 'Fatto.');
    const last = await person.say('Fallo sul computer', 'coding');
    expect(last, JSON.stringify(last)).toMatchObject({ type: 'run.completed' });
    for (;;) {
      const { items } = await person.api.call(API.listComputerTasks, { query: { limit: 1 } });
      const [task] = items;
      if (!task) throw new Error(`Nothing has started: ${JSON.stringify(last)}`);
      if (!['queued', 'running'].includes(task.status)) return task;
      await sleep(500);
    }
  };
  /** All that a work has written: the list has only the beginning. */
  const outputOf = async ({ id }: ComputerTask): Promise<string> => {
    let text = '';
    const read = (event: ComputerTaskEvent) => {
      if (event.type === 'task') text = event.task.result?.text ?? '';
    };
    const input = { params: { id }, query: { live: false } };
    await person.api.stream(API.watchComputerTask, read, input);
    return text;
  };

  beforeAll(async () => {
    // Here it is usually off, unlike on the computer of a person.
    await askPowershell('Set-NetFirewallProfile -All -Enabled True; 1');
    source = join(work, 'jarvis.zip');
    const format = ['archive', '--format=zip', '--prefix=jarvis/', '-o', source, 'HEAD'];
    execFileSync('git', format, { cwd: repository });

    claude = await FakeClaudeCode.start();
    mkdirSync(STAGE);
    for (const [name, from] of [
      ['server.mjs', 'packages/ai-engine/tests/support/fake-claude.mjs'],
      ['computer.mjs', 'apps/computer/tests/support/fake-claude.mjs'],
    ] as const) {
      cpSync(join(repository, from), join(STAGE, name));
    }
    // The same program answers in the chat and works on the projects.
    writeFileSync(
      claudeFile,
      `const isChat = process.argv.some((word) => word.startsWith('--system-prompt-file='));
if (isChat) process.argv.splice(2, 0, '${claude.url}');
await import(isChat ? './server.mjs' : './computer.mjs');
`,
    );
    before = await stateOf();
  }, 5 * MINUTE);
  afterAll(async () => {
    await claude?.close();
  });

  const showLogs = () => {
    for (const file of ['server\\log\\server.log', 'computer\\state\\log.txt']) {
      const path = join(DATA, file);
      if (!existsSync(path)) continue;
      const lines = readFileSync(path, 'utf8').trim().split('\n').slice(-40);
      process.stdout.write(`\n--- ${path}\n${lines.join('\n')}\n`);
    }
  };

  it(
    'is installed by who answers a few questions',
    async () => {
      onTestFailed(showLogs);
      let isOver = false;
      const installing = install(`-Source ${quoted(source)} -Claude ${quoted(claudeFile)}`, [
        ['Scrivi il numero', '1'],
        ['iPhone', 'n'],
        ['tengo sveglio il computer', 's'],
        ['In quale cartella', PROJECTS],
        ['Comincio?', ''],
      ]).finally(() => (isOver = true));
      // The last step waits for the person, who creates their account in the page.
      const isWaiting = async () => {
        if (isOver) return true;
        return existsSync(join(DATA, 'server', 'jarvis.env')) && (await answers(address()));
      };
      await until('the server answers', 20 * 60, isWaiting);
      if (!isOver) {
        person = new Person(address());
        await person.signUp();
        await person.api.call(API.setAiConsent, { body: { granted: true } });
      }
      const { text } = await installing;
      expect(text).toContain('JARVIS è pronto.');
      expect(text).not.toContain('Nel menu Start può mancare qualcosa');
    },
    25 * MINUTE,
  );

  it('gives the app, and answers with the Claude of the person', async () => {
    onTestFailed(showLogs);
    const page = await fetch(person.url);
    expect(await page.text()).toContain('<div id="root">');
    claude.converse('Eccomi, signore.');
    const last = await person.say('Ci sei?');
    expect(last).toMatchObject({
      type: 'run.completed',
      message: { content: 'Eccomi, signore.' },
    });
    const { env, folder } = claude.conversation.at(-1)!.started;
    // An account of Windows that can do little, and that nobody uses to sign in.
    expect(env.USERPROFILE).toBe('C:\\Windows\\ServiceProfiles\\LocalService');
    expect(env.CLAUDE_CONFIG_DIR).toBe(join(DATA, 'server', 'claude'));
    expect(folder.startsWith(join(DATA, 'server'))).toBe(true);
    expect(JSON.stringify(env)).not.toContain(settings().JWT_SECRET);
  }, 60_000);

  it('works on the projects with an account of its own', async () => {
    const [computer] = await computers();
    expect(computer).toMatchObject({
      name: process.env.COMPUTERNAME,
      online: true,
      profile: {
        platform: 'windows',
        account: 'jarvis',
        isolated: true,
        folders: [{ path: PROJECTS, access: 'write' }],
        operations: { write: true, commands: true, claude: true, push: false },
        programs: { claude: '2.1.358', claudeReady: true },
      },
    });
    // Those of the computer if it has them, otherwise those that came with JARVIS.
    expect(computer?.profile.programs.node).toBeTruthy();
    expect(computer?.profile.programs.git).toBeTruthy();
    expect(computer?.profile.programs.shell).toContain('PowerShell');
  });

  it('can use the folder of the projects and Internet, and nothing else of the computer', async () => {
    onTestFailed(showLogs);
    const site = join(PROJECTS, 'sito');
    execFileSync('git', ['init', '--quiet', site]);
    writeFileSync(join(site, 'pagina.html'), '<h1>Ciao</h1>\n');
    const { drives, doors, server } = await askPowershell<{
      drives: string[];
      doors: string[];
      server: number;
    }>(`ConvertTo-Json -Compress @{
      drives = @([IO.DriveInfo]::GetDrives() | Where-Object { "$($_.DriveType)" -eq 'Fixed' } | ForEach-Object { $_.Name })
      doors = @([IO.Directory]::GetFiles('\\\\.\\pipe\\') | Where-Object { $_ -like '*jarvis-server*' } | ForEach-Object { [IO.Path]::GetFileName($_) })
      server = (Get-NetTCPConnection -LocalPort ${settings().PORT} -State Listen).OwningProcess
    }`);
    expect(doors).toHaveLength(1);

    const mine = join(process.env.USERPROFILE ?? '', 'segreto.txt');
    writeFileSync(mine, 'Mio');
    const others: Record<string, string> = {};
    for (const drive of drives) {
      // One that is there since before would be the same: the permission comes from the disk.
      const folder = join(drive, 'Altra cartella');
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, 'segreto.txt'), 'Mio');
      const text = quoted(join(folder, 'segreto.txt'));
      others[`read on ${drive}`] = `[IO.File]::ReadAllText(${text})`;
      others[`write on ${drive}`] = `[IO.File]::WriteAllText(${text}, 'x')`;
      others[`look into ${drive}`] =
        `[IO.Directory]::GetFileSystemEntries(${quoted(folder)}).Count`;
      others[`new file in ${drive}`] = `[IO.File]::WriteAllText('${drive}di-jarvis.txt', 'x')`;
      others[`new folder in ${drive}`] = `[IO.Directory]::CreateDirectory('${drive}Di JARVIS')`;
    }
    const read = (path: string) => `[IO.File]::ReadAllText(${quoted(path)})`;
    const change = (path: string) => `[IO.File]::Open(${quoted(path)}, 'Open', 'Write').Dispose()`;
    const allowed = {
      'write in the projects': `[IO.File]::WriteAllText(${quoted(join(PROJECTS, 'di-jarvis.txt'))}, 'x')`,
      'change a file of the person': `[IO.File]::AppendAllText(${quoted(join(site, 'pagina.html'))}, 'x')`,
      'use its own temporary folder': `[IO.File]::WriteAllText("$env:TEMP\\prova.txt", 'x')`,
      'commit in a project of the person': `Run git -C ${quoted(site)} add . ; Run git -C ${quoted(site)} commit --quiet -m prova`,
      'use Node.js': 'Run node --version',
      'read its own rules': read(join(DATA, 'computer', 'policy.json')),
      'reach Internet': `Reach 'registry.npmjs.org' 443`,
    };
    const denied = {
      ...others,
      'read a file of the person': read(mine),
      'look into the profile of the person': `[IO.Directory]::GetFileSystemEntries(${quoted(process.env.USERPROFILE ?? '')}).Count`,
      'write for everybody': `[IO.File]::WriteAllText("$env:PUBLIC\\di-jarvis.txt", 'x')`,
      'read the settings of the server': read(join(DATA, 'server', 'jarvis.env')),
      'look into the data of the server': `[IO.Directory]::GetFileSystemEntries(${quoted(join(DATA, 'server', 'data'))}).Count`,
      'read the access of the server to Claude': read(
        join(DATA, 'server', 'claude', '.credentials.json'),
      ),
      'change its own rules': change(join(DATA, 'computer', 'policy.json')),
      'change its own program': change(join(ROOT, 'computer', 'jarvis-computer.mjs')),
      'change the server': change(join(ROOT, 'server', 'apps', 'backend', 'dist', 'main.js')),
      'command the server': `(New-Object IO.Pipes.NamedPipeClientStream '.', '${doors[0]}', 'InOut').Connect(3000)`,
    };
    writeFileSync(
      join(PROJECTS, 'prove.ps1'),
      attempts({
        ...allowed,
        ...denied,
        'stop the server': `[Diagnostics.Process]::GetProcessById(${server}).Kill()`,
        'reach the devices of the house': `Reach '10.255.255.1' 443`,
      }),
    );
    const task = await onComputer('computer_run', {
      folder: PROJECTS,
      command: `whoami; whoami /groups; & '.\\prove.ps1'`,
    });
    const text = await outputOf(task);
    process.stdout.write(`${text}\n`);
    expect(text.toLowerCase()).toContain(`${process.env.COMPUTERNAME?.toLowerCase()}\\jarvis`);
    // Neither an administrator nor a user of this computer.
    expect(text).not.toContain('S-1-5-32-544');
    expect(JSON.parse(text.trim().split('\n').at(-1)!)).toEqual({
      ...Object.fromEntries(Object.keys(allowed).map((name) => [name, 'yes'])),
      ...Object.fromEntries(Object.keys(denied).map((name) => [name, DENIED])),
      'stop the server': 'Win32Exception',
      'reach the devices of the house': 'AccessDenied',
    });
    expect(await answers(person.url)).toBe(true);
  }, 120_000);

  it('programs with the Claude Code of the person, and the person finds what it has made', async () => {
    onTestFailed(showLogs);
    const project = join(PROJECTS, 'calcolatrice');
    claude.converse(
      calling('computer_create_project', { name: 'calcolatrice', folder: PROJECTS }),
      'Creato.',
    );
    const last = await person.say('Crea il progetto', 'coding');
    expect(last, JSON.stringify(last)).toMatchObject({
      message: { content: 'Subito.\n\nCreato.' },
    });
    const report = join(PROJECTS, 'rapporto.json');
    const task = await onComputer('computer_code', {
      project,
      instructions: JSON.stringify({
        steps: [
          { tool: 'Write', input: { file_path: join(project, 'somma.js'), content: 'a + b;\n' } },
          { report },
        ],
        result: 'Ho scritto la somma.',
      }),
    });
    expect(task).toMatchObject({
      status: 'completed',
      result: {
        text: 'Ho scritto la somma.',
        changes: [{ path: expect.stringContaining('somma.js'), change: 'added' }],
        undoable: true,
        refused: [],
      },
    });
    const { env } = JSON.parse(readFileSync(report, 'utf8')) as { env: Record<string, string> };
    expect(env.CLAUDE_CONFIG_DIR).toBe(join(DATA, 'computer', 'claude'));
    expect(existsSync(env.CLAUDE_CODE_GIT_BASH_PATH ?? '')).toBe(true);
    // What belongs to another account is not a reason for Git to refuse it.
    const status = execFileSync('git', ['-C', project, 'status', '--short'], { encoding: 'utf8' });
    expect(status).toContain('somma.js');
  }, 120_000);

  it('starts again by itself', async () => {
    onTestFailed(showLogs);
    await askPowershell(`Get-CimInstance Win32_Process |
      Where-Object { "$($_.ExecutablePath)" -eq '${ROOT}\\node\\node.exe' } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; 1`);
    expect(await answers(person.url)).toBe(false);
    await until('the server is back', 100, () => answers(person.url));
    await until('the computer is back', 100, async () => (await computers())[0]?.online ?? false);
  }, 220_000);

  it('is changed from the menu', async () => {
    onTestFailed(showLogs);
    const other = 'C:\\Altri lavori';
    const { text } = await install(
      '-Menu',
      [
        ['Scrivi il numero', '3'],
        ['Scrivi il numero', '4'],
        ['da aggiungere o da togliere', other],
        ['Può anche modificarla?', 'n'],
        ['Scrivi il numero', '4'],
        ['da aggiungere o da togliere', other],
        ['Tolgo a JARVIS il permesso', 's'],
        ['Scrivi il numero', '5'],
        ['Scrivi il numero', '9'],
        ['Scrivi il numero', '6'],
        ['Scrivi il numero', '13'],
        ['Premi Invio', ''],
      ],
      { script: join(ROOT, 'install.ps1') },
    );
    expect(text).toContain('Anna');
    expect(text).toContain(`${other} (sola lettura)`);
    expect(text).not.toContain('Mi sono fermato');
    await until('the computer is back', 60, async () => (await computers())[0]?.online ?? false);
    expect((await computers())[0]?.profile.folders).toEqual([{ path: PROJECTS, access: 'write' }]);
    expect(command('jarvis-server', 'status')).toMatchObject({ code: 0 });
    expect(command('jarvis-server', 'status', '--json').text).toMatch(/"count":[1-9]/);
    expect(command('jarvis-computer', 'status').text).toContain('jarvis');
  }, 180_000);

  it('is updated by the same line, without losing anything', async () => {
    onTestFailed(showLogs);
    await person.api.call(API.createNote, { body: { text: 'Resta anche dopo' } });
    const { text } = await install(`-Source ${quoted(source)}`);
    expect(text).toContain("È già l'ultima versione.");
    expect(text).toContain('JARVIS è aggiornato.');
    await until('the computer is back', 60, async () => (await computers())[0]?.online ?? false);
    const { items } = await person.api.call(API.listNotes, { query: {} });
    expect(items).toMatchObject([{ text: 'Resta anche dopo' }]);
    const task = await onComputer('computer_run', { folder: PROJECTS, command: 'whoami' });
    expect(task.result?.text).toContain('jarvis');
  }, 400_000);

  it('goes back to the version of before when the new one does not start', async () => {
    onTestFailed(showLogs);
    ready = join(work, 'pronto');
    cpSync(join(ROOT, 'server'), ready, { recursive: true });
    const broken = join(work, 'rotto');
    cpSync(ready, broken, { recursive: true });
    writeFileSync(
      join(broken, 'apps', 'backend', 'dist', 'main.js'),
      "throw new Error('Rotto apposta');\n",
    );
    const { text } = await install(`-Package ${quoted(broken)}`);
    expect(text).toContain('torno alla versione di prima');
    expect(text).toContain('Mi sono fermato. Il server non è partito');
    expect(text).not.toContain('Nemmeno la versione di prima risponde');
    expect(await answers(person.url)).toBe(true);
    await until('the computer is back', 60, async () => (await computers())[0]?.online ?? false);
  }, 700_000);

  it('goes away, and leaves the computer as it was, with the data of the person', async () => {
    const { text } = await install('-Uninstall -Yes');
    expect(text).toContain(`I dati sono ancora in ${DATA}`);
    withData = { ...before, data: [...(before.data ?? []), 'JARVIS'].sort() };
    expect(afterRestart(await stateOf())).toEqual(withData);
    expect(existsSync(join(PROJECTS, 'calcolatrice', 'somma.js'))).toBe(true);
    expect(existsSync(join(DATA, 'server', 'data'))).toBe(true);
    expect(existsSync(join(DATA, 'server', 'claude'))).toBe(false);
    expect(existsSync(join(DATA, 'computer'))).toBe(false);
  }, 300_000);

  it('takes away at the next start of Windows the folder that cannot go before', async () => {
    const folder = await askPowershell<string>(`${FUNCTIONS}
      $cleanupTask = 'JARVIS Cleanup'
      Add-Type -Namespace Prova -Name Profiles -MemberDefinition @'
[DllImport("userenv.dll", CharSet = CharSet.Unicode)]
public static extern int CreateProfile(string sid, string name, System.Text.StringBuilder path, uint length);
'@
      # An account that has a folder, and that nobody has ever used.
      $account = New-LocalUser 'jarvisprova' -NoPassword
      $path = New-Object Text.StringBuilder 260
      $code = [Prova.Profiles]::CreateProfile($account.SID.Value, $account.Name, $path, 260)
      if ($code -or -not (Test-Path "$path")) { throw "No folder: $code" }
      Register-Cleanup $account.SID.Value
      $account | Remove-LocalUser
      # What the next start does. Those of the folders that are still open have to stay.
      Get-Task 'JARVIS Cleanup *' | Start-ScheduledTask
      $isOver = Wait-Until 120 {
        $tasks = Get-Task 'JARVIS Cleanup *' | Get-ScheduledTaskInfo -ErrorAction SilentlyContinue
        # Running, or not begun yet.
        -not ($tasks | Where-Object { 267009, 267011 -contains $_.LastTaskResult })
      }
      if (-not $isOver) { throw 'It never ends' }
      ConvertTo-Json "$path"`);
    expect(folder).toMatch(/\\jarvisprova$/);
    expect(existsSync(folder)).toBe(false);
    expect(afterRestart(await stateOf())).toEqual(withData);
  }, 300_000);

  it('links the computer to a JARVIS that lives elsewhere', async () => {
    onTestFailed(showLogs);
    const server = await PersonalServer.prepare();
    try {
      await server.run();
      await server.signUp();
      const { code } = await server.api.call(API.createComputerCode);
      const script = join(work, 'install.ps1');
      writeFileSync(script, await (await fetch(`${server.url}/computer/install.ps1`)).text());
      const { text } = await install(
        `-Server ${server.url} -Code ${code} -Claude ${quoted(claudeFile)}`,
        [
          ['In quale cartella', PROJECTS],
          ['Comincio?', 's'],
        ],
        { script },
      );
      expect(text).toContain('JARVIS è pronto.');
      const linked = async () => (await server.api.call(API.listComputers)).items;
      expect(await linked()).toMatchObject([{ online: true, profile: { isolated: true } }]);

      const again = await install(`-Server ${server.url}`, [], { script });
      expect(again.text).toContain('JARVIS è aggiornato.');
      await install('-Uninstall -Yes', [], { script });
      expect(await linked()).toEqual([]);
      expect(afterRestart(await stateOf())).toEqual(withData);
    } finally {
      await server.close();
    }
  }, 900_000);

  it('comes back without questions, with the real programs, and finds the data', async () => {
    onTestFailed(showLogs);
    const { text } = await install(`-Package ${quoted(ready)} -PrivateGit -NoTailscale -Yes`);
    expect(text).toContain('JARVIS è pronto.');
    // Nobody can sign in here.
    expect(text).toContain("Manca l'accesso a Claude");
    person = new Person(address());
    await person.signIn();
    const { items } = await person.api.call(API.listNotes, { query: {} });
    expect(items).toMatchObject([{ text: 'Resta anche dopo' }]);
    const [computer] = await computers();
    expect(computer).toMatchObject({
      online: true,
      profile: { isolated: true, programs: { claude: '2.1.358', claudeReady: false } },
    });
    expect(existsSync(join(ROOT, 'git', 'bin', 'bash.exe'))).toBe(true);
  }, 900_000);

  it('asks to sign in to Tailscale for the iPhone, and goes on without it', async () => {
    onTestFailed(showLogs);
    let isAsked = false;
    const { text } = await install(
      '-Menu',
      [
        ['Scrivi il numero', '2'],
        ['Scrivi il numero', '13'],
        ['Premi Invio', ''],
      ],
      {
        script: join(ROOT, 'install.ps1'),
        onText: (part) => {
          if (isAsked || !part.includes('https://login.tailscale.com/')) return;
          isAsked = true;
          // Nobody can sign in here, and the program would wait.
          spawnSync('taskkill', ['/F', '/IM', 'tailscale.exe']);
        },
      },
    );
    expect(text).toContain("l'accesso a Tailscale non è stato completato");
    expect(settings().PUBLIC_URL).toBe(`http://localhost:${settings().PORT}`);
    expect(await answers(person.url)).toBe(true);
  }, 400_000);

  it('goes away with everything, also when another PowerShell starts it', async () => {
    const words = ['-NoProfile', '-File', INSTALLER, '-Uninstall', '-DeleteData', '-Yes'];
    const { status } = spawnSync('pwsh', words, { stdio: 'inherit' });
    expect(status).toBe(0);
    // It goes on in a window of its own.
    await until('everything has gone', 200, async () => !existsSync(ROOT) && !existsSync(DATA));
    await sleep(5_000);
    expect(withoutTailscale(afterRestart(await stateOf()))).toEqual(withoutTailscale(before));
  }, 300_000);
});
