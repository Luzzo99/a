import { API } from '@jarvis/types';
import { useCapabilities } from './capabilities';
import { secureStorage } from './secure-storage';
import { api, useSession } from './session';

const ASKED_KEY = 'jarvis-consent-asked';

/** Whether this person still has to agree that the AI of another company receives what it needs. */
export function useNeedsConsent(): boolean {
  const capabilities = useCapabilities();
  const user = useSession((state) => state.user);
  return (
    capabilities !== undefined &&
    capabilities.ai !== 'demo' &&
    user !== null &&
    user.aiConsentAt === null
  );
}

/**
 * True the first time for each account. The question is asked by itself only once: whoever said no
 * finds it again where an answer of JARVIS would be needed, and is not bothered elsewhere.
 */
export async function firstTimeAsking(userId: string): Promise<boolean> {
  if ((await secureStorage.get(ASKED_KEY).catch(() => null)) === userId) return false;
  await secureStorage.set(ASKED_KEY, userId).catch(() => undefined);
  return true;
}

export async function setAiConsent(granted: boolean): Promise<void> {
  const user = await api.call(API.setAiConsent, { body: { granted } });
  await firstTimeAsking(user.id);
  useSession.setState({ user });
}
