import { API } from '@jarvis/types';
import { BrainCircuit, Download, UserX } from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { saveFile } from '@/services/files';
import { useAction, useApi } from '@/services/query';
import { api, endSession } from '@/services/session';
import { saveSettings, useSettings } from '@/services/settings';
import { confirm, prompt, showError, showToast } from '@/stores/feedback';
import { colors } from '@/theme';

export default function Privacy() {
  const { t } = useTranslation();
  const { memoryEnabled } = useSettings();
  const memories = useApi(API.listMemories, { query: { limit: 1 } }).data?.total ?? 0;
  const [exporting, setExporting] = useState(false);
  const deleteMemories = useAction(API.deleteAllMemories, {
    refreshes: [API.listMemories, API.searchMemories, API.getDashboard],
    onSuccess: ({ count }) => showToast(t('privacy.forgotten', { count }), { tone: 'success' }),
  });
  const deleteAccount = useAction(API.deleteAccount, {
    onSuccess: () => {
      showToast(t('privacy.accountDeleted'), { tone: 'success' });
      void endSession();
    },
  });

  const exportData = async () => {
    setExporting(true);
    try {
      const { data, mimeType } = await api.download(API.exportData);
      await saveFile(data, 'jarvis-dati.json', mimeType);
    } catch (error) {
      showError(error);
    } finally {
      setExporting(false);
    }
  };
  const askForget = async () => {
    const agreed = await confirm({
      title: t('privacy.forget'),
      message: t('privacy.forgetText', { count: memories }),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) deleteMemories.mutate({ body: { confirm: 'ELIMINA' } });
  };
  const askDeleteAccount = async () => {
    const agreed = await confirm({
      title: t('privacy.deleteAccount'),
      message: t('privacy.deleteAccountText'),
      action: t('privacy.continue'),
      destructive: true,
    });
    if (!agreed) return;
    const password = await prompt({
      title: t('privacy.deleteAccount'),
      message: t('privacy.deletePassword'),
      placeholder: t('auth.password'),
      action: t('privacy.deleteForever'),
      secure: true,
    });
    if (password) deleteAccount.mutate({ body: { password, confirm: 'ELIMINA' } });
  };
  return (
    <Screen header={<Header title={t('privacy.title')} />}>
      <Section>
        <Toggle
          title={t('privacy.memory')}
          text={t('privacy.memoryText')}
          value={memoryEnabled}
          onChange={(value) => void saveSettings({ memoryEnabled: value })}
        />
      </Section>
      <Section title={t('privacy.data')}>
        <Row
          icon={Download}
          title={t('privacy.export')}
          subtitle={t('privacy.exportText')}
          lines={4}
          {...(exporting ? { trailing: <ActivityIndicator color={colors.cyan} /> } : {})}
          onPress={() => void exportData()}
        />
        {memories > 0 && (
          <>
            <Divider />
            <Row
              icon={BrainCircuit}
              tone="danger"
              title={t('privacy.forget')}
              subtitle={t('widgets.memories', { count: memories })}
              trailing={null}
              onPress={() => void askForget()}
            />
          </>
        )}
        <Divider />
        <Row
          icon={UserX}
          tone="danger"
          title={t('privacy.deleteAccount')}
          subtitle={t('privacy.deleteAccountShort')}
          trailing={null}
          onPress={() => void askDeleteAccount()}
        />
      </Section>
      <Text variant="caption" tone="faint">
        {t('privacy.note')}
      </Text>
    </Screen>
  );
}
