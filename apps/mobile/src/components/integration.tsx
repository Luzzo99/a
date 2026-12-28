import type { IntegrationProvider } from '@jarvis/types';
import { Globe, House, Monitor, Plug, Smartphone, type LucideIcon } from '@/components/icons';

export const INTEGRATION_ICONS: Record<IntegrationProvider, LucideIcon> = {
  google: Globe,
  home_assistant: House,
  http_api: Plug,
  device: Smartphone,
  computer: Monitor,
};
