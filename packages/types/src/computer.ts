import { z } from 'zod';
import { IdSchema, TimestampSchema } from './common';

/** A computer linked to JARVIS, and the work done on it by the program in `apps/computer`. */

/** The path of a file or folder, written the way that computer writes it. */
const PathSchema = z.string().trim().min(1).max(1_000);

export const ComputerFolderSchema = z.object({
  path: z.string(),
  access: z.enum(['read', 'write']),
});
export type ComputerFolder = z.infer<typeof ComputerFolderSchema>;

/** Programs JARVIS knows how to use. Null when the computer does not have them. */
export const ComputerProgramsSchema = z.object({
  shell: z.string(),
  git: z.string().nullable(),
  claude: z.string().nullable(),
  /** Whether Claude Code can work: it needs an access of its own. */
  claudeReady: z.boolean(),
  node: z.string().nullable(),
  python: z.string().nullable(),
  dotnet: z.string().nullable(),
});
export type ComputerPrograms = z.infer<typeof ComputerProgramsSchema>;

/** What the owner of the computer allows, decided on the computer itself. */
export const ComputerOperationsSchema = z.object({
  write: z.boolean(),
  commands: z.boolean(),
  claude: z.boolean(),
  push: z.boolean(),
});
export type ComputerOperations = z.infer<typeof ComputerOperationsSchema>;

/** What the program says of its computer each time it connects. */
export const ComputerProfileSchema = z.object({
  version: z.string().max(40),
  platform: z.enum(['windows', 'macos', 'linux']),
  system: z.string().max(120),
  account: z.string().max(120),
  /** It runs with an account made only for JARVIS, without administrator rights. */
  isolated: z.boolean(),
  folders: z.array(ComputerFolderSchema).max(100),
  operations: ComputerOperationsSchema,
  programs: ComputerProgramsSchema,
});
export type ComputerProfile = z.infer<typeof ComputerProfileSchema>;

export const ComputerSchema = z.object({
  id: IdSchema,
  name: z.string(),
  online: z.boolean(),
  lastSeenAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
  profile: ComputerProfileSchema,
});
export type Computer = z.infer<typeof ComputerSchema>;

export const ComputerNameSchema = z.string().trim().min(1).max(60);

/** What a computer sends to be linked, with the code read in the app. */
export const LinkComputerRequestSchema = z.object({
  code: z.string().trim().min(4).max(40),
  name: ComputerNameSchema,
  profile: ComputerProfileSchema,
});
export const LinkComputerResponseSchema = z.object({
  /** Opens only the requests for computers. The server keeps no copy of it. */
  token: z.string(),
  computerId: IdSchema,
  owner: z.string(),
});
export const ComputerCodeSchema = z.object({ code: z.string(), expiresAt: TimestampSchema });

// Quick requests -------------------------------------------------------------------------------------

export const GitActionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }),
  z.object({
    action: z.literal('diff'),
    /** Only what is ready for the next commit. */
    staged: z.boolean(),
    file: PathSchema.nullable(),
  }),
  z.object({ action: z.literal('log'), count: z.number().int().min(1).max(50) }),
  z.object({ action: z.literal('show'), commit: z.string().max(100) }),
  z.object({ action: z.literal('branches') }),
  z.object({ action: z.literal('commit'), message: z.string().trim().min(1).max(5_000) }),
  z.object({
    action: z.literal('switch'),
    branch: z.string().trim().min(1).max(200),
    create: z.boolean(),
  }),
  z.object({ action: z.literal('pull') }),
  z.object({ action: z.literal('push') }),
]);
export type GitAction = z.infer<typeof GitActionSchema>;

export const FileEditSchema = z.object({
  find: z.string().min(1),
  replace: z.string(),
  /** Without it `find` must appear exactly once. */
  all: z.boolean(),
});

/** What is done at once, while who asked waits. */
export const COMPUTER_REQUESTS = {
  projects: {
    input: z.object({}),
    output: z.object({
      projects: z.array(
        z.object({
          path: z.string(),
          name: z.string(),
          branch: z.string().nullable(),
          kinds: z.array(z.string()),
          modifiedAt: TimestampSchema,
        }),
      ),
    }),
  },
  list: {
    input: z.object({ path: PathSchema, depth: z.number().int().min(1).max(4) }),
    output: z.object({
      path: z.string(),
      entries: z.array(
        z.object({
          path: z.string(),
          folder: z.boolean(),
          size: z.number().int(),
          modifiedAt: TimestampSchema,
        }),
      ),
      more: z.boolean(),
    }),
  },
  read: {
    input: z.object({
      path: PathSchema,
      from: z.number().int().min(1),
      lines: z.number().int().min(1).max(2_000),
    }),
    output: z.object({
      path: z.string(),
      text: z.string(),
      from: z.number().int(),
      totalLines: z.number().int(),
      more: z.boolean(),
    }),
  },
  search: {
    input: z.object({
      path: PathSchema,
      text: z.string().min(1).max(500),
      regex: z.boolean(),
      /** Such as `*.ts`. Null looks in every file. */
      files: z.string().max(200).nullable(),
    }),
    output: z.object({
      matches: z.array(z.object({ path: z.string(), line: z.number().int(), text: z.string() })),
      more: z.boolean(),
    }),
  },
  write: {
    input: z.object({ path: PathSchema, text: z.string().max(400_000), overwrite: z.boolean() }),
    output: z.object({ path: z.string(), created: z.boolean() }),
  },
  edit: {
    input: z.object({ path: PathSchema, edits: z.array(FileEditSchema).min(1).max(50) }),
    output: z.object({ path: z.string(), replaced: z.number().int() }),
  },
  /** Nothing is destroyed: what is deleted goes to the bin of JARVIS on that computer. */
  delete: {
    input: z.object({ paths: z.array(PathSchema).min(1).max(100) }),
    output: z.object({ deleted: z.array(z.string()), bin: z.string() }),
  },
  git: {
    input: z.object({ path: PathSchema, git: GitActionSchema }),
    output: z.object({ text: z.string() }),
  },
  create: {
    input: z.object({
      name: z.string().trim().min(1).max(80),
      folder: PathSchema.nullable(),
      /** The address of a repository to start from. */
      repository: z.string().trim().max(500).nullable(),
    }),
    output: z.object({ path: z.string() }),
  },
  system: {
    input: z.object({}),
    output: z.object({
      uptimeHours: z.number(),
      processor: z.string(),
      memory: z.object({ totalGb: z.number(), freeGb: z.number() }),
      disks: z.array(z.object({ name: z.string(), totalGb: z.number(), freeGb: z.number() })),
    }),
  },
  /** Puts the files of a folder back as they were before a task. */
  undo: {
    input: z.object({ taskId: IdSchema }),
    output: z.object({ restored: z.array(z.string()) }),
  },
} as const;
export type ComputerRequestKind = keyof typeof COMPUTER_REQUESTS;
export type ComputerRequestInput<K extends ComputerRequestKind> = z.infer<
  (typeof COMPUTER_REQUESTS)[K]['input']
>;
export type ComputerRequestOutput<K extends ComputerRequestKind> = z.infer<
  (typeof COMPUTER_REQUESTS)[K]['output']
>;

// Tasks ----------------------------------------------------------------------------------------------

/** What takes time: it goes on by itself, says what it is doing and can be stopped. */
export const ComputerWorkSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('command'),
    folder: PathSchema,
    command: z.string().trim().min(1).max(8_000),
    minutes: z.number().int().min(1).max(240),
    /** The person has said yes to this very command. */
    confirmed: z.boolean(),
  }),
  z.object({
    kind: z.literal('code'),
    folder: PathSchema,
    instructions: z.string().trim().min(1).max(20_000),
    /** Goes on from where another task on the same folder stopped. */
    session: z.string().max(100).nullable(),
    /** Studies and answers, without changing anything. */
    readOnly: z.boolean(),
    minutes: z.number().int().min(1).max(240),
  }),
]);
export type ComputerWork = z.infer<typeof ComputerWorkSchema>;
export type ComputerWorkKind = ComputerWork['kind'];

export const FileChangeSchema = z.object({
  path: z.string(),
  change: z.enum(['added', 'modified', 'deleted']),
  added: z.number().int(),
  removed: z.number().int(),
});
export type FileChange = z.infer<typeof FileChangeSchema>;

export const ComputerTaskResultSchema = z.object({
  /** The last words of Claude Code, or the last part of what a command wrote. */
  text: z.string().max(60_000),
  exitCode: z.number().int().nullable(),
  changes: z.array(FileChangeSchema).max(500),
  /** The files can still be put back as they were. */
  undoable: z.boolean(),
  session: z.string().max(100).nullable(),
  /** What was refused along the way, and would need a yes. */
  refused: z.array(z.string().max(2_000)).max(50),
});
export type ComputerTaskResult = z.infer<typeof ComputerTaskResultSchema>;

export const ComputerTaskStatusSchema = z.enum([
  'queued',
  'running',
  'completed',
  'failed',
  'stopped',
]);
export type ComputerTaskStatus = z.infer<typeof ComputerTaskStatusSchema>;

export const ComputerTaskSchema = z.object({
  id: IdSchema,
  computerId: IdSchema,
  computerName: z.string(),
  kind: z.enum(['command', 'code']),
  title: z.string(),
  folder: z.string(),
  status: ComputerTaskStatusSchema,
  /** What it is doing right now, or did last. */
  step: z.string().nullable(),
  result: ComputerTaskResultSchema.nullable(),
  error: z.string().nullable(),
  conversationId: IdSchema.nullable(),
  undone: z.boolean(),
  createdAt: TimestampSchema,
  finishedAt: TimestampSchema.nullable(),
});
export type ComputerTask = z.infer<typeof ComputerTaskSchema>;

export const ComputerTaskEventSchema = z.discriminatedUnion('type', [
  /** How things are: the first event, and after every change of state. */
  z.object({ type: z.literal('task'), task: ComputerTaskSchema, output: z.string().nullable() }),
  z.object({ type: z.literal('output'), text: z.string() }),
  z.object({ type: z.literal('step'), step: z.string() }),
]);
export type ComputerTaskEvent = z.infer<typeof ComputerTaskEventSchema>;

// Between the server and the computer --------------------------------------------------------------------

/** What the server asks, on the channel that the computer keeps open. */
export const ComputerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready') }),
  z.object({
    type: z.literal('request'),
    id: IdSchema,
    kind: z.enum(Object.keys(COMPUTER_REQUESTS) as [ComputerRequestKind, ...ComputerRequestKind[]]),
    input: z.unknown(),
  }),
  z.object({ type: z.literal('task'), id: IdSchema, work: ComputerWorkSchema }),
  z.object({ type: z.literal('stop'), id: IdSchema }),
  z.object({ type: z.literal('stop_all') }),
]);
export type ComputerCommand = z.infer<typeof ComputerCommandSchema>;

export const FollowCommandsRequestSchema = z.object({
  profile: ComputerProfileSchema,
  /** Tasks still in progress there. The others that were started are lost. */
  running: z.array(IdSchema).max(100),
});

export const ComputerReplySchema = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), output: z.unknown() }),
  z.object({ ok: z.literal(false), error: z.string().max(2_000) }),
]);
export type ComputerReply = z.infer<typeof ComputerReplySchema>;

export const TaskReportSchema = z.object({
  /** Reports are numbered from zero: one that arrives twice counts once. */
  number: z.number().int().min(0),
  output: z.string().max(200_000),
  step: z.string().max(300).nullable(),
  end: z
    .object({
      status: z.enum(['completed', 'failed', 'stopped']),
      result: ComputerTaskResultSchema.nullable(),
      error: z.string().max(2_000).nullable(),
    })
    .nullable(),
});
export type TaskReport = z.infer<typeof TaskReportSchema>;
export const TaskReportAnswerSchema = z.object({
  /** The number of the next report the server expects. */
  next: z.number().int(),
  stop: z.boolean(),
});
