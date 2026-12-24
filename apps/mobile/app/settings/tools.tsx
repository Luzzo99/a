import { API, type ToolInfo } from '@jarvis/types';
import { useQueryClient } from '@tanstack/react-query';
import { View } from 'react-native';
import { Loaded } from '@/components/feedback';
import { Toggle } from '@/components/form';
import { Header, Screen } from '@/components/screen';
import { Chip, Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { keyOf, useAction, useApi } from '@/services/query';
import { choose } from '@/stores/feedback';

/** What each tool may do, and the permissions that do not depend on a connected account. */
export default function Tools() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const tools = useApi(API.listTools);
  const permissions = useApi(API.listPermissions);
  const integrations = useApi(API.listIntegrations).data?.items ?? [];
  const setRule = useAction(API.setToolRule, { refreshes: [API.listTools] });
  const setPermission = useAction(API.setPermission, {
    refreshes: [API.listPermissions, API.listIntegrations],
  });
  // The ones of the connected services are changed in the page of the service.
  const own = new Set(
    integrations.flatMap((item) => item.permissions.map((permission) => permission.scope)),
  );

  const change = async (tool: ToolInfo) => {
    const chosen = await choose({
      title: tool.title,
      message: t(`tools.risksText.${tool.risk}`),
      selected: tool.rule ?? 'default',
      choices: [
        { value: 'default', label: t('tools.default'), description: t('tools.defaultText') },
        // Sensitive actions ask every time: no rule can change it.
        ...(tool.risk === 'sensitive'
          ? []
          : [{ value: 'always_allow', label: t('tools.always_allow') }]),
        { value: 'always_ask', label: t('tools.always_ask') },
        { value: 'never', label: t('tools.never') },
      ],
    });
    if (!chosen) return;
    const rule = chosen === 'default' ? null : (chosen as ToolInfo['rule']);
    client.setQueryData<{ items: ToolInfo[] }>(
      keyOf(API.listTools),
      (data) =>
        data && {
          items: data.items.map((item) => (item.name === tool.name ? { ...item, rule } : item)),
        },
    );
    setRule.mutate({ params: { name: tool.name }, body: { rule } });
  };
  return (
    <Screen header={<Header title={t('tools.title')} />}>
      <Text tone="muted">{t('tools.text')}</Text>
      <Loaded query={permissions}>
        {({ items }) => {
          const general = items.filter((item) => !own.has(item.scope));
          return general.length === 0 ? null : (
            <Section title={t('tools.permissions')}>
              {general.map((permission, index) => (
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
          );
        }}
      </Loaded>
      <Loaded query={tools}>
        {({ items }) => (
          <>
            {(
              [
                'sensitive',
                'write_external',
                'write_internal',
                'read_external',
                'read_internal',
              ] as const
            )
              .map((risk) => ({ risk, group: items.filter((tool) => tool.risk === risk) }))
              .filter(({ group }) => group.length > 0)
              .map(({ risk, group }) => (
                <Section key={risk} title={t(`tools.risks.${risk}`)}>
                  {group.map((tool, index) => (
                    <View key={tool.name}>
                      {index > 0 && <Divider />}
                      <Row
                        title={tool.title}
                        trailing={
                          tool.rule ? (
                            <Chip
                              label={t(`tools.short.${tool.rule}`)}
                              tone={
                                tool.rule === 'never'
                                  ? 'danger'
                                  : tool.rule === 'always_ask'
                                    ? 'warning'
                                    : 'success'
                              }
                            />
                          ) : undefined
                        }
                        onPress={() => void change(tool)}
                      />
                    </View>
                  ))}
                </Section>
              ))}
          </>
        )}
      </Loaded>
    </Screen>
  );
}
