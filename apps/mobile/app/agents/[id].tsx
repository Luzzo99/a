import { API, type AgentInfo } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MessageSquare, SearchX, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { AgentIcon } from '@/components/agent-icon';
import { Button } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Field, Labelled } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { Chip } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { useAction, useApi } from '@/services/query';
import { confirm, showToast } from '@/stores/feedback';
import { space } from '@/theme';

const refreshes = [API.listAgents];

export default function AgentPage() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const agents = useApi(API.listAgents);
  if (id === 'new') return <Editor agent={null} />;
  const agent = agents.data?.items.find((item) => item.id === id);
  if (agent) return agent.builtin ? <Builtin agent={agent} /> : <Editor key={id} agent={agent} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={agents}>
        {() => <Empty icon={SearchX} title={t('errors.codes.not_found')} />}
      </Loaded>
    </Screen>
  );
}

function Talk({ agentId }: { agentId: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Button
      kind="primary"
      icon={MessageSquare}
      label={t('agents.talk')}
      onPress={() => router.push({ pathname: '/chat/[id]', params: { id: 'new', agent: agentId } })}
    />
  );
}

/** Titles of the tools, in the language of the user. */
function useToolTitles() {
  const tools = useApi(API.listTools).data?.items ?? [];
  return { tools, titleOf: (name: string) => tools.find((tool) => tool.name === name)?.title };
}

function Builtin({ agent }: { agent: AgentInfo }) {
  const { t } = useTranslation();
  const { titleOf } = useToolTitles();
  return (
    <Screen reading header={<Header title={agent.name} />} footer={<Talk agentId={agent.id} />}>
      <View style={styles.head}>
        <AgentIcon agentId={agent.id} size={64} />
        <Text align="center">{agent.description}</Text>
      </View>
      <Labelled label={t('agents.tools')}>
        <View style={styles.chips}>
          {agent.tools.flatMap((name) => {
            const title = titleOf(name);
            return title ? [<Chip key={name} label={title} />] : [];
          })}
        </View>
      </Labelled>
    </Screen>
  );
}

function Editor({ agent }: { agent: AgentInfo | null }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const { tools } = useToolTitles();
  const [name, setName] = useState(agent?.name ?? '');
  const [description, setDescription] = useState(agent?.description ?? '');
  const [instructions, setInstructions] = useState(agent?.instructions ?? '');
  const [chosen, setChosen] = useState(agent?.tools ?? []);
  const create = useAction(API.createAgent, { refreshes, onSuccess: goBack });
  const update = useAction(API.updateAgent, {
    refreshes,
    onSuccess: () => showToast(t('common.saved'), { tone: 'success' }),
  });
  const remove = useAction(API.deleteAgent, { refreshes, onSuccess: goBack });
  const valid =
    name.trim().length >= 2 && description.trim().length >= 5 && instructions.trim().length >= 10;
  const save = () => {
    const body = { name, description, instructions, tools: chosen };
    if (agent) update.mutate({ params: { id: agent.id }, body });
    else create.mutate({ body });
  };
  const askRemove = async () => {
    if (!agent) return;
    const agreed = await confirm({
      title: t('agents.delete'),
      message: t('agents.deleteText'),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params: { id: agent.id } });
  };
  return (
    <Screen
      form
      header={
        <Header back={agent ? 'arrow' : 'close'} title={t(agent ? 'agents.edit' : 'agents.new')} />
      }
      footer={
        <Button
          kind="primary"
          label={t(agent ? 'common.save' : 'common.add')}
          disabled={!valid}
          busy={create.isPending || update.isPending}
          onPress={save}
        />
      }
    >
      <Field label={t('agents.name')} value={name} onChangeText={setName} maxLength={60} />
      <Field
        label={t('agents.description')}
        hint={t('agents.descriptionHint')}
        value={description}
        onChangeText={setDescription}
        maxLength={300}
      />
      <Field
        label={t('agents.instructions')}
        hint={t('agents.instructionsHint')}
        value={instructions}
        onChangeText={setInstructions}
        multiline
        maxLength={6_000}
      />
      <Labelled label={`${t('agents.tools')} (${chosen.length})`}>
        <View style={styles.chips}>
          {tools.map((tool) => {
            const selected = chosen.includes(tool.name);
            return (
              <Chip
                key={tool.name}
                label={tool.title}
                multiple
                selected={selected}
                onPress={() =>
                  setChosen(
                    selected
                      ? chosen.filter((other) => other !== tool.name)
                      : [...chosen, tool.name],
                  )
                }
              />
            );
          })}
        </View>
        <Text variant="caption" tone="faint">
          {t('agents.toolsHint')}
        </Text>
      </Labelled>
      {agent && (
        <>
          <Talk agentId={agent.id} />
          <Button
            kind="danger"
            icon={Trash2}
            label={t('agents.delete')}
            busy={remove.isPending}
            onPress={() => void askRemove()}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { alignItems: 'center', gap: space.lg },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
