import { API, type IntegrationInfo } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Platform, View } from 'react-native';
import { Loaded } from '@/components/feedback';
import { INTEGRATION_ICONS } from '@/components/integration';
import { Header, Screen } from '@/components/screen';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useApi } from '@/services/query';

const TONES = {
  connected: 'success',
  error: 'danger',
  disconnected: 'muted',
  not_configured: 'muted',
} as const satisfies Record<IntegrationInfo['status'], string>;

/** No browser gives the calendar and the contacts of the phone. */
const statusOf = ({ provider, status }: IntegrationInfo) =>
  Platform.OS === 'web' && provider === 'device' && status === 'disconnected' ? 'in_app' : status;

export default function Integrations() {
  const { t } = useTranslation();
  const router = useRouter();
  const integrations = useApi(API.listIntegrations);
  return (
    <Screen header={<Header title={t('integrations.title')} />}>
      <Text tone="muted">{t('integrations.text')}</Text>
      <Loaded query={integrations}>
        {({ items }) => (
          <Section>
            {items.map((item, index) => (
              <View key={item.provider}>
                {index > 0 && <Divider />}
                <Row
                  icon={INTEGRATION_ICONS[item.provider]}
                  title={item.name}
                  subtitle={item.accountLabel ?? item.description}
                  lines={8}
                  trailing={
                    <Chip
                      label={t(`integrations.status.${statusOf(item)}`)}
                      tone={TONES[item.status]}
                    />
                  }
                  onPress={() =>
                    router.push({
                      pathname: '/settings/integrations/[provider]',
                      params: { provider: item.provider },
                    })
                  }
                />
              </View>
            ))}
          </Section>
        )}
      </Loaded>
    </Screen>
  );
}
