import { API, type AgentInfo } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { Plus } from '@/components/icons';
import { View } from 'react-native';
import { AgentIcon } from '@/components/agent-icon';
import { IconButton } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useApi } from '@/services/query';

export default function Agents() {
  const { t } = useTranslation();
  const router = useRouter();
  const agents = useApi(API.listAgents);
  const open = (id: string) => router.push({ pathname: '/agents/[id]', params: { id } });
  const rows = (items: AgentInfo[]) =>
    items.map((agent, index) => (
      <View key={agent.id}>
        {index > 0 && <Divider />}
        <Row
          leading={<AgentIcon agentId={agent.id} />}
          title={agent.name}
          subtitle={agent.description}
          lines={8}
          onPress={() => open(agent.id)}
        />
      </View>
    ));
  return (
    <Screen
      header={
        <Header
          title={t('agents.title')}
          actions={
            <IconButton icon={Plus} label={t('agents.new')} size={25} onPress={() => open('new')} />
          }
        />
      }
    >
      <Text tone="muted">{t('agents.text')}</Text>
      <Loaded query={agents}>
        {({ items }) => {
          const custom = items.filter((agent) => !agent.builtin);
          return (
            <>
              <Section title={t('agents.custom')}>
                {custom.length > 0 ? (
                  rows(custom)
                ) : (
                  <Row icon={Plus} title={t('agents.none')} onPress={() => open('new')} />
                )}
              </Section>
              <Section title={t('agents.builtin')}>
                {rows(items.filter((agent) => agent.builtin))}
              </Section>
            </>
          );
        }}
      </Loaded>
    </Screen>
  );
}
