import { API, type IntegrationInfo, type Scope } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SearchX, Unplug } from '@/components/icons';
import { useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Field, Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Divider, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { allowDevice } from '@/services/device-bridge';
import { connectGoogle } from '@/services/google';
import { useAction, useApi } from '@/services/query';
import { confirm, showError, showToast } from '@/stores/feedback';
import { space } from '@/theme';

const refreshes = [API.listIntegrations, API.listPermissions, API.listTools];

export default function IntegrationPage() {
  const { t } = useTranslation();
  const { provider } = useLocalSearchParams<{ provider: string }>();
  const integrations = useApi(API.listIntegrations);
  const integration = integrations.data?.items.find((item) => item.provider === provider);
  if (integration) return <Integration key={provider} integration={integration} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={integrations}>
        {() => <Empty icon={SearchX} title={t('errors.codes.not_found')} />}
      </Loaded>
    </Screen>
  );
}

function Integration({ integration }: { integration: IntegrationInfo }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { provider, status } = integration;
  const connected = status === 'connected';
  const onSuccess = () => showToast(t('integrations.connected'), { tone: 'success' });
  const setPermission = useAction(API.setPermission, { refreshes });
  const disconnect = useAction(API.disconnectIntegration, { refreshes });
  const askDisconnect = async () => {
    const agreed = await confirm({
      title: t('integrations.disconnect'),
      message: t('integrations.disconnectText', { name: integration.name }),
      action: t('integrations.disconnect'),
      destructive: true,
    });
    if (agreed) disconnect.mutate({ params: { provider } });
  };
  return (
    <Screen form header={<Header title={integration.name} />}>
      <Text tone="muted">{integration.description}</Text>
      {integration.lastError && (
        <Text tone="danger" role="alert">
          {integration.lastError}
        </Text>
      )}
      {status === 'not_configured' ? (
        <Text tone="warning">{t(`integrations.${provider}.notConfigured`)}</Text>
      ) : connected ? (
        <>
          <Text variant="callout" tone="success">
            {t('integrations.since', {
              account: integration.accountLabel ?? integration.name,
              date: integration.connectedAt ? formatDate(integration.connectedAt) : '',
            })}
          </Text>
          <Section title={t('integrations.permissions')} text={t('integrations.permissionsText')}>
            {integration.permissions.map((permission, index) => (
              <View key={permission.scope}>
                {index > 0 && <Divider />}
                <Toggle
                  title={permission.title}
                  text={permission.description}
                  value={
                    setPermission.isPending &&
                    setPermission.variables.params.scope === permission.scope
                      ? setPermission.variables.body.granted
                      : permission.granted
                  }
                  onChange={(granted) =>
                    setPermission.mutate({
                      params: { scope: permission.scope },
                      body: { granted },
                    })
                  }
                />
              </View>
            ))}
          </Section>
          {provider === 'computer' && (
            <Button label={t('computers.open')} onPress={() => router.push('/computers')} />
          )}
          <Button
            kind="danger"
            icon={Unplug}
            label={t('integrations.disconnect')}
            busy={disconnect.isPending}
            onPress={() => void askDisconnect()}
          />
        </>
      ) : provider === 'google' ? (
        <WithScopes
          integration={integration}
          note={t('integrations.google.note')}
          connect={connectGoogle}
        />
      ) : provider === 'device' ? (
        Platform.OS === 'web' ? (
          <Text tone="warning">{t('integrations.device.notHere')}</Text>
        ) : (
          <WithScopes
            integration={integration}
            note={t('integrations.device.note')}
            connect={allowDevice}
          />
        )
      ) : provider === 'computer' ? (
        <Button
          kind="primary"
          label={t('computers.link')}
          onPress={() => router.push('/computers/link')}
        />
      ) : provider === 'home_assistant' ? (
        <HomeAssistant onSuccess={onSuccess} />
      ) : (
        <HttpApi onSuccess={onSuccess} />
      )}
    </Screen>
  );
}

/** The user chooses what to allow before any account is connected. */
function WithScopes({
  integration,
  note,
  connect,
}: {
  integration: IntegrationInfo;
  note: string;
  /** False when the user changed their mind in the pages of the other side. */
  connect: (scopes: Scope[]) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<Scope[]>(
    integration.permissions.map((permission) => permission.scope),
  );
  const [busy, setBusy] = useState(false);
  const start = async () => {
    setBusy(true);
    try {
      if (await connect(chosen)) showToast(t('integrations.connected'), { tone: 'success' });
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Section title={t('integrations.choose')}>
        {integration.permissions.map((permission, index) => (
          <View key={permission.scope}>
            {index > 0 && <Divider />}
            <Toggle
              title={permission.title}
              text={permission.description}
              value={chosen.includes(permission.scope)}
              onChange={(on) =>
                setChosen(
                  on
                    ? [...chosen, permission.scope]
                    : chosen.filter((scope) => scope !== permission.scope),
                )
              }
            />
          </View>
        ))}
      </Section>
      <Button
        kind="primary"
        label={t('integrations.connect')}
        disabled={chosen.length === 0}
        busy={busy}
        onPress={() => void start()}
      />
      <Text variant="caption" tone="faint">
        {note}
      </Text>
    </>
  );
}

function HomeAssistant({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useTranslation();
  const [baseUrl, setBaseUrl] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const connect = useAction(API.connectHomeAssistant, { refreshes, onSuccess });
  return (
    <View style={styles.form}>
      <Field
        label={t('integrations.home_assistant.address')}
        hint={t('integrations.home_assistant.addressHint')}
        value={baseUrl}
        onChangeText={setBaseUrl}
        inputMode="url"
        placeholder="https://casa.esempio.it"
      />
      <Field
        label={t('integrations.home_assistant.token')}
        hint={t('integrations.home_assistant.tokenHint')}
        value={accessToken}
        onChangeText={setAccessToken}
        secure
      />
      <Button
        kind="primary"
        label={t('integrations.connect')}
        disabled={!/^https?:\/\/./.test(baseUrl.trim()) || accessToken.trim().length < 10}
        busy={connect.isPending}
        onPress={() => connect.mutate({ body: { baseUrl: baseUrl.trim(), accessToken } })}
      />
    </View>
  );
}

function HttpApi({ onSuccess }: { onSuccess: () => void }) {
  const { t } = useTranslation();
  const [label, setLabel] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [headerName, setHeaderName] = useState('Authorization');
  const [headerValue, setHeaderValue] = useState('');
  const [description, setDescription] = useState('');
  const connect = useAction(API.connectHttpApi, { refreshes, onSuccess });
  return (
    <View style={styles.form}>
      <Field
        label={t('integrations.http_api.label')}
        value={label}
        onChangeText={setLabel}
        maxLength={60}
      />
      <Field
        label={t('integrations.http_api.address')}
        value={baseUrl}
        onChangeText={setBaseUrl}
        inputMode="url"
        placeholder="https://api.esempio.it/v1"
      />
      <Field
        label={t('integrations.http_api.header')}
        value={headerName}
        onChangeText={setHeaderName}
        exact
      />
      <Field
        label={t('integrations.http_api.value')}
        hint={t('integrations.http_api.valueHint')}
        value={headerValue}
        onChangeText={setHeaderValue}
        secure
      />
      <Field
        label={t('integrations.http_api.description')}
        hint={t('integrations.http_api.descriptionHint')}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={1_000}
      />
      <Button
        kind="primary"
        label={t('integrations.connect')}
        disabled={!label.trim() || !/^https:\/\/./.test(baseUrl.trim()) || !headerValue.trim()}
        busy={connect.isPending}
        onPress={() =>
          connect.mutate({
            body: { label, baseUrl: baseUrl.trim(), headerName, headerValue, description },
          })
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({ form: { gap: space.xl } });
