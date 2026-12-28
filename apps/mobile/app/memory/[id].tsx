import {
  API,
  MEMORY_MAX_LENGTH,
  MemoryKindSchema,
  type Memory,
  type MemoryKind,
} from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { MessageSquare, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { Loaded } from '@/components/feedback';
import { Field, Labelled, Toggle } from '@/components/form';
import { ProjectChooser } from '@/components/project-chooser';
import { Header, Screen, useBack } from '@/components/screen';
import { Chip, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { useTranslation } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { useAction, useApi } from '@/services/query';
import { confirm } from '@/stores/feedback';
import { space } from '@/theme';

const refreshes = [API.listMemories, API.getMemory, API.searchMemories, API.getDashboard];

export default function MemoryPage() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const memory = useApi(API.getMemory, { params: { id } }, { enabled: id !== 'new' });
  if (id === 'new') return <Editor memory={null} />;
  if (memory.data) return <Editor key={id} memory={memory.data} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={memory}>{() => null}</Loaded>
    </Screen>
  );
}

function Editor({ memory }: { memory: Memory | null }) {
  const { t } = useTranslation();
  const router = useRouter();
  const goBack = useBack();
  const [content, setContent] = useState(memory?.content ?? '');
  const [kind, setKind] = useState<MemoryKind>(memory?.kind ?? 'fact');
  const [pinned, setPinned] = useState(memory?.pinned ?? false);
  const [projectId, setProjectId] = useState(memory?.projectId ?? null);
  const create = useAction(API.createMemory, { refreshes, onSuccess: goBack });
  const update = useAction(API.updateMemory, { refreshes, onSuccess: goBack });
  const remove = useAction(API.deleteMemory, { refreshes, onSuccess: goBack });
  const save = () => {
    const body = { content, kind, pinned, projectId };
    if (memory) update.mutate({ params: { id: memory.id }, body });
    else create.mutate({ body });
  };
  const askRemove = async () => {
    if (!memory) return;
    const agreed = await confirm({
      title: t('memory.delete'),
      message: t('memory.deleteText'),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params: { id: memory.id } });
  };
  return (
    <Screen
      form
      header={
        <Header back={memory ? 'arrow' : 'close'} title={t(memory ? 'memory.one' : 'memory.new')} />
      }
      footer={
        <Button
          kind="primary"
          label={t(memory ? 'common.save' : 'common.add')}
          disabled={content.trim().length < 3}
          busy={create.isPending || update.isPending}
          onPress={save}
        />
      }
    >
      <Field
        label={t('memory.content')}
        placeholder={t('memory.example')}
        value={content}
        onChangeText={setContent}
        multiline
        maxLength={MEMORY_MAX_LENGTH}
        autoFocus={!memory}
      />
      <Labelled label={t('memory.kind')}>
        <View style={styles.chips}>
          {MemoryKindSchema.options.map((value) => (
            <Chip
              key={value}
              label={t(`memory.kinds.${value}`)}
              selected={kind === value}
              onPress={() => setKind(value)}
            />
          ))}
        </View>
        {kind === 'lesson' && (
          <Text variant="caption" tone="faint">
            {t('memory.lessonText')}
          </Text>
        )}
      </Labelled>
      <Section>
        <Toggle
          title={t('memory.pinned')}
          text={t('memory.pinnedText')}
          value={pinned}
          onChange={setPinned}
        />
      </Section>
      <ProjectChooser value={projectId} onChange={setProjectId} />
      {memory && (
        <>
          <Text variant="caption" tone="faint">
            {t(`memory.sources.${memory.source}`, { date: formatDate(memory.createdAt) })}
            {memory.corrections > 1 && ` · ${t('memory.corrected', { count: memory.corrections })}`}
          </Text>
          {memory.conversationId && (
            <Button
              icon={MessageSquare}
              label={t('memory.openChat')}
              onPress={() =>
                router.push({ pathname: '/chat/[id]', params: { id: memory.conversationId! } })
              }
            />
          )}
          <Button
            kind="danger"
            icon={Trash2}
            label={t('memory.delete')}
            busy={remove.isPending}
            onPress={() => void askRemove()}
          />
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
});
