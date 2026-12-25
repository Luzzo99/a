import {
  buildSystemPrompt,
  type AgentDefinition,
  type Tool,
  type ToolRegistry,
} from '@jarvis/agent-sdk';
import type { MemoryEngine } from '@jarvis/memory-engine';
import { scopeDefinition } from '@jarvis/permissions';
import type { Clock, Logger } from '@jarvis/shared';
import type { AutonomyMode, IntegrationProvider, Locale } from '@jarvis/types';
import type { AgentService } from '../agents/agent-service';
import type { UserRow } from '../database/users';
import type { AccessSnapshot, PermissionService } from '../security/permission-service';
import type { IntegrationService } from '../tools/integrations/integration-service';
import type { ToolServices } from '../tools/services';
import type { WorkRepository } from '../database/work';

const BACKGROUND_RULES = `Stai lavorando in background a un passo di un obiettivo più grande: l'utente non può rispondere alle tue domande.
- Completa solo il tuo compito e restituisci il risultato completo: verrà controllato e usato dagli altri passi.
- Se manca un'informazione, scegli l'ipotesi più ragionevole e dichiarala.
- Se qualcosa non è possibile, spiega esattamente che cosa è rimasto da fare.`;

const VOICE_RULES = `Stai parlando a voce con l'utente, in tempo reale.
- Rispondi con frasi brevi e naturali, adatte all'ascolto: niente elenchi lunghi, Markdown, link o codici letti per intero.
- Prima di usare uno strumento che richiede tempo di' in poche parole che cosa stai facendo.
- Se uno strumento risponde che serve una conferma, di' all'utente di approvare sullo schermo e continua la conversazione. Non dire che l'azione è fatta finché non ne ricevi il risultato.
- Se l'utente ti interrompe, fermati e ascolta.
- Ripeti e fatti confermare numeri, date e nomi importanti prima di usarli.`;

/** For the server inside a page: without them the model would promise what the full app does. */
const STANDALONE_RULES = `L'utente sta provando JARVIS dentro una pagina web, che non può fare tutto.
- Da qui non si raggiungono calendario, email, contatti, casa e altri servizi, e non si può aprire una pagina web indicata dall'utente. Se servono, di' che con questa prova non è possibile e che l'app completa può farlo dopo averli collegati.
- I promemoria suonano solo mentre la pagina è aperta: quando ne crei uno, dillo.
- Tutto resta in questo browser, che può cancellarlo quando la pagina si chiude.`;

const PROVIDER_TEXT: Record<IntegrationProvider, string> = {
  google: 'Google (calendario, Gmail, contatti, Drive)',
  home_assistant: 'Home Assistant (casa)',
  http_api: 'API personalizzata',
  device: 'calendario e contatti del telefono',
};

/** An agent working on a goal must not start other goals: they could multiply without end. */
const INTERACTIVE_TOOLS = new Set(['goal_start']);

export type RunChannel = 'chat' | 'background' | 'voice';

export interface PreparedAgent {
  agent: AgentDefinition;
  tools: Tool<ToolServices>[];
  system: string;
}

/** Gathers what an agent needs before it starts: tools it can use, memories and instructions. */
export class RunContextBuilder {
  constructor(
    private readonly options: {
      agents: AgentService;
      registry: ToolRegistry<ToolServices>;
      permissions: PermissionService;
      integrations: IntegrationService;
      work: WorkRepository;
      memory: MemoryEngine;
      standalone: boolean;
      clock: Clock;
      logger: Logger;
    },
  ) {}

  async build(input: {
    user: UserRow;
    agentId: string;
    mode: AutonomyMode;
    channel: RunChannel;
    memoryEnabled: boolean;
    /** Text used to look for relevant memories. */
    query: string;
    summary?: string | null;
    projectId?: string | null;
  }): Promise<PreparedAgent> {
    const { agents, registry, permissions, integrations, work, clock } = this.options;
    const { user } = input;
    const [agent, access, memories, project] = await Promise.all([
      agents.get(user.id, input.agentId),
      permissions.snapshot(user.id),
      input.memoryEnabled ? this.recall(user.id, input.query) : '',
      input.projectId ? work.getProject(user.id, input.projectId) : null,
    ]);
    const selected = registry
      .select(agent.tools)
      .filter((tool) => input.channel !== 'background' || !INTERACTIVE_TOOLS.has(tool.name));
    const tools = permissions.usable(selected, access);
    const api = tools.some((tool) => tool.provider === 'http_api')
      ? await integrations.describeHttpApi(user.id)
      : null;
    const system = buildSystemPrompt({
      agent,
      user: { displayName: user.display_name, locale: user.locale, timezone: user.timezone },
      mode: input.mode,
      now: clock(),
      channel: [
        input.channel === 'background' ? BACKGROUND_RULES : '',
        input.channel === 'voice' ? VOICE_RULES : '',
        this.options.standalone ? STANDALONE_RULES : '',
        project
          ? `Questa conversazione fa parte del progetto "${project.name}" (id ${project.id}). ${project.description}`.trim()
          : '',
        api ? `Servizio raggiungibile con http_api_call: ${api}` : '',
        describeMissingServices(selected, access, user.locale),
      ]
        .filter(Boolean)
        .join('\n\n'),
      memories,
      summary: input.summary ?? undefined,
    });
    return { agent, tools, system };
  }

  /** Memories improve the answer but are not essential: a failure here must not block it. */
  private async recall(userId: string, query: string): Promise<string> {
    try {
      return await this.options.memory.contextFor(userId, query);
    } catch (error) {
      this.options.logger.warn({ err: error, userId }, 'memories not available');
      return '';
    }
  }
}

/** What the user would have to connect or authorise to use the other tools of the agent. */
function describeMissingServices(
  tools: readonly Tool<ToolServices>[],
  access: AccessSnapshot,
  locale: Locale,
): string {
  const services = new Set<string>();
  const permissions = new Set<string>();
  for (const tool of tools) {
    if (!tool.provider) continue;
    const accepted = access.providers.get(tool.provider);
    if (!accepted) {
      services.add(PROVIDER_TEXT[tool.provider]);
      continue;
    }
    for (const scope of tool.scopes) {
      if (!accepted.has(scope)) permissions.add(scopeDefinition(scope).text[locale].title);
    }
  }
  if (services.size === 0 && permissions.size === 0) return '';
  return [
    services.size > 0 ? `Servizi non collegati: ${[...services].join(', ')}.` : '',
    permissions.size > 0
      ? `Autorizzazioni non concesse ai servizi collegati: ${[...permissions].join(', ')}.`
      : '',
    "Se servono, di' all'utente che può aggiungerli in Impostazioni > Integrazioni.",
  ]
    .filter(Boolean)
    .join(' ');
}

export function toolTitle(
  registry: ToolRegistry<ToolServices>,
  name: string,
  locale: Locale,
): string {
  return registry.get(name)?.title[locale] ?? name;
}
