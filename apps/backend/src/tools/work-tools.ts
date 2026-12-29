import { safeWords } from '@jarvis/ai-engine';
import { AppError, truncate } from '@jarvis/shared';
import { TodoPrioritySchema, type Automation, type AutomationTrigger } from '@jarvis/types';
import { z } from 'zod';
import { formatLocal, parseUserTime } from '../core/time';
import { discretion, say, showTime, tool } from './define';
import { TimeField } from './fields';

const CronField = z
  .string()
  .max(100)
  .describe(
    "Espressione cron a cinque campi nell'ora locale dell'utente: minuto ora giorno mese giorno-settimana. Per esempio '0 9 * * 1-5' ogni giorno feriale alle 9",
  );

/** Exactly one of the two: `at` for a single time, `repeat` for a schedule. */
function triggerOf(
  input: { at?: string; repeat?: string },
  timezone: string,
): AutomationTrigger | null {
  if (input.at && input.repeat) {
    throw new AppError('validation_error', 'Indica "at" oppure "repeat", non entrambi');
  }
  if (input.at) return { type: 'once', at: parseUserTime(input.at, timezone).toISOString() };
  if (input.repeat) return { type: 'cron', expression: input.repeat, timezone };
  return null;
}

function requireTrigger(input: { at?: string; repeat?: string }, timezone: string) {
  const trigger = triggerOf(input, timezone);
  if (!trigger) throw new AppError('validation_error', 'Manca l\'orario: indica "at" o "repeat"');
  return trigger;
}

function when(input: { at?: string; repeat?: string }): string {
  return input.at ? showTime(input.at) : `cron ${input.repeat ?? ''}`;
}

function describeAutomation(
  automation: Automation,
  timezone: string,
  tell: (words: string) => string | undefined = (words) => words,
) {
  const { trigger, action } = automation;
  // A reminder is a part of the day. What JARVIS does by himself can be about anything.
  const isTask = action.type === 'goal';
  return {
    id: automation.id,
    name: isTask ? tell(automation.name) : automation.name,
    when:
      trigger.type === 'once'
        ? formatLocal(new Date(trigger.at), timezone)
        : trigger.type === 'cron'
          ? `cron ${trigger.expression} (${trigger.timezone})`
          : 'webhook',
    reminder: action.type === 'reminder' ? action.message : undefined,
    objective: isTask ? tell(action.objective) : undefined,
    dailySummary: action.type === 'briefing' || undefined,
    enabled: automation.enabled,
    nextRun: automation.nextRunAt && formatLocal(new Date(automation.nextRunAt), timezone),
  };
}

export const workTools = [
  tool({
    name: 'todo_list',
    title: { it: 'Leggi le attività', en: 'Read to-dos' },
    description: "Elenca le attività dell'utente, quelle aperte in ordine di scadenza.",
    input: z.object({
      status: z.enum(['open', 'done']).default('open'),
      projectId: z.uuid().optional().describe('Solo le attività di un progetto'),
    }),
    risk: 'read_internal',
    forAnyone: true,
    summarize: ({ status }, locale) =>
      status === 'open'
        ? say(locale, 'Leggo le attività aperte', 'Reading open to-dos')
        : say(locale, 'Leggo le attività completate', 'Reading completed to-dos'),
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const tell = await discretion(context);
      const { items } = await services.work.listTodos(userId, { ...input, limit: 50 });
      const visible = items.slice(0, 100);
      return {
        content: {
          total: items.length,
          todos: visible.map((todo) => ({
            id: todo.id,
            title: todo.title,
            notes: tell(todo.notes),
            priority: todo.priority,
            due: todo.dueAt && formatLocal(new Date(todo.dueAt), timezone),
            completed: todo.completedAt && formatLocal(new Date(todo.completedAt), timezone),
            projectId: todo.projectId,
          })),
        },
        source: 'attività create da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, visible),
      };
    },
  }),

  tool({
    name: 'todo_create',
    title: { it: "Aggiungi un'attività", en: 'Add a to-do' },
    description:
      "Aggiunge un'attività all'elenco dell'utente. Non invia notifiche: per avvisarlo a un'ora precisa usa reminder_create.",
    input: z.object({
      title: z.string().min(1).max(200),
      notes: z.string().max(4_000).default(''),
      priority: TodoPrioritySchema.default('normal'),
      due: TimeField.optional(),
      projectId: z.uuid().optional(),
    }),
    risk: 'write_internal',
    forAnyone: true,
    summarize: ({ title, due }, locale) =>
      due
        ? say(
            locale,
            `Aggiungere l'attività "${title}" entro ${showTime(due)}`,
            `Add the to-do "${title}" due ${showTime(due)}`,
          )
        : say(locale, `Aggiungere l'attività "${title}"`, `Add the to-do "${title}"`),
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const todo = await services.work.createTodo(userId, {
        title: input.title,
        notes: input.notes,
        priority: input.priority,
        dueAt: input.due ? parseUserTime(input.due, timezone).toISOString() : null,
        projectId: input.projectId ?? null,
      });
      await services.provenance.mark(todo.id, context);
      return { content: { id: todo.id, title: todo.title, due: input.due ?? null } };
    },
  }),

  tool({
    name: 'todo_update',
    title: { it: "Aggiorna un'attività", en: 'Update a to-do' },
    description: "Modifica, completa o riapre un'attività. L'id viene da todo_list.",
    input: z.object({
      id: z.uuid(),
      title: z.string().min(1).max(200).optional(),
      notes: z.string().max(4_000).optional(),
      priority: TodoPrioritySchema.optional(),
      due: TimeField.optional(),
      removeDue: z.boolean().optional().describe('true per togliere la scadenza'),
      projectId: z.uuid().optional(),
      completed: z.boolean().optional(),
    }),
    risk: 'write_internal',
    // Moving it or marking it done can be put right, what was written there cannot.
    forAnyone: ({ id, due, completed, removeDue, ...others }) =>
      !removeDue && Object.values(others).every((change) => change === undefined),
    summarize: ({ title, completed }, locale) =>
      completed === true
        ? say(locale, `Completare l'attività${label(title)}`, `Complete the to-do${label(title)}`)
        : completed === false
          ? say(locale, `Riaprire l'attività${label(title)}`, `Reopen the to-do${label(title)}`)
          : say(locale, `Modificare l'attività${label(title)}`, `Edit the to-do${label(title)}`),
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const todo = await services.work.updateTodo(userId, input.id, {
        title: input.title,
        notes: input.notes,
        priority: input.priority,
        dueAt: input.removeDue
          ? null
          : input.due
            ? parseUserTime(input.due, timezone).toISOString()
            : undefined,
        projectId: input.projectId,
        completed: input.completed,
      });
      await services.provenance.mark(todo.id, context);
      return {
        content: {
          id: todo.id,
          title: todo.title,
          due: todo.dueAt && formatLocal(new Date(todo.dueAt), timezone),
          completed: todo.completedAt !== null,
        },
      };
    },
  }),

  tool({
    name: 'project_list',
    title: { it: 'Leggi i progetti', en: 'Read projects' },
    description: "Elenca i progetti dell'utente con il numero di attività aperte.",
    input: z.object({}),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Leggo i progetti', 'Reading projects'),
    execute: async (_input, context) => {
      const { services, userId } = context;
      const projects = await services.work.listProjects(userId);
      return {
        content: projects.map(({ id, name, description, status, openTodos }) => ({
          id,
          name,
          description,
          status,
          openTodos,
        })),
        source: 'progetti creati da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, projects),
      };
    },
  }),

  tool({
    name: 'project_read',
    title: { it: 'Fai il punto di un progetto', en: 'See where a project stands' },
    description:
      "Tutto ciò che serve per riprendere un progetto dell'utente: attività aperte e completate da poco, note, documenti, obiettivi e che cosa vi siete detti. L'id viene da project_list.",
    input: z.object({ id: z.uuid() }),
    risk: 'read_internal',
    summarize: (_input, locale) =>
      say(locale, 'Guardo a che punto è il progetto', 'Looking at where the project stands'),
    execute: async ({ id: projectId }, context) => {
      const { services, userId, timezone } = context;
      const { work, notes, documents, goals, conversations, provenance } = services;
      const project = await work.getProject(userId, projectId);
      const [open, done, written, files, given, said] = await Promise.all([
        work.listTodos(userId, { status: 'open', projectId, limit: 30 }),
        work.listTodos(userId, { status: 'done', projectId, limit: 10 }),
        notes.list(userId, { projectId, limit: 10 }),
        documents.list(userId, { projectId, limit: 20 }),
        goals.list(userId, { projectId, limit: 10 }),
        conversations.ofProject(userId, projectId, 6),
      ]);
      const next = open.items.slice(0, 30);
      const on = (at: string | Date) => formatLocal(new Date(at), timezone);
      return {
        content: {
          name: project.name,
          description: project.description,
          status: project.status,
          openTodos: project.openTodos,
          next: next.map((todo) => ({
            id: todo.id,
            title: todo.title,
            priority: todo.priority,
            due: todo.dueAt && on(todo.dueAt),
          })),
          doneRecently: done.items.map(({ title, completedAt }) => ({
            title,
            completed: completedAt && on(completedAt),
          })),
          notes: written.items.map(({ id, text }) => ({ id, text: truncate(text, 300) })),
          documents: files.items.map(({ id, name }) => ({ id, name: safeWords(name, 100) })),
          goals: given.items.map(({ id, objective, status }) => ({
            id,
            objective: truncate(objective, 200),
            status,
          })),
          conversations: said.map(({ title, about, at }) => ({
            title,
            last: on(at),
            about: truncate(about, 600),
          })),
        },
        source: 'contenuti esterni salvati nel progetto',
        untrusted:
          said.some(({ tainted }) => tainted) ||
          (await provenance.anyUntrusted(context, [
            project,
            ...next,
            ...done.items,
            ...written.items,
          ])),
      };
    },
  }),

  tool({
    name: 'project_create',
    title: { it: 'Crea un progetto', en: 'Create a project' },
    description: 'Crea un progetto che raggruppa attività, conversazioni, documenti e ricordi.',
    input: z.object({
      name: z.string().min(1).max(120),
      description: z.string().max(2_000).default(''),
    }),
    risk: 'write_internal',
    summarize: ({ name }, locale) =>
      say(locale, `Creare il progetto "${name}"`, `Create the project "${name}"`),
    execute: async (input, context) => {
      const { services, userId } = context;
      const project = await services.work.createProject(userId, input);
      await services.provenance.mark(project.id, context);
      return { content: { id: project.id, name: project.name } };
    },
  }),

  tool({
    name: 'reminder_create',
    title: { it: 'Crea un promemoria', en: 'Create a reminder' },
    description:
      "Avvisa l'utente con una notifica a un'ora precisa (at) o a intervalli regolari (repeat, almeno 15 minuti). Indica solo uno dei due.",
    input: z.object({
      title: z.string().min(1).max(120),
      message: z.string().min(1).max(500).optional().describe('Testo della notifica'),
      dailySummary: z
        .boolean()
        .default(false)
        .describe(
          'Al posto di message: la notifica porta il riepilogo della giornata, con impegni, scadenze e attività in ritardo. Per esempio ogni mattina alle 7:30',
        ),
      at: TimeField.optional(),
      repeat: CronField.optional(),
    }),
    risk: 'write_internal',
    forAnyone: true,
    summarize: (input, locale) =>
      say(
        locale,
        `Creare il promemoria "${input.title}": ${when(input)}`,
        `Create the reminder "${input.title}": ${when(input)}`,
      ),
    execute: async (input, context) => {
      const { services, userId, timezone } = context;
      const { automation } = await services.automations.create(
        userId,
        {
          name: input.title,
          trigger: requireTrigger(input, timezone),
          action: input.dailySummary
            ? { type: 'briefing' }
            : // Without other words the notification would say its title twice.
              { type: 'reminder', message: input.message ?? input.title },
        },
        'agent',
      );
      await services.provenance.mark(automation.id, context);
      return { content: describeAutomation(automation, timezone) };
    },
  }),

  tool({
    name: 'automation_list',
    title: { it: 'Leggi promemoria e automazioni', en: 'Read reminders and automations' },
    description: "Elenca promemoria e automazioni dell'utente con la prossima esecuzione.",
    input: z.object({}),
    risk: 'read_internal',
    forAnyone: true,
    summarize: (_input, locale) =>
      say(locale, 'Leggo promemoria e automazioni', 'Reading reminders and automations'),
    execute: async (_input, context) => {
      const { services, userId, timezone } = context;
      const tell = await discretion(context);
      const automations = (await services.automations.list(userId)).slice(0, 100);
      return {
        content: automations.map((automation) => describeAutomation(automation, timezone, tell)),
        source: 'promemoria creati da contenuti esterni',
        untrusted: await services.provenance.anyUntrusted(context, automations),
      };
    },
  }),

  tool({
    name: 'automation_create',
    title: { it: "Crea un'automazione", en: 'Create an automation' },
    description:
      "Programma un compito che JARVIS svolgerà da solo a un'ora precisa (at) o a intervalli regolari (repeat, almeno 15 minuti), per esempio preparare un riassunto ogni mattina. Per un semplice avviso usa reminder_create.",
    input: z.object({
      name: z.string().min(1).max(120),
      objective: z
        .string()
        .min(5)
        .max(4_000)
        .describe('Compito completo e autonomo, comprensibile senza questa conversazione'),
      at: TimeField.optional(),
      repeat: CronField.optional(),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: (input, locale) =>
      say(
        locale,
        `Creare l'automazione "${input.name}" (${when(input)}): ${input.objective}`,
        `Create the automation "${input.name}" (${when(input)}): ${input.objective}`,
      ),
    execute: async (input, { services, userId, timezone }) => {
      const { automation } = await services.automations.create(
        userId,
        {
          name: input.name,
          trigger: requireTrigger(input, timezone),
          action: { type: 'goal', objective: input.objective },
        },
        'agent',
      );
      return { content: describeAutomation(automation, timezone) };
    },
  }),

  tool({
    name: 'automation_update',
    title: { it: "Modifica un'automazione", en: 'Edit an automation' },
    description:
      "Modifica un promemoria o un'automazione, oppure li sospende e riattiva. L'id viene da automation_list. Indica solo ciò che cambia.",
    input: z.object({
      id: z.uuid(),
      name: z.string().min(1).max(120).optional(),
      message: z.string().min(1).max(500).optional().describe('Nuovo testo di un promemoria'),
      objective: z
        .string()
        .min(5)
        .max(4_000)
        .optional()
        .describe("Nuovo compito di un'automazione"),
      at: TimeField.optional(),
      repeat: CronField.optional(),
      enabled: z.boolean().optional(),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: (input, locale) => {
      const changes = [
        input.name && `"${input.name}"`,
        (input.at ?? input.repeat) && when(input),
        input.message ?? input.objective,
        input.enabled === false && say(locale, 'sospesa', 'paused'),
        input.enabled === true && say(locale, 'attiva', 'active'),
      ].filter(Boolean);
      return say(
        locale,
        `Modificare un'automazione: ${changes.join(', ')}`,
        `Edit an automation: ${changes.join(', ')}`,
      );
    },
    execute: async (input, { services, userId, timezone }) => {
      const current = (await services.automations.list(userId)).find(({ id }) => id === input.id);
      if (!current) throw new AppError('not_found', 'Automazione non trovata');
      const { type } = current.action;
      if (type !== 'reminder' && input.message !== undefined) {
        throw new AppError(
          'validation_error',
          type === 'goal'
            ? 'È un\'automazione: per cambiarne il compito usa "objective"'
            : 'È il riepilogo della giornata: il suo testo si compone da solo',
        );
      }
      if (type !== 'goal' && input.objective !== undefined) {
        throw new AppError(
          'validation_error',
          type === 'reminder'
            ? 'È un promemoria: per cambiarne il testo usa "message"'
            : 'È il riepilogo della giornata: il suo testo si compone da solo',
        );
      }
      const { automation } = await services.automations.update(
        userId,
        input.id,
        {
          name: input.name,
          trigger: triggerOf(input, timezone) ?? undefined,
          action: input.message
            ? { type: 'reminder', message: input.message }
            : input.objective
              ? { type: 'goal', objective: input.objective }
              : undefined,
          enabled: input.enabled,
        },
        'agent',
      );
      return { content: describeAutomation(automation, timezone) };
    },
  }),

  tool({
    name: 'automation_delete',
    title: { it: "Elimina un'automazione", en: 'Delete an automation' },
    description:
      "Elimina un promemoria o un'automazione. Id e nome vengono da automation_list. Per una pausa temporanea usa automation_update con enabled=false.",
    input: z.object({
      id: z.uuid(),
      name: z.string().min(1).max(120).describe("Nome esatto dell'automazione"),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ name }, locale) =>
      say(locale, `Eliminare l'automazione "${name}"`, `Delete the automation "${name}"`),
    execute: async ({ id, name }, { services, userId }) => {
      const automations = await services.automations.list(userId);
      if (!automations.some((automation) => automation.id === id && automation.name === name)) {
        throw new AppError('not_found', 'Nessuna automazione ha questo id e questo nome');
      }
      await services.automations.delete(userId, id, 'agent');
      return { content: { deleted: name } };
    },
  }),

  tool({
    name: 'goal_start',
    title: { it: 'Avvia un obiettivo', en: 'Start a goal' },
    description:
      "Affida un compito complesso agli agenti in background: verrà pianificato, svolto, controllato e consegnato con una notifica. Usalo per lavori lunghi o quando l'utente non vuole aspettare, non per ciò che puoi fare subito.",
    kind: 'delegate',
    input: z.object({
      objective: z
        .string()
        .min(10)
        .max(4_000)
        .describe(
          'Obiettivo completo: che cosa serve, vincoli e forma del risultato, comprensibile senza questa conversazione',
        ),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ objective }, locale) =>
      say(locale, `Avviare in background: ${objective}`, `Start in the background: ${objective}`),
    execute: async ({ objective }, { services, userId, conversationId }) => {
      const user = await services.users.get(userId);
      const goal = await services.goals.create(user, { objective, conversationId });
      return {
        content: {
          id: goal.id,
          status: goal.status,
          note:
            goal.mode === 'manual'
              ? "In modalità manuale l'utente dovrà approvare il piano prima che parta."
              : "L'utente riceverà una notifica alla fine e può seguire i progressi nella sezione Obiettivi.",
        },
      };
    },
  }),

  tool({
    name: 'goal_resume',
    title: { it: 'Riprendi un obiettivo', en: 'Resume a goal' },
    description:
      "Fa ripartire in background un obiettivo che si è fermato, non è riuscito o è riuscito solo in parte: ciò che è fatto resta, il resto viene ritentato. L'id viene da goal_status.",
    kind: 'delegate',
    input: z.object({
      id: z.uuid(),
      objective: z.string().min(1).max(300).describe("Che cos'era l'obiettivo, in poche parole"),
    }),
    risk: 'write_internal',
    trustedWrite: true,
    summarize: ({ objective }, locale) =>
      say(
        locale,
        `Riprendere in background: ${objective}`,
        `Resume in the background: ${objective}`,
      ),
    execute: async ({ id }, { services, userId }) => {
      await services.goals.resume(userId, id);
      const { status } = await services.goals.get(userId, id);
      return { content: { id, status } };
    },
  }),

  tool({
    name: 'goal_status',
    title: { it: 'Controlla gli obiettivi', en: 'Check goals' },
    description:
      "Riferisce lo stato degli obiettivi in background. Senza id elenca i più recenti, con l'id dà passaggi e risultato.",
    input: z.object({ id: z.uuid().optional() }),
    risk: 'read_internal',
    summarize: (_input, locale) => say(locale, 'Controllo gli obiettivi', 'Checking goals'),
    execute: async ({ id }, { services, userId }) => {
      if (!id) {
        const { items } = await services.goals.list(userId, { limit: 10 });
        return {
          content: items.map((goal) => ({
            id: goal.id,
            objective: goal.objective,
            status: goal.status,
            progress: `${Math.round(goal.progress * 100)}%`,
          })),
        };
      }
      const goal = await services.goals.get(userId, id);
      return {
        content: {
          objective: goal.objective,
          status: goal.status,
          steps: goal.steps.map((step) => ({
            title: step.title,
            agent: step.agentId,
            status: step.status,
            error: step.error ?? undefined,
          })),
          waitingFor: goal.approvals.map((approval) => approval.summary),
          result: goal.result,
          error: goal.error,
        },
        source: 'risultato di un obiettivo',
        // What the agents found on the web or in the mail may be quoted in here.
        untrusted: goal.steps.some((step) => step.error !== null) || goal.result !== null,
      };
    },
  }),
];

function label(title: string | undefined): string {
  return title ? ` "${title}"` : '';
}
