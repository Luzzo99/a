/**
 * What a command line may do that cannot be taken back, or that reaches beyond the folder it runs in.
 *
 * - `delete`: files disappear.
 * - `history`: saved work, or its history, can be lost.
 * - `publish`: something becomes visible to others.
 * - `send`: data leave for another computer.
 * - `machine`: the computer itself changes: programs, services, settings, power.
 * - `hidden`: the real command cannot be read here.
 */
export type CommandConcern = 'delete' | 'history' | 'publish' | 'send' | 'machine' | 'hidden';

const DELETES = new Set(
  'rm rmdir rd del erase ri remove-item unlink shred clear-recyclebin clear-content truncate srm rimraf'.split(
    ' ',
  ),
);
const MACHINE = new Set(
  `shutdown reboot halt poweroff stop-computer restart-computer format diskpart mkfs fdisk dd bcdedit
   reg regedit set-executionpolicy sc new-service set-service stop-service start-service remove-service
   schtasks register-scheduledtask unregister-scheduledtask at crontab systemctl launchctl
   net netsh new-netfirewallrule set-netfirewallrule disable-netadapter
   winget choco scoop msiexec install-module install-package add-appxpackage apt apt-get dnf yum pacman brew
   icacls takeown cacls attrib chown setx runas sudo doas useradd usermod passwd new-localuser set-localuser
   add-localgroupmember set-mppreference add-mppreference vssadmin wmic cipher`.split(/\s+/),
);
const SENDS = new Set('scp sftp ftp rsync ssh telnet nc ncat netcat send-mailmessage'.split(' '));
const HIDES = new Set('iex invoke-expression eval certutil mshta rundll32 regsvr32'.split(' '));
const NESTED = new Set(
  'cmd powershell pwsh bash sh zsh dash wsl npx pnpx bunx xargs env time nohup'.split(' '),
);
/** Words that come before the command they run. */
const PREFIXES = new Set([
  '&',
  '.',
  'call',
  'command',
  'exec',
  'then',
  'do',
  'else',
  '!',
  'start',
  'start-process',
  'saps',
]);

const GIT_HISTORY =
  /^(?:reset\b.*--(?:hard|merge|keep)|clean\b|push\b.*(?:\s-f\b|--force|--delete|\s:\S)|branch\b.*(?:\s-d\b|--delete)|tag\b.*(?:\s-d\b|--delete)|rebase\b|filter-branch\b|filter-repo\b|reflog\b.*(?:expire|delete)|gc\b.*--prune|stash\b.*(?:drop|clear)|update-ref\b.*-d|checkout\b.*(?:\s--\s|\s\.$|\s-f\b|--force)|restore\b|switch\b.*(?:\s-f\b|--force|--discard-changes)|worktree\b.*remove|commit\b.*--amend)/i;
/** A map, because a program can have any name: also that of something every object has. */
const PUBLISHES = new Map(
  Object.entries({
    git: /^(?:push|send-email|send-pack)\b/i,
    npm: /^(?:publish|unpublish|deprecate|dist-tag|owner|access)\b/i,
    pnpm: /^(?:publish)\b/i,
    yarn: /^(?:publish|npm\s+publish)\b/i,
    bun: /^(?:publish)\b/i,
    cargo: /^(?:publish|yank)\b/i,
    dotnet: /^nuget\s+(?:push|delete)\b/i,
    nuget: /^(?:push|delete)\b/i,
    gem: /^(?:push|yank)\b/i,
    twine: /^upload\b/i,
    poetry: /^publish\b/i,
    uv: /^publish\b/i,
    docker: /^(?:push|image\s+push|login)\b/i,
    gh: /^(?!(?:auth\s+status|\S+\s+(?:list|view|status|diff|checks)|browse|search)\b)/i,
    vercel: /^(?!(?:dev|build|whoami|ls|logs)\b)/i,
    netlify: /^(?:deploy|sites:delete)\b/i,
    firebase: /^(?:deploy)\b/i,
    eas: /^(?:submit|update|build)\b/i,
    terraform: /^(?:apply|destroy)\b/i,
    kubectl: /^(?:apply|delete|create|replace|patch|scale|edit)\b/i,
    aws: /./,
    az: /./,
    gcloud: /./,
  }),
);
/** Requests that carry something, or are not a simple reading. */
const WEB_CLIENTS = new Set(
  'curl wget invoke-webrequest invoke-restmethod iwr irm http https'.split(' '),
);
const CARRIES =
  /(?:^|\s)(?:-d|--data\S*|-F|--form\S*|-T|--upload-file|--json|--post-\S+|-body|-infile|-form)(?:\s|=|$)|(?:-X|--request|-method|--method)[\s=:]*["']?(?:post|put|patch|delete)/i;
/** Something is worked out inside the address: it may be the content of a file. */
const COMPOSED_ADDRESS = /https?:\/\/[^\s"']*(?:\$|%[a-z_]\w*%|`)/i;
const LOCAL_ADDRESS =
  /(?:https?:\/\/)?(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)(?::\d+)?(?=[/\s"'?]|$)/i;
const ANY_ADDRESS = /https?:\/\/[^\s"']+/gi;

const unquote = (word: string) => word.replace(/^["'`]+|["'`]+$/g, '');
/** `"C:\Windows\System32\CMD.EXE"` and `cmd` are the same program. */
const programOf = (word: string) =>
  unquote(word)
    .replace(/[`^]/g, '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.(?:exe|cmd|bat|ps1|com)$/i, '')
    .toLowerCase();

/** Cuts where a new command begins: also inside a block, a subexpression or a nested shell. */
function piecesOf(command: string): string[] {
  const pieces: string[] = [];
  let current = '';
  let quote: string | null = null;
  for (const [index, letter] of [...command].entries()) {
    if (quote) {
      if (letter === quote) quote = null;
      // Between double quotes a subexpression still runs.
      else if (quote === '"' && letter === '$' && command[index + 1] === '(') {
        pieces.push(command.slice(index + 2));
      }
      current += letter;
    } else if (letter === '"' || letter === "'") {
      quote = letter;
      current += letter;
    } else if (/[;|&\n\r(){}]/.test(letter)) {
      pieces.push(current);
      current = '';
    } else {
      current += letter;
    }
  }
  return [...pieces, current].map((piece) => piece.trim()).filter(Boolean);
}

function concernsOf(piece: string, depth: number): CommandConcern[] {
  const words = piece.match(/"[^"]*"|'[^']*'|\S+/g) ?? [];
  while (words[0] && (PREFIXES.has(programOf(words[0])) || /^\w+=/.test(words[0]))) words.shift();
  // `$x = rm …`
  if (words[1] === '=' && words[0]?.startsWith('$')) words.splice(0, 2);
  const program = programOf(words[0] ?? '');
  if (!program) return [];
  const rest = words.slice(1).join(' ');
  const found: CommandConcern[] = [];

  if (DELETES.has(program)) found.push('delete');
  if (MACHINE.has(program)) found.push('machine');
  if (SENDS.has(program)) found.push('send');
  if (HIDES.has(program)) found.push('hidden');
  if (program.startsWith('$') || /::/.test(program)) found.push('hidden');
  if (/^find$/.test(program) && /\s-delete\b/.test(` ${rest}`)) found.push('delete');
  if (program === 'robocopy' && /\/(?:mir|purge|mov)/i.test(rest)) found.push('delete');
  if (program === 'git') {
    // `git -C folder push` and `git -c key=value push` are a push all the same.
    const action = rest.replace(
      /^(?:(?:-C|-c|--git-dir|--work-tree|--namespace)[\s=]\S+\s+|--?[\w-]+\s+)+/,
      '',
    );
    if (GIT_HISTORY.test(action)) found.push('history');
    if (PUBLISHES.get('git')?.test(action)) found.push('publish');
    if (/^config\b.*--(?:global|system)/i.test(action)) found.push('machine');
  } else if (PUBLISHES.get(program)?.test(rest)) {
    found.push('publish');
  }
  if (WEB_CLIENTS.has(program) && (CARRIES.test(` ${rest}`) || COMPOSED_ADDRESS.test(rest))) {
    const addresses = rest.match(ANY_ADDRESS) ?? [];
    const local =
      addresses.length > 0
        ? addresses.every((address) => LOCAL_ADDRESS.test(address))
        : LOCAL_ADDRESS.test(rest);
    if (!local) found.push('send');
  }
  if (NESTED.has(program) && depth < 4) {
    if (
      /(?:^|\s)[-/]e(?:nc|ncodedcommand|c)?\s/i.test(` ${rest} `) &&
      /^(?:powershell|pwsh)$/.test(program)
    ) {
      found.push('hidden');
    }
    const inner = rest.replace(/^(?:(?:[-/]\S+)\s*)+/, '');
    found.push(...inspect(unquote(inner), depth + 1));
  }
  return found;
}

function inspect(command: string, depth: number): CommandConcern[] {
  return piecesOf(command).flatMap((piece) => concernsOf(piece, depth));
}

/**
 * Reads a command for PowerShell, cmd or a Unix shell and says why it deserves a question. It catches
 * what is written openly: a program can still do anything inside, and what holds it is the account it
 * runs with.
 */
export function concernsAbout(command: string): CommandConcern[] {
  return [...new Set(inspect(command, 0))];
}
