import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const WINDOWS = process.platform === 'win32';
/** A computer that nobody uses, where a test may change what it wants. It has to be told. */
export const isDisposable = WINDOWS && process.env.JARVIS_TEST_COMPUTER === 'disposable';
export const INSTALLER = fileURLToPath(
  new URL('../../infrastructure/windows/install.ps1', import.meta.url),
);

/** The one that comes with Windows. Elsewhere, the one of today if somebody has installed it. */
const PROGRAM = WINDOWS ? 'powershell.exe' : 'pwsh';
/** The modules of the other PowerShell, which may have started this, are not for this one. */
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => name.toUpperCase() !== 'PSMODULEPATH'),
);
export const hasPowerShell = WINDOWS || spawnSync(PROGRAM, ['-Version']).status === 0;

export interface Said {
  text: string;
  code: number | null;
}

/** Runs PowerShell with its arguments already written as on a command line. */
export function startPowershell(line: string, onText?: (text: string) => void): Promise<Said> {
  return new Promise((resolve, reject) => {
    const child = spawn(PROGRAM, WINDOWS ? [line] : line.split(' '), {
      windowsVerbatimArguments: true,
      env: environment,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let text = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8');
      stream.on('data', (part: string) => {
        text += part;
        onText?.(part);
      });
    }
    child.once('error', reject);
    child.once('close', (code) => resolve({ text, code }));
  });
}

/** Runs a script. Who has questions gets no answer, instead of waiting for one. */
export async function powershell(script: string, onText?: (text: string) => void): Promise<Said> {
  const folder = mkdtempSync(join(tmpdir(), 'powershell-'));
  const file = join(folder, 'prova.ps1');
  // The mark tells the PowerShell of Windows that the text is UTF-8.
  writeFileSync(
    file,
    `\uFEFF$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
${script}`,
  );
  try {
    const path = WINDOWS ? `"${file}"` : file;
    return await startPowershell(
      `-NoProfile -NonInteractive -ExecutionPolicy Bypass -File ${path}`,
      onText,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** What a script returns, which is its last line. */
export async function askPowershell<T>(script: string): Promise<T> {
  const { text, code } = await powershell(script);
  const last = text.trim().split('\n').at(-1) ?? '';
  if (code !== 0) throw new Error(`PowerShell has ended with ${code}:\n${text}`);
  return JSON.parse(last) as T;
}

/** A text as PowerShell writes it. */
export const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

/** The functions of the installer, without what it does to the computer. */
export const FUNCTIONS = `
Set-StrictMode -Version 3
$tree = [Management.Automation.Language.Parser]::ParseInput([IO.File]::ReadAllText(${quoted(INSTALLER)}), [ref] $null, [ref] $null)
foreach ($function in $tree.FindAll({ $args[0] -is [Management.Automation.Language.FunctionDefinitionAst] }, $true)) {
  . ([scriptblock]::Create($function.Extent.Text))
}
`;

/**
 * The installer as it comes from its address, with a person who answers its questions in this order.
 * Each answer goes with a part of its question.
 */
export function install(
  options: string,
  answers: readonly (readonly [question: string, answer: string])[] = [],
  { script = INSTALLER, onText }: { script?: string; onText?: (text: string) => void } = {},
): Promise<Said> {
  const queue = answers.map((pair) => `$answers.Enqueue(@(${pair.map(quoted).join(', ')}))`);
  return powershell(
    `$answers = New-Object Collections.Queue
${queue.join('\n')}
function Read-Host([string] $Prompt) {
  if ($answers.Count -eq 0) { throw "Nobody answers: $Prompt" }
  $question, $answer = $answers.Dequeue()
  if (-not $Prompt.Contains($question)) { throw "Expected «$question», not: $Prompt" }
  Write-Host "$($Prompt): $answer"
  return $answer
}
& ([scriptblock]::Create([IO.File]::ReadAllText(${quoted(script)}))) ${options}
if ($answers.Count -gt 0) { throw "Not asked: $($answers.Dequeue()[0])" }`,
    (text) => {
      // It takes minutes: whoever looks at the test can see where it has arrived.
      process.stdout.write(text);
      onText?.(text);
    },
  );
}
