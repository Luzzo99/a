import { ToolRegistry } from '@jarvis/agent-sdk';
import { agendaTools } from './agenda-tools';
import { agentTools } from './agent-tools';
import { codeTools } from './code-tools';
import { computerTools } from './computer-tools';
import type { JarvisTool } from './define';
import { deviceTools } from './device-tools';
import { documentTools } from './document-tools';
import { financeTools } from './finance-tools';
import { calendarTools, contactTools, driveTools, emailTools } from './google-tools';
import { homeTools } from './home-tools';
import { httpApiTools } from './http-api-tools';
import { memoryTools } from './memory-tools';
import { noteTools } from './note-tools';
import { securityTools } from './security-tools';
import type { ToolServices } from './services';
import { suggestionTools } from './suggestion-tools';
import { webTools } from './web-tools';
import { workTools } from './work-tools';

/** To add a tool, write it with `tool()` and list it here: agents refer to it by name. */
const ALL_TOOLS: JarvisTool[] = [
  ...agentTools,
  ...memoryTools,
  ...workTools,
  ...suggestionTools,
  ...agendaTools,
  ...noteTools,
  ...webTools,
  ...documentTools,
  ...financeTools,
  ...codeTools,
  ...calendarTools,
  ...emailTools,
  ...contactTools,
  ...driveTools,
  ...deviceTools,
  ...homeTools,
  ...httpApiTools,
  ...computerTools,
  ...securityTools,
];

export const TOOL_NAMES: ReadonlySet<string> = new Set(ALL_TOOLS.map((tool) => tool.name));

/**
 * What makes no sense for a server inside a page: it cannot reach other sites, nothing may be asked
 * to the artificial intelligence while nobody is looking, and there is only one session.
 */
const NOT_STANDALONE: ReadonlySet<string> = new Set([
  'web_fetch',
  'exchange_rate',
  'automation_create',
  'security_revoke_session',
]);

const SEARCHES: ReadonlySet<string> = new Set(['web_search', 'web_history']);

/** Tools this server can really run: the others stay hidden from agents and users. */
export function createToolRegistry(options: {
  webSearch: boolean;
  standalone?: boolean;
}): ToolRegistry<ToolServices> {
  return new ToolRegistry<ToolServices>().register(
    ...ALL_TOOLS.filter(({ name, provider }) => {
      if (SEARCHES.has(name)) return options.webSearch;
      return !options.standalone || (!provider && !NOT_STANDALONE.has(name));
    }),
  );
}
