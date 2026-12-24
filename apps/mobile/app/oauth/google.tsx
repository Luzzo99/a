import { useLocalSearchParams, useRouter } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { Loading } from '@/components/feedback';
import { Screen } from '@/components/screen';
import { useTranslation } from '@/i18n';
import { completeGoogle } from '@/services/google';
import { showError, showToast } from '@/stores/feedback';

// In a browser this page opens in a second window, which hands the answer to the first and closes.
const { type: handedOver } = WebBrowser.maybeCompleteAuthSession();

/** Where Google comes back to, when the page that asked for the consent is no longer there. */
export default function GoogleReturn() {
  const { t } = useTranslation();
  const router = useRouter();
  const { state, code, error } = useLocalSearchParams<{
    state?: string;
    code?: string;
    error?: string;
  }>();
  useEffect(() => {
    if (handedOver === 'success') return;
    completeGoogle({ state, code, error })
      .then((done) => done && showToast(t('integrations.connected'), { tone: 'success' }))
      .catch(showError)
      .finally(() =>
        router.replace({
          pathname: '/settings/integrations/[provider]',
          params: { provider: 'google' },
        }),
      );
  }, [state, code, error, router, t]);
  return (
    <Screen>
      <Loading />
    </Screen>
  );
}
