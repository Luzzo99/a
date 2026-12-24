import { useRouter } from 'expo-router';
import { Button } from '@/components/button';
import { Empty } from '@/components/feedback';
import { SearchX } from '@/components/icons';
import { Screen } from '@/components/screen';
import { useTranslation } from '@/i18n';

/** For an address that leads nowhere, such as an old link. */
export default function NotFound() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Screen contentStyle={{ flexGrow: 1, justifyContent: 'center' }}>
      <Empty
        icon={SearchX}
        title={t('errors.notFound')}
        action={<Button label={t('errors.toHome')} onPress={() => router.replace('/')} />}
      />
    </Screen>
  );
}
