import type { WebSearchProvider } from '@jarvis/ai-engine';
import type { MemoryEngine } from '@jarvis/memory-engine';
import type { UserSettings } from '@jarvis/types';
import type { IsolatedRunner } from '../core/isolated';
import type { ConversationRepository } from '../database/conversations';
import type { FinanceRepository } from '../database/finance';
import type { UserRow } from '../database/users';
import type { WorkRepository } from '../database/work';
import type { DocumentService } from '../memory/document-service';
import type { PgMemoryStore } from '../memory/pg-memory-store';
import type { AutomationService } from '../orchestrator/automation-service';
import type { Consultations } from '../orchestrator/consultations';
import type { GoalService } from '../orchestrator/goal-service';
import type { AuditLog } from '../security/audit';
import type { AuthService } from '../security/auth-service';
import type { PermissionService } from '../security/permission-service';
import type { SafeFetcher } from '../security/safe-fetch';
import type { UsageService } from '../security/usage-service';
import type { ComputerService } from './computers/computer-service';
import type { ComputerTasks } from './computers/computer-tasks';
import type { DeviceBridge } from './device-bridge';
import type { ExchangeRates } from './exchange-rates';
import type { IntegrationService } from './integrations/integration-service';
import type { Provenance } from './provenance';

/** What tools can use. They receive it at every call, so they never keep state of their own. */
export interface ToolServices {
  users: {
    get(userId: string): Promise<UserRow>;
    settings(userId: string): Promise<UserSettings>;
  };
  memory: MemoryEngine;
  memoryStore: PgMemoryStore;
  conversations: ConversationRepository;
  work: WorkRepository;
  finance: FinanceRepository;
  rates: ExchangeRates;
  documents: DocumentService;
  automations: AutomationService;
  goals: GoalService;
  consultations: Consultations;
  integrations: IntegrationService;
  device: DeviceBridge;
  computers: ComputerService;
  computerTasks: ComputerTasks;
  /** Null when the AI provider does not offer it. */
  webSearch: WebSearchProvider | null;
  fetcher: SafeFetcher;
  isolated: IsolatedRunner;
  provenance: Provenance;
  auth: AuthService;
  audit: AuditLog;
  permissions: PermissionService;
  usage: UsageService;
}
