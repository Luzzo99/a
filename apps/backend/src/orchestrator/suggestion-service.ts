import type { ToolRegistry } from '@jarvis/agent-sdk';
import { canRemember } from '@jarvis/permissions';
import { truncate, type Clock } from '@jarvis/shared';
import {
  SuggestionKindSchema,
  type ApprovalReason,
  type Suggestion,
  type SuggestionAction,
  type SuggestionKind,
  type ToolRule,
} from '@jarvis/types';
import { explain, longDay, say, sayTo } from '../core/language';
import { dayOf } from '../core/time';
import type { Database } from '../database/client';
import { getSettings, type UserRow } from '../database/users';
import type { AuthService } from '../security/auth-service';
import { jarvisIsLocked } from '../security/lock';
import type { IntegrationService } from '../tools/integrations/integration-service';
import type { ToolServices } from '../tools/services';
import type { NaturalVoice, OwnEars } from '../voice/own-model';

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

const MAX_SUGGESTIONS = 8;
/** The most urgent first. */
const ORDER = SuggestionKindSchema.options;
/** For how many days something put aside stays so. What does not work comes back sooner. */
const PUT_ASIDE_DAYS: Record<SuggestionKind, number> = {
  problem: 7,
  resume: 30,
  habit: 90,
  discover: 90,
};
export const LONGEST_PUT_ASIDE_DAYS = Math.max(...Object.values(PUT_ASIDE_DAYS));

/** From how many times something is no longer a coincidence. */
const FAILURES = 3;
const APPROVALS = 5;
const REFUSALS = 3;
const SAME_QUESTION_DAYS = 3;
const SAME_REMINDERS = 3;
const SAME_CORRECTIONS = 3;
const OVERDUE_TODOS = 3;
const DATED_THINGS = 3;
const CODING_ANSWERS = 3;
const CODING_DAYS = 30;
const MANY_MEMORIES = 100;
const IDLE_PROJECT_DAYS = 14;
const STOPPED_GOAL_DAYS = 14;

/** Two texts are the same when only capital letters and signs change. */
const normalized = (column: string) =>
  `btrim(regexp_replace(lower(${column}), '[^[:alnum:]]+', ' ', 'g'))`;

interface Noticed {
  key: string;
  title: string;
  text: string;
  action: SuggestionAction;
  /** What it quotes and others may have written. */
  quotes?: string[];
}

export interface NoticedSuggestion {
  suggestion: Suggestion;
  quotes: string[];
}

interface Look {
  user: UserRow;
  tell: (it: string, en: string) => string;
  /** Like `tell`, for what is said of the user, to them. */
  tellYou: (tu: string, lei: string, en: string) => string;
  /** The moment of some days ago. */
  ago: (days: number) => Date;
}

interface Rule {
  kind: SuggestionKind;
  /** How many at a time: the others come once these are gone. */
  most: number;
  when?: boolean;
  find: (look: Look) => Promise<Noticed[]>;
}

/**
 * What JARVIS notices in the data of a person: what keeps going wrong, the jobs left half done, the
 * habits it could take care of. No model is asked, so nothing leaves the server and nothing is spent.
 * It only proposes: every suggestion waits for the user, above all those about what JARVIS may do.
 */
export class SuggestionService {
  constructor(
    private readonly options: {
      db: Database;
      auth: AuthService;
      registry: ToolRegistry<ToolServices>;
      integrations: IntegrationService;
      naturalVoice: NaturalVoice | null;
      /** Null also when somebody else already turns the recordings into words. */
      ears: OwnEars | null;
      standalone: boolean;
      clock: Clock;
    },
  ) {}

  async list(user: UserRow): Promise<Suggestion[]> {
    return (await this.notice(user)).map(({ suggestion }) => suggestion);
  }

  async notice(user: UserRow): Promise<NoticedSuggestion[]> {
    const { db, clock, standalone } = this.options;
    // What he would propose he could not do.
    if (user.locked_at) return [];
    const now = clock().getTime();
    const { memoryEnabled: remembers, personality } = await getSettings(db, user.id);
    const listener = { locale: user.locale, formal: personality.formal };
    const look: Look = {
      user,
      tell: (it, en) => say(user.locale, it, en),
      tellYou: (tu, lei, en) => sayTo(listener, tu, lei, en),
      ago: (days) => new Date(now - days * DAY_MS),
    };
    // In a page nothing happens while it is closed, and an automation cannot ask the model.
    const alwaysOn = !standalone;
    const rules: Rule[] = [
      { kind: 'problem', most: 1, find: (at) => this.knownPassword(at) },
      { kind: 'problem', most: 2, find: (at) => this.services(at) },
      { kind: 'problem', most: 2, find: (at) => this.failingAutomations(at) },
      { kind: 'problem', most: 1, when: remembers, find: (at) => this.repeatedCorrections(at) },
      { kind: 'resume', most: 2, find: (at) => this.stoppedGoals(at) },
      { kind: 'resume', most: 1, find: (at) => this.idleProjects(at) },
      { kind: 'resume', most: 1, find: (at) => this.overdueTodos(at) },
      { kind: 'habit', most: 1, when: alwaysOn, find: (at) => this.repeatedQuestions(at) },
      { kind: 'habit', most: 1, find: (at) => this.repeatedReminders(at) },
      { kind: 'habit', most: 2, find: (at) => this.sameAnswers(at) },
      { kind: 'discover', most: 1, find: (at) => this.naturalVoice(at) },
      { kind: 'discover', most: 1, find: (at) => this.ears(at) },
      { kind: 'discover', most: 1, find: (at) => this.computer(at) },
      { kind: 'discover', most: 1, when: alwaysOn, find: (at) => this.dailySummary(at) },
      { kind: 'discover', most: 1, when: alwaysOn, find: (at) => this.google(at) },
      { kind: 'discover', most: 1, when: remembers, find: (at) => this.manyMemories(at) },
    ];
    const [found, putAside] = await Promise.all([
      Promise.all(
        rules
          .filter(({ when = true }) => when)
          .map(async ({ kind, most, find }) => ({ kind, most, noticed: await find(look) })),
      ),
      this.putAside(user.id),
    ]);
    return found
      .flatMap(({ kind, most, noticed }) =>
        noticed
          .filter(({ key }) => {
            const at = putAside.get(key);
            return !at || at.getTime() < now - PUT_ASIDE_DAYS[kind] * DAY_MS;
          })
          .slice(0, most)
          .map(({ quotes = [], ...suggestion }) => ({
            suggestion: { kind, ...suggestion },
            quotes,
          })),
      )
      .sort((a, b) => ORDER.indexOf(a.suggestion.kind) - ORDER.indexOf(b.suggestion.kind))
      .slice(0, MAX_SUGGESTIONS);
  }

  /** Not now: it comes back after some time, if it still makes sense. */
  async dismiss(user: UserRow, key: string): Promise<void> {
    // Only what is really suggested: otherwise anything could be piled up here.
    if (!(await this.notice(user)).some(({ suggestion }) => suggestion.key === key)) return;
    await this.options.db.query(
      `insert into suggestion_dismissals (user_id, key, created_at) values ($1, $2, $3)
       on conflict (user_id, key) do update set created_at = excluded.created_at`,
      [user.id, key, this.options.clock()],
    );
  }

  private async putAside(userId: string): Promise<Map<string, Date>> {
    const { rows } = await this.options.db.query<{ key: string; created_at: Date }>(
      'select key, created_at from suggestion_dismissals where user_id = $1',
      [userId],
    );
    return new Map(rows.map((row) => [row.key, row.created_at]));
  }

  // What keeps going wrong ---------------------------------------------------------------------------

  private async knownPassword({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const known = await this.options.auth.passwordKnown(user.id);
    if (!known) return [];
    const day = longDay(dayOf(new Date(known.at), user.timezone), user.locale);
    return [
      {
        key: `password:${known.at}`,
        title: tellYou(
          'Qualcuno conosce la tua password',
          'Qualcuno conosce la sua password',
          'Somebody knows your password',
        ),
        text: tellYou(
          `${day}, da ${known.device}, la password era giusta ma mancava il codice del telefono. Se non eri tu, cambiala.`,
          `${day}, da ${known.device}, la password era giusta ma mancava il codice del telefono. Se non era lei, la cambi.`,
          `On ${day}, from ${known.device}, the password was right but the code of the phone was missing. If it was not you, change it.`,
        ),
        action: {
          type: 'open',
          label: tell('Cambia password', 'Change password'),
          data: { screen: 'password' },
        },
      },
    ];
  }

  private async services({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { db, registry, integrations } = this.options;
    const tools = registry
      .list()
      // On a computer a command that fails is part of the work.
      .filter(({ provider }) => provider && provider !== 'computer');
    const [services, { rows }] = await Promise.all([
      integrations.list(user.id, user.locale),
      db.query<{ tool: string; failures: number }>(
        `select tool, count(*) filter (where status = 'failed') as failures
         from tool_executions
         where user_id = $1 and finished_at > $2 and tool = any($3)
         group by tool
         having count(*) filter (where status = 'failed') >= $4
           and max(finished_at) filter (where status = 'failed')
             > coalesce(max(finished_at) filter (where status = 'completed'), '-infinity')
         order by failures desc`,
        [user.id, ago(7), tools.map(({ name }) => name), FAILURES],
      ),
    ]);
    return services.flatMap(({ provider, name, status }) => {
      const action = (label: string): SuggestionAction => ({
        type: 'open',
        label,
        data: { screen: 'integration', provider },
      });
      if (status === 'error') {
        return {
          key: `integration:${provider}`,
          title: tell(
            `${name}: il collegamento si è interrotto`,
            `${name}: the connection is lost`,
          ),
          text: tellYou(
            'Finché non lo ricolleghi non posso usarlo per te.',
            'Finché non lo ricollega non posso usarlo per lei.',
            'Until you connect it again I cannot use it for you.',
          ),
          action: action(tell('Ricollega', 'Reconnect')),
        };
      }
      const failing = rows.find((row) => registry.get(row.tool)?.provider === provider);
      if (status !== 'connected' || !failing) return [];
      const title = this.titleOf(failing.tool, user);
      return {
        key: `failing:${provider}`,
        title: tell(`${name} non funziona come dovrebbe`, `${name} is not working properly`),
        text: tell(
          `Nell'ultima settimana «${title}» non è riuscito ${failing.failures} volte.`,
          `In the last week “${title}” has failed ${failing.failures} times.`,
        ),
        action: action(tell('Controlla', 'Check')),
      };
    });
  }

  private async failingAutomations({ user, tell }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      name: string;
      error: string | null;
    }>(
      `select a.id, a.name, last.error
       from automations a cross join lateral (
         select count(*) filter (where status = 'failed') as failures,
           (array_agg(error order by created_at desc))[1] as error
         from (
           select status, error, created_at from automation_runs
           where automation_id = a.id and status <> 'running'
             -- While JARVIS was locked nothing could work.
             and error is distinct from $2
           order by created_at desc limit 2
         ) recent
       ) last
       where a.user_id = $1 and a.enabled and last.failures = 2
       order by a.last_run_at desc nulls last, a.id limit 10`,
      [user.id, explain(jarvisIsLocked(), user.locale)],
    );
    return rows.map(({ id, name, error }) => ({
      key: `automation:${id}`,
      title: tell(
        `L'automazione «${truncate(name, 60)}» non riesce più`,
        `The automation “${truncate(name, 60)}” keeps failing`,
      ),
      text: `${tell(
        'Le ultime due volte non è andata a buon fine.',
        'It has not worked the last two times.',
      )} ${truncate(error ?? '', 160)}`.trim(),
      action: {
        type: 'open',
        label: tell('Apri', 'Open'),
        data: { screen: 'automation', automationId: id },
      },
      quotes: [id],
    }));
  }

  private async repeatedCorrections({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      content: string;
      corrections: number;
    }>(
      `select id, content, corrections from memories
       where user_id = $1 and kind = 'lesson' and corrections >= $2
       order by corrections desc, updated_at desc, id limit 10`,
      [user.id, SAME_CORRECTIONS],
    );
    return rows.map(({ id, content, corrections }) => ({
      key: `lesson:${id}`,
      title: tell('Continuo a sbagliare la stessa cosa', 'I keep making the same mistake'),
      text: tellYou(
        `Mi hai corretto ${corrections} volte: «${truncate(content, 120)}». Se la riscrivi con parole tue la seguirò meglio.`,
        `Mi ha corretto ${corrections} volte: «${truncate(content, 120)}». Se la riscrive con parole sue la seguirò meglio.`,
        `You have corrected me ${corrections} times: “${truncate(content, 120)}”. If you write it in your own words I will follow it better.`,
      ),
      action: {
        type: 'open',
        label: tell('Riscrivi', 'Rewrite it'),
        data: { screen: 'memory', memoryId: id },
      },
    }));
  }

  // What is left half done ---------------------------------------------------------------------------

  private async stoppedGoals({ user, tell, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      objective: string;
      attempt: number;
      steps: number;
      done: number;
    }>(
      `select g.id, g.objective, g.attempt, count(s.id) as steps,
         count(s.id) filter (where s.status = 'completed') as done
       from goals g left join goal_steps s on s.goal_id = g.id
       where g.user_id = $1 and g.status in ('partial', 'failed') and g.finished_at > $2
         -- An automation tries again by itself, the next time.
         and g.automation_id is null
       group by g.id order by g.finished_at desc, g.id limit 10`,
      [user.id, ago(STOPPED_GOAL_DAYS)],
    );
    return rows.map(({ id, objective, attempt, steps, done }) => ({
      key: `goal:${id}:${attempt}`,
      title: tell(
        `Riprendiamo «${truncate(objective, 70)}»?`,
        `Shall we resume “${truncate(objective, 70)}”?`,
      ),
      text:
        done > 0
          ? tell(
              `${done === 1 ? 'Un passo è riuscito' : `${done} passi sono riusciti`} su ${steps}: posso ripartire da quelli che mancano.`,
              `${done} of ${steps} steps worked: I can go on from the ones that are missing.`,
            )
          : tell(
              'Si è fermato prima di arrivare a qualcosa: posso riprovare.',
              'It stopped before getting anywhere: I can try again.',
            ),
      action: {
        type: 'open',
        label: tell("Vedi l'obiettivo", 'See the goal'),
        data: { screen: 'goal', goalId: id },
      },
    }));
  }

  private async idleProjects({ user, tell, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      name: string;
      open: number;
      touched_at: Date;
    }>(
      `select p.id, p.name, todos.open, touched_at
       from projects p
       cross join lateral (
         select count(*) filter (where completed_at is null) as open, max(updated_at) as last
         from todos where project_id = p.id
       ) todos
       cross join lateral (
         select max(last_message_at) as last from conversations where project_id = p.id
       ) said
       cross join lateral (
         select max(updated_at) as last from notes where project_id = p.id
       ) written
       cross join lateral (
         select greatest(p.updated_at, todos.last, said.last, written.last) as touched_at
       ) touched
       where p.user_id = $1 and p.status = 'active' and todos.open > 0 and touched_at < $2
       order by touched_at desc, p.id limit 10`,
      [user.id, ago(IDLE_PROJECT_DAYS)],
    );
    return rows.map(({ id, name, open, touched_at: touchedAt }) => {
      const weeks = Math.floor((this.options.clock().getTime() - touchedAt.getTime()) / WEEK_MS);
      const short = truncate(name, 60);
      return {
        key: `project:${id}`,
        title: tell(
          `«${short}» è fermo da ${weeks} settimane`,
          `“${short}” has been still for ${weeks} weeks`,
        ),
        text: tell(
          open === 1 ? "Ha ancora un'attività aperta." : `Ha ancora ${open} attività aperte.`,
          open === 1 ? 'It still has an open to-do.' : `It still has ${open} open to-dos.`,
        ),
        action: {
          type: 'ask',
          label: tell('Riprendi', 'Resume'),
          text: tell(
            'Riprendiamo questo progetto: ricordami a che punto è e proponimi il prossimo passo.',
            'Let’s go back to this project: remind me where it stands and suggest the next step.',
          ),
          agentId: 'personal',
          projectId: id,
        },
        quotes: [id],
      };
    });
  }

  private async overdueTodos({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      id: string;
      title: string;
      due_at: Date;
      total: number;
    }>(
      `select id, title, due_at, count(*) over () as total from todos
       where user_id = $1 and completed_at is null and due_at < $2
       order by due_at, id limit 1`,
      [user.id, ago(1)],
    );
    const oldest = rows[0];
    if (!oldest || oldest.total < OVERDUE_TODOS) return [];
    const day = longDay(dayOf(oldest.due_at, user.timezone), user.locale);
    const title = truncate(oldest.title, 80);
    return [
      {
        // Put aside, it is a matter for next week.
        key: `todos:${Math.floor(this.options.clock().getTime() / WEEK_MS)}`,
        title: tellYou(
          `Hai ${oldest.total} attività scadute`,
          `Ha ${oldest.total} attività scadute`,
          `You have ${oldest.total} overdue to-dos`,
        ),
        text: tell(
          `La più vecchia, «${title}», è scaduta ${day}. Decidiamo che cosa fare, spostare o togliere?`,
          `The oldest, “${title}”, was due ${day}. Shall we decide what to do, move or drop?`,
        ),
        action: {
          type: 'ask',
          label: tell('Decidiamo insieme', 'Decide together'),
          text: tell(
            'Ho delle attività scadute. Aiutami a decidere quali fare per prime, quali spostare e quali togliere. Non cambiare nulla prima del mio sì.',
            'I have overdue to-dos. Help me decide which ones to do first, which to move and which to drop. Do not change anything before I say yes.',
          ),
          agentId: 'planning',
          projectId: null,
        },
        quotes: [oldest.id],
      },
    ];
  }

  // What is always done in the same way --------------------------------------------------------------

  private async repeatedQuestions({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{ hash: string; question: string; days: number }>(
      `select md5(${normalized('m.content')}) as hash,
         (array_agg(m.content order by m.created_at desc))[1] as question,
         count(distinct (m.created_at at time zone $3)::date) as days
       from messages m join agent_runs r on r.id = m.run_id
       where m.user_id = $1 and m.role = 'user' and m.created_at > $2 and m.correction is null
         and m.attachments = '[]' and length(m.content) between 12 and 200
         -- A greeting needs no tool, and nobody wants it every morning.
         and jsonb_array_length(r.activities) > 0
         -- Its words will be written to JARVIS in the name of the user.
         and r.siri is null
       group by ${normalized('m.content')}
       having count(distinct (m.created_at at time zone $3)::date) >= $4
       order by days desc, max(m.created_at) desc limit 10`,
      [user.id, ago(30), user.timezone, SAME_QUESTION_DAYS],
    );
    return rows.map(({ hash, question, days }) => ({
      key: `question:${hash}`,
      title: tellYou('Me lo chiedi spesso', 'Me lo chiede spesso', 'You often ask me this'),
      text: tell(
        `«${question}»: in ${days} giorni diversi nell'ultimo mese. Posso prepararlo da solo.`,
        `“${question}”: on ${days} different days in the last month. I can prepare it by myself.`,
      ),
      action: {
        type: 'ask',
        label: tell('Rendilo automatico', 'Make it automatic'),
        text: tell(
          `Ti chiedo spesso: «${question}». Proponimi un'automazione che lo prepari da sola: dimmi quando partirebbe e che cosa farebbe, poi aspetta il mio sì.`,
          `I often ask you: “${question}”. Suggest an automation that prepares it by itself: tell me when it would start and what it would do, then wait for my yes.`,
        ),
        agentId: 'personal',
        projectId: null,
      },
    }));
  }

  private async repeatedReminders({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{
      hash: string;
      message: string;
      times: number;
    }>(
      `select md5(${normalized("action->>'message'")}) as hash,
         (array_agg(action->>'message' order by created_at desc))[1] as message, count(*) as times
       from automations a
       where user_id = $1 and created_at > $2 and trigger->>'type' = 'once'
         and action->>'type' = 'reminder'
         -- Its words will be written to JARVIS in the name of the user.
         and not exists (select 1 from untrusted_items u where u.item_id = a.id)
       group by ${normalized("action->>'message'")} having count(*) >= $3
       order by times desc, max(created_at) desc limit 10`,
      [user.id, ago(60), SAME_REMINDERS],
    );
    return rows.map(({ hash, message, times }) => {
      const short = truncate(message, 80);
      return {
        key: `reminder:${hash}`,
        title: tell(`«${short}»: lo ripeto da solo?`, `“${short}”: shall I repeat it?`),
        text: tellYou(
          `Mi hai chiesto lo stesso promemoria ${times} volte in due mesi.`,
          `Mi ha chiesto lo stesso promemoria ${times} volte in due mesi.`,
          `You have asked me for the same reminder ${times} times in two months.`,
        ),
        action: {
          type: 'ask',
          label: tell('Fallo ripetere', 'Make it repeat'),
          text: tell(
            `Ti ho chiesto più volte il promemoria «${message}». Guarda quando te l'ho chiesto e proponimi giorni e ora per renderlo ricorrente, poi aspetta il mio sì.`,
            `I have asked you several times for the reminder “${message}”. Look at when I asked and suggest days and time to make it repeat, then wait for my yes.`,
          ),
          agentId: 'personal',
          projectId: null,
        },
      };
    });
  }

  /** The confirmations that are always given, or always refused. */
  private async sameAnswers({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { db, registry } = this.options;
    const { rows } = await db.query<{
      tool: string;
      approved: number;
      denied: number;
      reasons: ApprovalReason[];
    }>(
      `select tool, count(*) filter (where status = 'approved') as approved,
         count(*) filter (where status = 'denied') as denied,
         array_agg(distinct reason) as reasons
       from approvals a
       where user_id = $1 and created_at > $2 and status in ('approved', 'denied')
         -- Somebody else may have asked for it, through Siri.
         and reason <> 'unrecognized'
         and not exists (select 1 from tool_rules r where r.user_id = $1 and r.tool = a.tool)
       group by tool order by count(*) desc, tool`,
      [user.id, ago(60)],
    );
    return rows.flatMap(({ tool, approved, denied, reasons }): Noticed[] => {
      const risk = registry.get(tool)?.risk;
      if (!risk) return [];
      const title = this.titleOf(tool, user);
      const action = (rule: ToolRule, label: string): SuggestionAction => ({
        type: 'rule',
        label,
        tool,
        toolTitle: title,
        rule,
      });
      if (approved === 0 && denied >= REFUSALS) {
        return [
          {
            key: `refuse:${tool}`,
            title: tellYou(
              `Rifiuti sempre «${title}»`,
              `Rifiuta sempre «${title}»`,
              `You always refuse “${title}”`,
            ),
            text: tellYou(
              `L'hai fatto ${denied} volte. Se vuoi, smetto di proporlo.`,
              `L'ha fatto ${denied} volte. Se vuole, smetto di proporlo.`,
              `You have done it ${denied} times. If you like, I will stop proposing it.`,
            ),
            action: action('never', tell('Non proporlo più', 'Stop proposing it')),
          },
        ];
      }
      // Only what was asked because of the chosen autonomy: the other reasons are there to protect.
      const habitual = reasons.every((reason) => reason === 'mode_requires_confirmation');
      const allowed = canRemember(risk, 'mode_requires_confirmation');
      if (denied > 0 || approved < APPROVALS || !habitual || !allowed) return [];
      return [
        {
          key: `allow:${tool}`,
          title: tellYou(
            `Approvi sempre «${title}»`,
            `Approva sempre «${title}»`,
            `You always approve “${title}”`,
          ),
          text: tellYou(
            `L'hai fatto ${approved} volte senza mai rifiutare. Se vuoi, smetto di chiedertelo.`,
            `L'ha fatto ${approved} volte senza mai rifiutare. Se vuole, smetto di chiederglielo.`,
            `You have done it ${approved} times and never refused. If you like, I will stop asking.`,
          ),
          action: action('always_allow', tell('Non chiedere più', 'Stop asking')),
        },
      ];
    });
  }

  // What would help ----------------------------------------------------------------------------------

  private async naturalVoice({ user, tell }: Look): Promise<Noticed[]> {
    const { state, size } = this.options.naturalVoice?.status(user.locale) ?? {};
    if (state !== 'absent' || !size) return [];
    const megabytes = Math.round(size / 1e6);
    return [
      {
        key: 'natural-voice',
        title: tell('Posso avere una voce più naturale', 'I can have a more natural voice'),
        text: tell(
          `Ce ne sono cinque da uomo e cinque da donna, gratuite. Si scaricano una volta sola: ${megabytes} MB in tutto.`,
          `There are five of a man and five of a woman, for free. They are downloaded only once: ${megabytes} MB in all.`,
        ),
        action: { type: 'open', label: tell('Scegli', 'Choose'), data: { screen: 'voice' } },
      },
    ];
  }

  private async ears({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const { state, size } = this.options.ears?.status(user.locale) ?? {};
    if (state !== 'absent' || !size) return [];
    const megabytes = Math.round(size / 1e6);
    return [
      {
        key: 'private-listening',
        title: tellYou(
          'Posso ascoltarti senza mandare la tua voce a nessuno',
          'Posso ascoltarla senza mandare la sua voce a nessuno',
          'I can listen to you without sending your voice to anybody',
        ),
        text: tellYou(
          `Funziona anche dall'icona nella schermata Home, dove il telefono non riconosce la voce. Si scarica una volta sola: ${megabytes} MB. Poi puoi parlarmi a mani libere.`,
          `Funziona anche dall'icona nella schermata Home, dove il telefono non riconosce la voce. Si scarica una volta sola: ${megabytes} MB. Poi può parlarmi a mani libere.`,
          `It works also from the icon on the Home screen, where the phone does not recognise speech. It is downloaded only once: ${megabytes} MB. Then you can talk to me hands-free.`,
        ),
        action: { type: 'open', label: tell('Attiva', 'Turn on'), data: { screen: 'voice' } },
      },
    ];
  }

  private async computer({ user, tell, tellYou, ago }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{ answers: number; linked: boolean }>(
      `select (select count(*) from agent_runs
               where user_id = $1 and agent_id = 'coding' and created_at > $2) as answers,
         exists (select 1 from computers where user_id = $1) as linked`,
      [user.id, ago(CODING_DAYS)],
    );
    const { answers = 0, linked = true } = rows[0] ?? {};
    if (linked || answers < CODING_ANSWERS) return [];
    return [
      {
        key: 'connect:computer',
        title: tellYou(
          'Posso programmare sul tuo computer',
          'Posso programmare sul suo computer',
          'I can write code on your computer',
        ),
        text: this.options.standalone
          ? tellYou(
              'Da questa pagina non lo raggiungo. Se mi metti sul tuo PC apro i progetti, correggo gli errori ed eseguo le prove lì.',
              'Da questa pagina non lo raggiungo. Se mi mette sul suo PC apro i progetti, correggo gli errori ed eseguo le prove lì.',
              'From this page I cannot reach it. If you put me on your PC I can open your projects, fix errors and run the tests there.',
            )
          : tellYou(
              'Se lo colleghi apro i progetti, correggo gli errori ed eseguo le prove lì, solo nelle cartelle che scegli tu.',
              'Se lo collega apro i progetti, correggo gli errori ed eseguo le prove lì, solo nelle cartelle che sceglie lei.',
              'If you link it I can open your projects, fix errors and run the tests there, only in the folders you choose.',
            ),
        action: {
          type: 'open',
          label: this.options.standalone
            ? tell('Come si fa', 'How to do it')
            : tell('Collega un computer', 'Link a computer'),
          data: { screen: 'computers' },
        },
      },
    ];
  }

  private async dailySummary({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{ dated: number; summarized: boolean }>(
      `select (select count(*) from appointments
               where user_id = $1 and (ends_at > $2 or repeat is not null))
            + (select count(*) from todos
               where user_id = $1 and completed_at is null and due_at is not null)
            + (select count(*) from automations
               where user_id = $1 and enabled and action->>'type' = 'reminder') as dated,
         exists (select 1 from automations
                 where user_id = $1 and action->>'type' = 'briefing') as summarized`,
      [user.id, this.options.clock()],
    );
    const { dated = 0, summarized = true } = rows[0] ?? {};
    if (summarized || dated < DATED_THINGS) return [];
    return [
      {
        key: 'briefing',
        title: tellYou(
          'La tua giornata, ogni mattina',
          'La sua giornata, ogni mattina',
          'Your day, every morning',
        ),
        text: tellYou(
          `Hai ${dated} cose con una data: posso riassumerti la giornata con una notifica, all'ora che scegli.`,
          `Ha ${dated} cose con una data: posso riassumerle la giornata con una notifica, all'ora che sceglie.`,
          `You have ${dated} things with a date: I can sum up your day in a notification, at the time you choose.`,
        ),
        action: {
          type: 'open',
          label: tell("Scegli l'ora", 'Choose the time'),
          data: { screen: 'automation', kind: 'briefing' },
        },
      },
    ];
  }

  private async google({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const { db, integrations } = this.options;
    if (!integrations.available().includes('google')) return [];
    const { rows } = await db.query<{ appointments: number; connected: boolean }>(
      `select (select count(*) from appointments where user_id = $1) as appointments,
         exists (select 1 from integrations
                 where user_id = $1 and provider = 'google') as connected`,
      [user.id],
    );
    const { appointments = 0, connected = true } = rows[0] ?? {};
    if (connected || appointments < DATED_THINGS) return [];
    return [
      {
        key: 'connect:google',
        title: tellYou(
          'Hai anche un calendario Google?',
          'Ha anche un calendario Google?',
          'Do you have a Google calendar too?',
        ),
        text: tellYou(
          'Collegandolo vedrei gli impegni, la posta e i contatti che hai lì, con i permessi che scegli tu.',
          'Collegandolo vedrei gli impegni, la posta e i contatti che ha lì, con i permessi che sceglie lei.',
          'By connecting it I would see the events, mail and contacts you have there, with the permissions you choose.',
        ),
        action: {
          type: 'open',
          label: tell('Collega Google', 'Connect Google'),
          data: { screen: 'integration', provider: 'google' },
        },
      },
    ];
  }

  private async manyMemories({ user, tell, tellYou }: Look): Promise<Noticed[]> {
    const { rows } = await this.options.db.query<{ total: number }>(
      'select count(*) as total from memories where user_id = $1',
      [user.id],
    );
    const total = rows[0]?.total ?? 0;
    if (total < MANY_MEMORIES) return [];
    return [
      {
        // Put in order, they are a matter for the next hundred.
        key: `memories:${Math.floor(total / MANY_MEMORIES)}`,
        title: tellYou(
          `Ho ${total} ricordi su di te`,
          `Ho ${total} ricordi su di lei`,
          `I have ${total} memories about you`,
        ),
        text: tell(
          'Rileggendoli insieme toglieremmo quelli doppi o superati, e risponderei meglio.',
          'By reading them again together we would drop the doubles and the old ones, and I would answer better.',
        ),
        action: {
          type: 'ask',
          label: tell('Mettili in ordine', 'Put them in order'),
          text: tell(
            'Rileggi tutti i ricordi che hai su di me. Dimmi quali sono doppi, superati o in contraddizione e che cosa proponi. Non cambiare nulla prima del mio sì.',
            'Read again all the memories you have about me. Tell me which ones are doubled, out of date or contradictory and what you suggest. Do not change anything before I say yes.',
          ),
          agentId: 'memory',
          projectId: null,
        },
      },
    ];
  }

  private titleOf(tool: string, { locale }: UserRow): string {
    return this.options.registry.get(tool)?.title[locale] ?? tool;
  }
}
