import type { Container } from '../../container';
import type { Router } from '../router';
import { accountRoutes } from './account';
import { agendaRoutes } from './agenda';
import { agentRoutes } from './agents';
import { authRoutes } from './auth';
import { chatRoutes } from './chat';
import { computerRoutes } from './computers';
import { documentRoutes } from './documents';
import { goalRoutes } from './goals';
import { imageRoutes } from './images';
import { integrationRoutes } from './integrations';
import { memoryRoutes } from './memories';
import { notificationRoutes } from './notifications';
import { searchRoutes } from './searches';
import { securityRoutes } from './security';
import { siriRoutes } from './siri';
import { suggestionRoutes } from './suggestions';
import { systemRoutes } from './system';
import { voiceRoutes } from './voice';
import { workRoutes } from './work';

/** Every endpoint of the contract of the app. */
export function connectRoutes(router: Router, container: Container): void {
  authRoutes(router, container);
  securityRoutes(router, container);
  siriRoutes(router, container);
  accountRoutes(router, container);
  chatRoutes(router, container);
  memoryRoutes(router, container);
  workRoutes(router, container);
  agendaRoutes(router, container);
  goalRoutes(router, container);
  agentRoutes(router, container);
  integrationRoutes(router, container);
  computerRoutes(router, container);
  documentRoutes(router, container);
  imageRoutes(router, container);
  searchRoutes(router, container);
  suggestionRoutes(router, container);
  voiceRoutes(router, container);
  notificationRoutes(router, container);
  systemRoutes(router, container);
}
