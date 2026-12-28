import { Redirect } from 'expo-router';
import { Platform } from 'react-native';
import { Code } from '@/components/code';
import { Hand, House, Smartphone } from '@/components/icons';
import { Instructions } from '@/components/instructions';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { talkAddress } from '@/services/host';

/** How to begin to talk with JARVIS by calling Siri. Only who has the iPhone can prepare the shortcut. */
export default function Siri() {
  const { t } = useTranslation();
  const address = talkAddress();
  if (!address) return <Redirect href="/more" />;
  const facts =
    Platform.OS === 'web' ? (['safari', 'touch', 'locked', 'older'] as const) : ['locked' as const];
  return (
    <Screen header={<Header title={t('siri.title')} />}>
      <Text variant="heading">{t('siri.heading')}</Text>
      <Text tone="muted">{t('siri.text')}</Text>
      <Section title={t('siri.how')} plain>
        <Instructions
          steps={[
            { text: t('siri.create') },
            { text: t('siri.action') },
            { text: t('siri.address'), more: <Code wrap text={address} /> },
            { text: t('siri.name') },
          ]}
        />
      </Section>
      <Section title={t('siri.others')}>
        <Row icon={Smartphone} title={t('siri.button')} subtitle={t('siri.buttonText')} lines={3} />
        <Divider />
        <Row icon={Hand} title={t('siri.back')} subtitle={t('siri.backText')} lines={3} />
        <Divider />
        <Row icon={House} title={t('siri.home')} subtitle={t('siri.homeText')} lines={3} />
      </Section>
      <Section title={t('siri.facts')} plain>
        {facts.map((fact) => (
          <Text key={fact} variant="callout" tone="muted">
            {t(`siri.${fact}`)}
          </Text>
        ))}
      </Section>
    </Screen>
  );
}
