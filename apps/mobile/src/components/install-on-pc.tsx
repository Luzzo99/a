import { useTranslation } from '@/i18n';
import { INSTALL_LINE } from '@/services/computers';
import { Code } from './code';
import { Instructions } from './instructions';
import { Header, Screen } from './screen';
import { Section } from './surface';
import { Text } from './text';

/** A JARVIS that lives in a page reaches no computer: here is how to have one that does. */
export function InstallOnPc() {
  const { t } = useTranslation();
  const line = (
    <>
      <Code wrap text={INSTALL_LINE} />
      <Text variant="caption" tone="muted">
        {t('computers.install.copy')}
      </Text>
    </>
  );
  return (
    <Screen header={<Header title={t('computers.title')} />}>
      <Text variant="heading">{t('computers.install.title')}</Text>
      <Text tone="muted">{t('computers.install.text')}</Text>
      <Section title={t('computers.install.how')} plain>
        <Instructions
          steps={[
            { text: t('computers.install.open') },
            { text: t('computers.install.paste'), more: line },
            { text: t('computers.install.answer') },
            { text: t('computers.install.phone') },
          ]}
        />
      </Section>
      <Text variant="caption" tone="faint">
        {t('computers.install.data')}
      </Text>
    </Screen>
  );
}
