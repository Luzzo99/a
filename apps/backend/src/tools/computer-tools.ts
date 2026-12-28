import type { ToolContext, ToolOutput } from '@jarvis/agent-sdk';
import { concernsAbout, type CommandConcern } from '@jarvis/permissions';
import { AppError, extractUrls, truncate } from '@jarvis/shared';
import type { ComputerWork, GitAction, Locale, ToolRisk } from '@jarvis/types';
import { z } from 'zod';
import type { ComputerRow } from './computers/computer-service';
import { isActive, LONGEST_TASK_MS, type TaskRow } from './computers/computer-tasks';
import { say, tool } from './define';
import type { ToolServices } from './services';

type Context = ToolContext<ToolServices>;

/** Whoever waits for a task may do so until its end. */
const TASK_TIMEOUT_MS = LONGEST_TASK_MS + 120_000;
/** What a task writes at the end says more than what it wrote at the beginning. */
const SHOWN_OUTPUT = 12_000;

const COMMON = {
  provider: 'computer',
  confinedTo: 'computer',
  untrustedOutput: true,
} as const;
const COMPUTER = z
  .string()
  .max(60)
  .optional()
  .describe('Nome del computer, solo se ne sono collegati più di uno');
const PATH = z
  .string()
  .min(1)
  .max(1_000)
  .describe('Percorso completo, oppure nome del progetto seguito dal percorso: negozio/src/app.ts');
const PROJECT = z
  .string()
  .min(1)
  .max(1_000)
  .describe('Nome del progetto o percorso della cartella');
const TASK_ID = z.uuid().describe('Id del lavoro');
const MINUTES = z
  .number()
  .int()
  .min(1)
  .max(240)
  .optional()
  .describe('Tempo massimo in minuti. Se manca, 60 per Claude Code e 15 per un comando');

const CONCERNS: Record<CommandConcern, Record<Locale, string>> = {
  delete: { it: 'elimina file', en: 'deletes files' },
  history: { it: 'può perdere lavoro salvato', en: 'may lose saved work' },
  publish: { it: 'pubblica qualcosa', en: 'publishes something' },
  send: { it: 'invia dati fuori dal computer', en: 'sends data out of the computer' },
  machine: { it: 'cambia il computer', en: 'changes the computer' },
  hidden: { it: 'nasconde che cosa esegue', en: 'hides what it runs' },
};

const kilobytes = (bytes: number) =>
  bytes < 1_024 ? `${bytes} B` : `${Math.round(bytes / 1_024).toLocaleString('it')} KB`;

const choose = ({ services, userId }: Context, name?: string) =>
  services.computers.choose(userId, name);

/** One source for each computer: what matters is where a text comes from, not which file it was. */
const from = (computer: Pick<ComputerRow, 'name'>, content: string, note?: string): ToolOutput => ({
  content,
  source: computer.name,
  ...(note ? { note } : {}),
});

const STATUS_TEXT: Record<TaskRow['status'], string> = {
  queued: 'in attesa del computer',
  running: 'in corso',
  completed: 'finito',
  failed: 'non riuscito',
  stopped: 'fermato',
};

/** How a task is going, written for the model. */
function describeTask(task: TaskRow): string {
  const { result } = task;
  const coded = task.work.kind === 'code';
  const exit = result?.exitCode;
  const changes = result?.changes ?? [];
  const text = (coded && result?.text) || task.output;
  return [
    `Lavoro ${task.id}: ${task.title}`,
    `Cartella: ${task.work.folder}`,
    `Stato: ${STATUS_TEXT[task.status]}${typeof exit === 'number' ? ` (codice di uscita ${exit})` : ''}`,
    isActive(task) && task.step ? `Adesso: ${task.step}` : '',
    task.error ? `Motivo: ${task.error}` : '',
    task.undone ? 'Le modifiche sono state annullate.' : '',
    changes.length > 0
      ? `File cambiati (${changes.length}):\n${changes
          .slice(0, 60)
          .map(({ path, change, added, removed }) => `- ${path} (${change}, +${added} -${removed})`)
          .join('\n')}`
      : '',
    result?.refused.length
      ? `Non permesso senza conferma:\n${result.refused.map((item) => `- ${item}`).join('\n')}`
      : '',
    text
      ? `${coded && result ? 'Risposta di Claude Code' : 'Ultima parte di ciò che ha scritto'}:\n${text.slice(-SHOWN_OUTPUT)}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

function outcome(task: TaskRow, told: boolean): ToolOutput {
  return from(
    { name: task.computer_name },
    describeTask(task),
    isActive(task) && told
      ? `Il lavoro continua da solo sul computer. Dillo in una frase e chiudi la risposta: quando finisce riceverai qui l'esito, senza controllare di nuovo.`
      : undefined,
  );
}

/** Starts a task and waits for it as long as the person can be kept waiting. */
async function carryOut(
  context: Context,
  computer: ComputerRow,
  work: ComputerWork,
  title: string,
): Promise<ToolOutput> {
  const { services, runId, callId, agentId, conversationId, channel, signal } = context;
  const { computerTasks: tasks } = services;
  const task = await tasks.start({
    computer,
    work,
    title: truncate(title.replace(/\s+/g, ' ').trim(), 160),
    agentId,
    runId,
    callId,
    conversationId: channel === 'background' ? null : conversationId,
  });
  try {
    const current = await tasks.wait(task, tasks.patience(channel), signal);
    if (!isActive(current) || channel === 'background') return outcome(current, false);
    const waiting = await tasks.askFollowUp(current);
    return waiting
      ? outcome(waiting, true)
      : outcome(await tasks.get(current.user_id, current.id), false);
  } catch (error) {
    if (signal.aborted) await tasks.release(task, runId, channel);
    throw error;
  }
}

const GIT_ACTIONS = [
  'status',
  'diff',
  'diff_staged',
  'log',
  'show',
  'branches',
  'commit',
  'switch',
  'create_branch',
  'pull',
  'push',
] as const;
type GitChoice = (typeof GIT_ACTIONS)[number];
const GIT_READS = new Set<GitChoice>(['status', 'diff', 'diff_staged', 'log', 'show', 'branches']);

function gitAction(input: {
  action: GitChoice;
  message?: string;
  branch?: string;
  commit?: string;
  file?: string;
  count?: number;
}): GitAction {
  const need = (value: string | undefined, name: string) => {
    if (value?.trim()) return value.trim();
    throw new AppError('validation_error', `Per "${input.action}" serve "${name}"`);
  };
  switch (input.action) {
    case 'diff':
    case 'diff_staged':
      return {
        action: 'diff',
        staged: input.action === 'diff_staged',
        file: input.file?.trim() || null,
      };
    case 'log':
      return { action: 'log', count: input.count ?? 15 };
    case 'show':
      return { action: 'show', commit: need(input.commit, 'commit') };
    case 'commit':
      return { action: 'commit', message: need(input.message, 'message') };
    case 'switch':
    case 'create_branch':
      return {
        action: 'switch',
        branch: need(input.branch, 'branch'),
        create: input.action === 'create_branch',
      };
    default:
      return { action: input.action };
  }
}

const gitRisk = ({ action }: { action: GitChoice }): ToolRisk => {
  if (GIT_READS.has(action)) return 'read_external';
  return action === 'push' ? 'sensitive' : 'write_external';
};

const GIT_SUMMARY: Record<GitChoice, Record<Locale, string>> = {
  status: { it: 'Guardare lo stato di Git', en: 'Check the Git status' },
  diff: { it: 'Leggere le modifiche', en: 'Read the changes' },
  diff_staged: { it: 'Leggere le modifiche pronte', en: 'Read the staged changes' },
  log: { it: 'Leggere la storia', en: 'Read the history' },
  show: { it: 'Leggere un commit', en: 'Read a commit' },
  branches: { it: 'Elencare i rami', en: 'List the branches' },
  commit: { it: 'Salvare con Git', en: 'Commit with Git' },
  switch: { it: 'Cambiare ramo', en: 'Switch branch' },
  create_branch: { it: 'Creare un ramo', en: 'Create a branch' },
  pull: { it: 'Scaricare gli aggiornamenti', en: 'Pull the updates' },
  push: { it: 'Pubblicare i commit', en: 'Push the commits' },
};

export const computerTools = [
  tool({
    ...COMMON,
    name: 'computer_status',
    title: { it: 'Guarda il computer', en: 'Check the computer' },
    description:
      'Dice quali computer sono collegati e accesi, con quali cartelle, programmi e progetti, e quali lavori sono in corso. Usalo prima di lavorare a un progetto che non conosci.',
    input: z.object({
      computer: COMPUTER,
      hardware: z
        .boolean()
        .optional()
        .describe('true per sapere anche di memoria, dischi e processore'),
    }),
    risk: 'read_external',
    scopes: ['computer:read'],
    summarize: (_input, locale) =>
      say(locale, 'Guardare il computer collegato', 'Check the linked computer'),
    execute: async ({ computer: name, hardware }, context) => {
      const { services, userId, signal } = context;
      const all = await services.computers.list(userId);
      const chosen = name || all.length === 1 ? await choose(context, name) : null;
      const shown = chosen ? all.filter(({ id }) => id === chosen.id) : all;
      const active = await services.computerTasks.list(userId, { active: true, limit: 20 });
      const parts: string[] = [];
      for (const computer of shown) {
        const { profile } = computer;
        const row = await services.computers.get(userId, computer.id);
        const lines = [
          `Computer «${computer.name}»: ${computer.online ? 'acceso e collegato' : `non raggiungibile, visto l'ultima volta ${computer.lastSeenAt ?? 'mai'}`}`,
          `Sistema operativo: ${profile.system}, account ${profile.account}${profile.isolated ? ' riservato a JARVIS' : ''}`,
          `Cartelle: ${profile.folders.map(({ path, access }) => `${path} (${access === 'write' ? 'lettura e scrittura' : 'sola lettura'})`).join(', ') || 'nessuna autorizzata'}`,
          `Programmi: ${programsOf(profile.programs)}`,
          `Permesso dal computer: ${operationsOf(profile.operations)}`,
        ];
        if (computer.online) {
          const { projects } = await services.computers.request(row, 'projects', {}, { signal });
          lines.push(
            projects.length > 0
              ? `Progetti:\n${projects
                  .map(
                    ({ name: project, path, branch, kinds, modifiedAt }) =>
                      `- ${project}: ${path} (${[branch && `ramo ${branch}`, ...kinds, `usato ${modifiedAt.slice(0, 10)}`].filter(Boolean).join(', ')})`,
                  )
                  .join('\n')}`
              : 'Progetti: nessuno nelle cartelle autorizzate',
          );
          if (hardware) {
            const system = await services.computers.request(row, 'system', {}, { signal });
            lines.push(
              `Processore: ${system.processor}. Memoria libera ${system.memory.freeGb} di ${system.memory.totalGb} GB. Dischi: ${system.disks.map((disk) => `${disk.name} ${disk.freeGb} GB liberi di ${disk.totalGb}`).join(', ')}. Acceso da ${system.uptimeHours} ore.`,
            );
          }
        }
        const mine = active.items.filter((task) => task.computerId === computer.id);
        lines.push(
          mine.length > 0
            ? `Lavori in corso:\n${mine.map((task) => `- ${task.id}: ${task.title} (${task.step ?? STATUS_TEXT[task.status]})`).join('\n')}`
            : 'Lavori in corso: nessuno',
        );
        parts.push(lines.join('\n'));
      }
      return from({ name: shown.map((item) => item.name).join(' e ') }, parts.join('\n\n'));
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_list_files',
    title: { it: 'Elenca i file del computer', en: 'List files on the computer' },
    description: 'Elenca file e cartelle in una cartella autorizzata del computer.',
    input: z.object({
      path: PATH,
      depth: z.number().int().min(1).max(4).optional().describe('Livelli da mostrare. Se manca, 2'),
      computer: COMPUTER,
    }),
    risk: 'read_external',
    scopes: ['computer:read'],
    summarize: ({ path }, locale) =>
      say(locale, `Guardare i file in ${path}`, `Look at the files in ${path}`),
    execute: async ({ path, depth = 2, computer: name }, context) => {
      const computer = await choose(context, name);
      const { computers } = context.services;
      const listing = await computers.request(computer, 'list', { path, depth }, context);
      const lines = listing.entries.map((entry) =>
        entry.folder ? `${entry.path}/` : `${entry.path} (${kilobytes(entry.size)})`,
      );
      if (listing.more) lines.push('… e altri: guarda una cartella più interna');
      return from(computer, `${listing.path}\n${lines.join('\n') || '(vuota)'}`);
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_read_file',
    title: { it: 'Leggi un file del computer', en: 'Read a file on the computer' },
    description:
      'Legge un file di testo del computer: codice, configurazione, registri. Se è lungo leggilo a parti.',
    input: z.object({
      path: PATH,
      fromLine: z.number().int().min(1).optional().describe('Prima riga da leggere'),
      lines: z.number().int().min(1).max(2_000).optional().describe('Quante righe. Se manca, 400'),
      computer: COMPUTER,
    }),
    risk: 'read_external',
    scopes: ['computer:read'],
    summarize: ({ path }, locale) => say(locale, `Leggere ${path}`, `Read ${path}`),
    execute: async ({ path, fromLine = 1, lines = 400, computer: name }, context) => {
      const computer = await choose(context, name);
      const file = await context.services.computers.request(
        computer,
        'read',
        { path, from: fromLine, lines },
        context,
      );
      const last = file.from + file.text.split('\n').length - 1;
      return from(
        computer,
        `${file.path}, righe ${file.from}-${last} di ${file.totalLines}\n${file.text}`,
      );
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_search_files',
    title: { it: 'Cerca nei file del computer', en: 'Search files on the computer' },
    description:
      'Cerca un testo o un’espressione regolare dentro i file di una cartella o progetto.',
    input: z.object({
      path: PATH,
      text: z.string().min(1).max(500),
      regex: z.boolean().optional(),
      files: z.string().max(200).optional().describe('Quali file, per esempio *.ts'),
      computer: COMPUTER,
    }),
    risk: 'read_external',
    scopes: ['computer:read'],
    summarize: ({ path, text }, locale) =>
      say(locale, `Cercare "${text}" in ${path}`, `Search for "${text}" in ${path}`),
    execute: async ({ path, text, regex = false, files, computer: name }, context) => {
      const computer = await choose(context, name);
      const { matches, more } = await context.services.computers.request(
        computer,
        'search',
        { path, text, regex, files: files ?? null },
        context,
      );
      const lines = matches.map((match) => `${match.path}:${match.line}: ${match.text}`);
      if (more) lines.push('… e altri risultati: cerca qualcosa di più preciso');
      return from(computer, lines.join('\n') || 'Nessun risultato');
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_write_file',
    title: { it: 'Scrivi un file sul computer', en: 'Write a file on the computer' },
    description:
      'Crea un file di testo sul computer, o ne sostituisce tutto il contenuto. Per cambiare solo una parte usa computer_edit_file.',
    input: z.object({
      path: PATH,
      text: z.string().max(200_000),
      overwrite: z.boolean().optional().describe('true se il file esiste già e va sostituito'),
      computer: COMPUTER,
    }),
    risk: 'write_external',
    scopes: ['computer:write'],
    summarize: ({ path, overwrite }, locale) =>
      overwrite
        ? say(locale, `Sostituire il file ${path}`, `Replace the file ${path}`)
        : say(locale, `Creare il file ${path}`, `Create the file ${path}`),
    execute: async ({ path, text, overwrite = false, computer: name }, context) => {
      const computer = await choose(context, name);
      const written = await context.services.computers.request(
        computer,
        'write',
        { path, text, overwrite },
        context,
      );
      return from(computer, `${written.created ? 'Creato' : 'Sostituito'}: ${written.path}`);
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_edit_file',
    title: { it: 'Modifica un file del computer', en: 'Edit a file on the computer' },
    description:
      'Cambia parti di un file di testo. Ogni "find" va copiato esattamente dal file, con abbastanza testo intorno da comparire una sola volta.',
    input: z.object({
      path: PATH,
      edits: z
        .array(
          z.object({
            find: z.string().min(1).max(50_000),
            replace: z.string().max(50_000),
            all: z.boolean().optional().describe('true per cambiare ogni punto in cui compare'),
          }),
        )
        .min(1)
        .max(30),
      computer: COMPUTER,
    }),
    risk: 'write_external',
    scopes: ['computer:write'],
    summarize: ({ path, edits }, locale) =>
      say(
        locale,
        `Modificare ${path} (${edits.length} ${edits.length === 1 ? 'punto' : 'punti'})`,
        `Edit ${path} (${edits.length} ${edits.length === 1 ? 'change' : 'changes'})`,
      ),
    execute: async ({ path, edits, computer: name }, context) => {
      const computer = await choose(context, name);
      const edited = await context.services.computers.request(
        computer,
        'edit',
        { path, edits: edits.map((edit) => ({ ...edit, all: edit.all ?? false })) },
        context,
      );
      return from(computer, `Modificato: ${edited.path} (${edited.replaced} sostituzioni)`);
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_delete_files',
    title: { it: 'Elimina file dal computer', en: 'Delete files from the computer' },
    description:
      'Elimina file o cartelle del computer. Chiede sempre conferma. Restano nel cestino di JARVIS su quel computer.',
    input: z.object({ paths: z.array(PATH).min(1).max(50), computer: COMPUTER }),
    risk: 'sensitive',
    scopes: ['computer:write'],
    summarize: ({ paths }, locale) =>
      say(
        locale,
        `Eliminare dal computer: ${paths.join(', ')}`,
        `Delete from the computer: ${paths.join(', ')}`,
      ),
    execute: async ({ paths, computer: name }, context) => {
      const computer = await choose(context, name);
      const { deleted, bin } = await context.services.computers.request(
        computer,
        'delete',
        { paths },
        context,
      );
      return from(
        computer,
        `Eliminati ${deleted.length}:\n${deleted.join('\n')}\nSi possono recuperare da ${bin}`,
      );
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_create_project',
    title: { it: 'Crea un progetto', en: 'Create a project' },
    description:
      'Crea la cartella di un nuovo progetto, già sotto Git, in una cartella autorizzata del computer, oppure scarica un repository esistente. Poi sviluppalo con computer_code.',
    input: z.object({
      name: z.string().min(1).max(80).describe('Nome della cartella, per esempio lista-spesa'),
      folder: z
        .string()
        .max(1_000)
        .optional()
        .describe('Dove crearla. Se manca, nella prima cartella con scrittura'),
      repository: z
        .url({ protocol: /^https$/ })
        .max(500)
        .optional()
        .describe('Indirizzo https di un repository Git da scaricare'),
      computer: COMPUTER,
    }),
    risk: 'write_external',
    scopes: ['computer:write'],
    urls: ({ repository }) => (repository ? [repository] : []),
    timeoutMs: 120_000,
    summarize: ({ name, repository }, locale) =>
      repository
        ? say(
            locale,
            `Scaricare ${repository} nel progetto "${name}"`,
            `Download ${repository} into the project "${name}"`,
          )
        : say(locale, `Creare il progetto "${name}"`, `Create the project "${name}"`),
    execute: async ({ name: project, folder, repository, computer: name }, context) => {
      const computer = await choose(context, name);
      const { path } = await context.services.computers.request(
        computer,
        'create',
        { name: project, folder: folder ?? null, repository: repository ?? null },
        { signal: context.signal, timeoutMs: 110_000 },
      );
      return from(computer, `Creato: ${path}`);
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_git',
    title: { it: 'Usa Git sul computer', en: 'Use Git on the computer' },
    description:
      'Git in un progetto del computer: stato, differenze, storia, commit di tutte le modifiche, rami, pull e push. Il push chiede sempre conferma.',
    input: z.object({
      project: PROJECT,
      action: z.enum(GIT_ACTIONS),
      message: z.string().max(5_000).optional().describe('Per commit'),
      branch: z.string().max(200).optional().describe('Per switch e create_branch'),
      commit: z.string().max(100).optional().describe('Per show'),
      file: z.string().max(1_000).optional().describe('Per diff, un solo file'),
      count: z.number().int().min(1).max(50).optional().describe('Per log'),
      computer: COMPUTER,
    }),
    risk: 'sensitive',
    riskOf: gitRisk,
    scopes: ['computer:read'],
    summarize: ({ project, action, message, branch }, locale) => {
      const detail = message ?? branch;
      return `${GIT_SUMMARY[action][locale]} (${project})${detail ? `: ${truncate(detail, 200)}` : ''}`;
    },
    execute: async ({ project, computer: name, ...input }, context) => {
      const { permissions } = context.services;
      const { scopes } = await permissions.snapshot(context.userId);
      if (!GIT_READS.has(input.action) && !scopes.has('computer:write')) {
        throw new AppError(
          'forbidden',
          "Manca l'autorizzazione a modificare file nel computer: si concede in Altro > Servizi collegati",
        );
      }
      const computer = await choose(context, name);
      const { text } = await context.services.computers.request(
        computer,
        'git',
        { path: project, git: gitAction(input) },
        { signal: context.signal, timeoutMs: 110_000 },
      );
      return from(computer, text || '(nessun risultato)');
    },
    timeoutMs: 120_000,
  }),

  tool({
    ...COMMON,
    name: 'computer_run',
    title: { it: 'Esegui un comando sul computer', en: 'Run a command on the computer' },
    description:
      'Esegue un comando nel terminale del computer (PowerShell su Windows) dentro una cartella autorizzata: prove, compilazione, installazione di dipendenze, analisi dei registri. Non può rispondere a domande interattive né aprire finestre. I comandi che eliminano, pubblicano, inviano dati o cambiano il computer chiedono sempre conferma.',
    input: z.object({
      folder: PROJECT,
      command: z.string().min(1).max(8_000),
      minutes: MINUTES,
      computer: COMPUTER,
    }),
    risk: 'sensitive',
    riskOf: ({ command }) => (concernsAbout(command).length > 0 ? 'sensitive' : 'write_external'),
    scopes: ['computer:run'],
    resumable: true,
    urls: ({ command }) => extractUrls(command),
    timeoutMs: TASK_TIMEOUT_MS,
    summarize: ({ folder, command }, locale) => {
      const concerns = concernsAbout(command).map((concern) => CONCERNS[concern][locale]);
      const warning = concerns.length > 0 ? ` (${concerns.join(', ')})` : '';
      return say(
        locale,
        `Eseguire in ${folder}: ${command}${warning}`,
        `Run in ${folder}: ${command}${warning}`,
      );
    },
    execute: async ({ folder, command, minutes = 15, computer: name }, context) => {
      const computer = await choose(context, name);
      // A command that deserves a question gets here only after a yes.
      const confirmed = concernsAbout(command).length > 0;
      const work = { kind: 'command' as const, folder, command, minutes, confirmed };
      return carryOut(context, computer, work, command);
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_code',
    title: { it: 'Programma con Claude Code', en: 'Code with Claude Code' },
    description:
      'Affida un lavoro di programmazione a Claude Code sul computer: studia il progetto, scrive e corregge codice, esegue le prove. Le istruzioni devono bastare da sole: obiettivo, comportamento atteso, errori letti, vincoli e come verificare. Può durare molti minuti. Le modifiche si possono annullare con computer_undo.',
    input: z.object({
      project: PROJECT,
      instructions: z.string().min(1).max(20_000),
      continueTask: z
        .uuid()
        .optional()
        .describe('Id di un lavoro precedente di Claude Code da continuare, con ciò che ricorda'),
      onlyStudy: z
        .boolean()
        .optional()
        .describe('true per analizzare e rispondere senza cambiare nulla'),
      minutes: MINUTES,
      computer: COMPUTER,
    }),
    risk: 'write_external',
    riskOf: ({ onlyStudy }) => (onlyStudy ? 'read_external' : 'write_external'),
    scopes: ['computer:run'],
    resumable: true,
    timeoutMs: TASK_TIMEOUT_MS,
    summarize: ({ project, instructions, onlyStudy }, locale) =>
      onlyStudy
        ? say(
            locale,
            `Far studiare ${project} a Claude Code: ${truncate(instructions, 300)}`,
            `Have Claude Code study ${project}: ${truncate(instructions, 300)}`,
          )
        : say(
            locale,
            `Far lavorare Claude Code su ${project}: ${truncate(instructions, 300)}`,
            `Have Claude Code work on ${project}: ${truncate(instructions, 300)}`,
          ),
    execute: async (
      { project, instructions, continueTask, onlyStudy = false, minutes = 60, computer: name },
      context,
    ) => {
      const computer = await choose(context, name);
      const previous = continueTask
        ? await context.services.computerTasks.get(context.userId, continueTask)
        : null;
      if (previous && !previous.result?.session) {
        throw new AppError('conflict', 'Quel lavoro non si può continuare: avviane uno nuovo');
      }
      return carryOut(
        context,
        computer,
        {
          kind: 'code',
          folder: project,
          instructions,
          session: previous?.result?.session ?? null,
          readOnly: onlyStudy,
          minutes,
        },
        instructions,
      );
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_task',
    title: { it: 'Controlla un lavoro', en: 'Check a task' },
    description:
      "Dice a che punto è un lavoro sul computer, o com'è finito e che cosa ha scritto. Senza id elenca gli ultimi.",
    input: z.object({ taskId: TASK_ID.optional() }),
    risk: 'read_external',
    scopes: ['computer:read'],
    timeoutMs: TASK_TIMEOUT_MS,
    summarize: (_input, locale) =>
      say(locale, 'Controllare il lavoro sul computer', 'Check the work on the computer'),
    execute: async ({ taskId }, { services, userId, channel, signal }) => {
      const { computerTasks: tasks } = services;
      if (taskId) {
        const task = await tasks.get(userId, taskId);
        // Nobody else would tell a step of a goal how the task ended.
        const current =
          channel === 'background' ? await tasks.wait(task, tasks.patience(channel), signal) : task;
        return outcome(current, current.follow_up);
      }
      const { items } = await tasks.list(userId, { limit: 15 });
      const names = [...new Set(items.map((task) => task.computerName))];
      return from(
        { name: names.join(' e ') || 'computer' },
        items
          .map(
            (task) =>
              `- ${task.id}: ${task.title} (${task.folder}, ${STATUS_TEXT[task.status]}, ${task.createdAt.slice(0, 16)})`,
          )
          .join('\n') || 'Nessun lavoro',
      );
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_stop',
    title: { it: 'Ferma i lavori sul computer', en: 'Stop the work on the computer' },
    description: 'Ferma subito un lavoro in corso sul computer. Senza id li ferma tutti.',
    input: z.object({ taskId: TASK_ID.optional() }),
    risk: 'write_internal',
    brake: true,
    scopes: ['computer:read'],
    summarize: ({ taskId }, locale) =>
      taskId
        ? say(locale, 'Fermare un lavoro sul computer', 'Stop a task on the computer')
        : say(locale, 'Fermare tutti i lavori sul computer', 'Stop all the work on the computer'),
    execute: async ({ taskId }, { services, userId }) => {
      const { computerTasks: tasks } = services;
      if (taskId) return outcome(await tasks.stop(userId, taskId), false);
      const stopped = await tasks.stopAll(userId, 'agent');
      return { content: { fermati: stopped }, untrusted: false };
    },
  }),

  tool({
    ...COMMON,
    name: 'computer_undo',
    title: { it: 'Annulla un lavoro', en: 'Undo a task' },
    description:
      'Rimette i file di un progetto come erano prima di un lavoro di Claude Code. Usalo solo se l’utente lo chiede o se il lavoro ha peggiorato le cose.',
    input: z.object({ taskId: TASK_ID }),
    risk: 'write_external',
    scopes: ['computer:write'],
    timeoutMs: 150_000,
    summarize: (_input, locale) =>
      say(
        locale,
        'Rimettere i file come erano prima del lavoro di Claude Code',
        'Put the files back as they were before the work of Claude Code',
      ),
    execute: async ({ taskId }, { services, userId, signal }) => {
      const task = await services.computerTasks.get(userId, taskId);
      const { restored } = await services.computerTasks.undo(userId, taskId, {
        by: 'agent',
        signal,
      });
      return from(
        { name: task.computer_name },
        `File rimessi come prima (${restored.length}):\n${restored.join('\n')}`,
      );
    },
  }),
];

function programsOf(programs: ComputerRow['profile']['programs']): string {
  const { shell, claude, claudeReady, git, node, python, dotnet } = programs;
  const known = [
    `terminale ${shell}`,
    git ? `Git ${git}` : 'Git assente',
    claude
      ? `Claude Code ${claude}${claudeReady ? '' : " (l'utente deve ancora accedere sul computer)"}`
      : 'Claude Code assente',
    node && `Node.js ${node}`,
    python && `Python ${python}`,
    dotnet && `.NET ${dotnet}`,
  ];
  return known.filter(Boolean).join(', ');
}

function operationsOf(operations: ComputerRow['profile']['operations']): string {
  const names = [
    operations.write && 'modificare file',
    operations.commands && 'eseguire comandi',
    operations.claude && 'usare Claude Code',
    operations.push && 'pubblicare con Git',
  ].filter(Boolean);
  return names.join(', ') || 'solo leggere';
}
