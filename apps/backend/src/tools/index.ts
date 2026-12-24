import { ToolRegistry } from '@jarvis/agent-sdk';
import { codeTools } from './code-tools';
import type { JarvisTool } from './define';
import { deviceTools } from './device-tools';
import { documentTools } from './document-tools';
import { financeTools } from './finance-tools';
import { calendarTools, contactTools, driveTools, emailTools } from './google-tools';
import { homeTools } from './home-tools';
import { httpApiTools } from './http-api-tools';
import { memoryTools } from './memory-tools';
import { securityTools } from './security-tools';
import type { ToolServices } from './services';
import { webTools } from './web-tools';
import { workTools } from './work-tools';

/** To add a tool, write it with `tool()` and list it here: agents refer to it by name. */
const ALL_TOOLS: JarvisTool[] = [
  ...memoryTools,
  ...workTools,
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
  ...securityTools,
];

export const TOOL_NAMES: ReadonlySet<string> = new Set(ALL_TOOLS.map((tool) => tool.name));

/** Tools this server can really run: the others stay hidden from agents and users. */
export function createToolRegistry(options: { webSearch: boolean }): ToolRegistry<ToolServices> {
  return new ToolRegistry<ToolServices>().register(
    ...ALL_TOOLS.filter((tool) => options.webSearch || tool.name !== 'web_search'),
  );
}
