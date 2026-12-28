import { API, type Project } from '@jarvis/types';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { FileUp, MessageSquarePlus, Pencil, Plus, SearchX, Trash2 } from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { AgentIcon } from '@/components/agent-icon';
import { Button, IconButton } from '@/components/button';
import { DocumentRows, useUpload } from '@/components/documents';
import { Empty, Loaded } from '@/components/feedback';
import { Field, Segmented } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { TodoRow } from '@/components/todo';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { AGENDA, useAction, useApi, usePages } from '@/services/query';
import { confirm } from '@/stores/feedback';
import { colors, space } from '@/theme';

const refreshes = [
  API.listProjects,
  API.listTodos,
  API.listDocuments,
  API.listConversations,
  API.listNotes,
  ...AGENDA,
];

export default function ProjectPage() {
  const { t } = useTranslation();
  const { id } = useLocalSearchParams<{ id: string }>();
  const projects = useApi(API.listProjects);
  if (id === 'new') return <Editor project={null} />;
  const project = projects.data?.items.find((item) => item.id === id);
  if (project) return <Detail key={id} project={project} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={projects}>
        {() => <Empty icon={SearchX} title={t('errors.codes.not_found')} />}
      </Loaded>
    </Screen>
  );
}

function Detail({ project }: { project: Project }) {
  const { t } = useTranslation();
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const { busy, upload } = useUpload(project.id);
  const todos = useApi(API.listTodos, { query: { projectId: project.id } });
  const documents = usePages(API.listDocuments, { query: { projectId: project.id } });
  const conversations = useApi(API.listConversations, { query: { projectId: project.id } });
  if (editing) return <Editor project={project} onDone={() => setEditing(false)} />;
  return (
    <Screen
      header={
        <Header
          title={project.name}
          actions={
            <IconButton icon={Pencil} label={t('projects.edit')} onPress={() => setEditing(true)} />
          }
        />
      }
    >
      {project.status !== 'active' && (
        <Text variant="callout" tone="warning">
          {t(`projects.status.${project.status}`)}
        </Text>
      )}
      {project.description ? <Text tone="muted">{project.description}</Text> : null}
      <Section
        title={t('todos.title')}
        plain={todos.data?.items.length === 0}
        action={
          <IconButton
            icon={Plus}
            label={t('todos.new')}
            onPress={() =>
              router.push({
                pathname: '/todos/[id]',
                params: { id: 'new', projectId: project.id },
              })
            }
          />
        }
      >
        <Loaded query={todos}>
          {({ items }) =>
            items.length === 0 ? (
              <Text variant="callout" tone="faint">
                {t('widgets.noTodos')}
              </Text>
            ) : (
              items.map((todo, index) => (
                <View key={todo.id}>
                  {index > 0 && <Divider />}
                  <TodoRow
                    todo={todo}
                    onPress={() =>
                      router.push({ pathname: '/todos/[id]', params: { id: todo.id } })
                    }
                  />
                </View>
              ))
            )
          }
        </Loaded>
      </Section>
      <Section
        title={t('documents.title')}
        plain
        action={
          busy ? (
            <ActivityIndicator color={colors.cyan} style={{ marginRight: space.md }} />
          ) : (
            <IconButton icon={FileUp} label={t('documents.upload')} onPress={upload} />
          )
        }
      >
        <Loaded query={documents}>
          {() =>
            documents.items.length === 0 ? (
              <Text variant="callout" tone="faint">
                {t('documents.none')}
              </Text>
            ) : (
              <DocumentRows items={documents.items} />
            )
          }
        </Loaded>
      </Section>
      <Section
        title={t('chat.title')}
        plain={conversations.data?.items.length === 0}
        action={
          <IconButton
            icon={MessageSquarePlus}
            label={t('chat.new')}
            onPress={() =>
              router.push({
                pathname: '/chat/[id]',
                params: { id: 'new', projectId: project.id },
              })
            }
          />
        }
      >
        <Loaded query={conversations}>
          {({ items }) =>
            items.length === 0 ? (
              <Text variant="callout" tone="faint">
                {t('widgets.noConversations')}
              </Text>
            ) : (
              items.map((item, index) => (
                <View key={item.id}>
                  {index > 0 && <Divider />}
                  <Row
                    leading={<AgentIcon agentId={item.agentId} size={36} />}
                    title={item.title ?? t('chat.untitled')}
                    subtitle={item.lastMessagePreview}
                    lines={1}
                    trailing={
                      <Text variant="caption" tone="faint">
                        {formatAgo(item.lastMessageAt ?? item.createdAt)}
                      </Text>
                    }
                    onPress={() => router.push({ pathname: '/chat/[id]', params: { id: item.id } })}
                  />
                </View>
              ))
            )
          }
        </Loaded>
      </Section>
    </Screen>
  );
}

function Editor({ project, onDone }: { project: Project | null; onDone?: () => void }) {
  const { t } = useTranslation();
  const router = useRouter();
  const goBack = useBack();
  const [name, setName] = useState(project?.name ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [status, setStatus] = useState<Project['status']>(project?.status ?? 'active');
  const create = useAction(API.createProject, {
    refreshes,
    onSuccess: ({ id }) => router.replace({ pathname: '/projects/[id]', params: { id } }),
  });
  const update = useAction(API.updateProject, { refreshes, onSuccess: () => onDone?.() });
  const remove = useAction(API.deleteProject, { refreshes, onSuccess: goBack });
  const askRemove = async () => {
    if (!project) return;
    const agreed = await confirm({
      title: t('projects.delete'),
      message: t('projects.deleteText'),
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params: { id: project.id } });
  };
  return (
    <Screen
      form
      header={
        <Header
          back="close"
          title={t(project ? 'projects.edit' : 'projects.new')}
          onBack={onDone}
        />
      }
      footer={
        <Button
          kind="primary"
          label={t(project ? 'common.save' : 'common.add')}
          disabled={!name.trim()}
          busy={create.isPending || update.isPending}
          onPress={() => {
            if (project) {
              update.mutate({ params: { id: project.id }, body: { name, description, status } });
            } else create.mutate({ body: { name, description } });
          }}
        />
      }
    >
      <Field
        label={t('projects.name')}
        value={name}
        onChangeText={setName}
        maxLength={120}
        autoFocus={!project}
      />
      <Field
        label={`${t('projects.description')} (${t('common.optional')})`}
        value={description}
        onChangeText={setDescription}
        multiline
        maxLength={2_000}
      />
      {project && (
        <>
          <Segmented
            label={t('projects.state')}
            value={status}
            onChange={setStatus}
            options={(['active', 'completed', 'archived'] as const).map((value) => ({
              value,
              label: t(`projects.status.${value}`),
            }))}
          />
          <Button
            kind="danger"
            icon={Trash2}
            label={t('projects.delete')}
            busy={remove.isPending}
            onPress={() => void askRemove()}
          />
        </>
      )}
    </Screen>
  );
}
