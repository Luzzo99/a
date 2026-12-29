import { API } from '@jarvis/types';
import type { NucleusMood } from '@/components/nucleus';
import { useTranslation } from '@/i18n';
import { useManners } from '@/services/manners';
import { useApi } from '@/services/query';
import { useSpeech } from '@/services/speech';

/** What JARVIS is doing, as the nucleus shows it and as it is written under it. */
export function useJarvisState(busy = false): { mood: NucleusMood; text: string } {
  const { t } = useTranslation();
  const manners = useManners();
  const { data, isError } = useApi(API.getDashboard);
  const speaking = useSpeech(({ words }) => !!words);
  if (speaking) return { mood: 'speaking', text: t('talk.state.speaking') };
  if (isError) return { mood: 'off', text: t('home.state.offline') };
  if (busy) return { mood: 'thinking', text: t('home.state.busy') };
  if (data?.lockedAt) return { mood: 'off', text: t('home.state.locked') };
  const waiting = data?.approvals.length ?? 0;
  if (waiting > 0) {
    return { mood: 'asking', text: t('home.state.asking', { ...manners, count: waiting }) };
  }
  const working = data?.activities.filter(({ status }) => status === 'working').length ?? 0;
  if (working > 0) {
    return { mood: 'thinking', text: t('home.state.working', { ...manners, count: working }) };
  }
  return { mood: 'idle', text: t('home.state.idle') };
}
