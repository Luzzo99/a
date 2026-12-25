import { API, STANDALONE_ACCOUNT } from '@jarvis/types';
import { BrainCircuit, Download, RotateCw, UserX } from '@/components/icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useAiName, useCapabilities, useStandalone } from '@/services/capabilities';
import { setAiConsent } from '@/services/consent';
import { saveFile } from '@/services/files';
import { refresh, useAction, useApi } from '@/services/query';
import { api, endSession, useSession } from '@/services/session';
import { saveSettings, useSettings } from '@/services/settings';
import { confirm, prompt, showError, showToast } from '@/stores/feedback';
import { colors } from '@/theme';

export default function Privacy() {
  const { t } = useTranslation();
  const router = useRouter();
  const { memoryEnabled } = useSettings();
  const externalAi = useCapabilities()?.ai !== 'demo';
  const ai = useAiName();
  const standalone = useStandalone();
  const agreed = useSession((state) => state.user?.aiConsentAt != null);
  const memories = useApi(API.listMemories, { query: { limit: 1 } }).data?.total ?? 0;
  const [exporting, setExporting] = useState(false);
  const deleteMemories = useAction(API.deleteAllMemories, {
    refreshes: [API.listMemories, API.searchMemories, API.getDashboard],
    onSuccess: ({ count }) => showToast(t('privacy.forgotten', { count }), { tone: 'success' }),
  });
  const deleteAccount = useAction(API.deleteAccount, {
    onSuccess: () => {
      showToast(t(standalone ? 'standalone.restarted' : 'privacy.accountDeleted'), {
        tone: 'success',
      });
      void endSession();
    },
  });

  const changeConsent = async (granted: boolean) => {
    if (granted) {
      router.push('/consent');
      return;
    }
    const sure = await confirm({
      title: t('consent.withdraw'),
      message: t('consent.withdrawText'),
      action: t('consent.withdraw'),
      destructive: true,
    });
    if (!sure) return;
    try {
      await setAiConsent(false);
      refresh(API.listGoals, API.getGoal, API.listApprovals, API.getDashboard);
    } catch (error) {
      showError(error);
    }
  };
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
    const sure = await confirm({
      title: t('privacy.forget'),
      message: t('privacy.forgetText', { count: memories }),
      action: t('common.delete'),
      destructive: true,
    });
    if (sure) deleteMemories.mutate({ body: { confirm: 'ELIMINA' } });
  };
  const askDeleteAccount = async () => {
    const sure = await confirm({
      title: t('privacy.deleteAccount'),
      message: t('privacy.deleteAccountText'),
      action: t('privacy.continue'),
      destructive: true,
    });
    if (!sure) return;
    const password = await prompt({
      title: t('privacy.deleteAccount'),
      message: t('privacy.deletePassword'),
      placeholder: t('auth.password'),
      action: t('privacy.deleteForever'),
      secure: true,
    });
    if (password) deleteAccount.mutate({ body: { password, confirm: 'ELIMINA' } });
  };
  const askRestart = async () => {
    const sure = await confirm({
      title: t('standalone.restart'),
      message: t('standalone.restartText'),
      action: t('standalone.restart'),
      destructive: true,
    });
    if (!sure) return;
    deleteAccount.mutate({ body: { password: STANDALONE_ACCOUNT.password, confirm: 'ELIMINA' } });
  };
  return (
    <Screen header={<Header title={t('privacy.title')} />}>
      <Section>
        {externalAi && (
          <>
            <Toggle
              title={t('consent.setting', { ai })}
              text={t('consent.settingText', { ai })}
              value={agreed}
              onChange={(granted) => void changeConsent(granted)}
            />
            <Divider />
          </>
        )}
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
        {standalone ? (
          <Row
            icon={RotateCw}
            tone="danger"
            title={t('standalone.restart')}
            subtitle={t('standalone.restartShort')}
            trailing={null}
            onPress={() => void askRestart()}
          />
        ) : (
          <Row
            icon={UserX}
            tone="danger"
            title={t('privacy.deleteAccount')}
            subtitle={t('privacy.deleteAccountShort')}
            trailing={null}
            onPress={() => void askDeleteAccount()}
          />
        )}
      </Section>
      <Text variant="caption" tone="faint">
        {standalone
          ? t('standalone.kept')
          : t(externalAi ? 'privacy.note' : 'privacy.noteDemo', { ai })}
      </Text>
    </Screen>
  );
}
