import { API, type Todo } from '@jarvis/types';
import { useLocalSearchParams } from 'expo-router';
import { Trash2 } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { DayPicker, TimePicker } from '@/components/date-picker';
import { Loaded } from '@/components/feedback';
import { Field, Labelled, Segmented, Toggle } from '@/components/form';
import { ProjectChooser } from '@/components/project-chooser';
import { Header, Screen, useBack } from '@/components/screen';
import { Section } from '@/components/surface';
import { useTranslation } from '@/i18n';
import { AGENDA, useAction, useApi } from '@/services/query';
import { instantOf, wallClock } from '@/services/schedule';
import { useSession } from '@/services/session';
import { confirm } from '@/stores/feedback';
import { space } from '@/theme';

const refreshes = [API.listTodos, API.getTodo, API.getDashboard, API.listProjects, ...AGENDA];

export default function TodoPage() {
  const { id, projectId } = useLocalSearchParams<{ id: string; projectId?: string }>();
  const todo = useApi(API.getTodo, { params: { id } }, { enabled: id !== 'new' });
  if (id === 'new') return <Editor todo={null} projectId={projectId ?? null} />;
  if (todo.data) return <Editor key={id} todo={todo.data} projectId={null} />;
  return (
    <Screen header={<Header />}>
      <Loaded query={todo}>{() => null}</Loaded>
    </Screen>
  );
}

function Editor({ todo, projectId }: { todo: Todo | null; projectId: string | null }) {
  const { t } = useTranslation();
  const goBack = useBack();
  const timezone = useSession((state) => state.user?.timezone) ?? 'Europe/Rome';
  const [title, setTitle] = useState(todo?.title ?? '');
  const [notes, setNotes] = useState(todo?.notes ?? '');
  const [priority, setPriority] = useState<Todo['priority']>(todo?.priority ?? 'normal');
  const [project, setProject] = useState(todo?.projectId ?? projectId);
  const [hasDue, setHasDue] = useState(todo?.dueAt != null);
  const [[day = '', time = ''], setDue] = useState(() =>
    todo?.dueAt
      ? wallClock(todo.dueAt, timezone).split('T')
      : [wallClock(Date.now() + 86_400_000, timezone).slice(0, 10), '09:00'],
  );
  const create = useAction(API.createTodo, { refreshes, onSuccess: goBack });
  const update = useAction(API.updateTodo, { refreshes, onSuccess: goBack });
  const remove = useAction(API.deleteTodo, { refreshes, onSuccess: goBack });
  const save = () => {
    const body = {
      title,
      notes,
      priority,
      projectId: project,
      dueAt: hasDue ? instantOf(day, time, timezone).toISOString() : null,
    };
    if (todo) update.mutate({ params: { id: todo.id }, body });
    else create.mutate({ body });
  };
  const askRemove = async () => {
    if (!todo) return;
    const agreed = await confirm({
      title: t('todos.delete'),
      message: todo.title,
      action: t('common.delete'),
      destructive: true,
    });
    if (agreed) remove.mutate({ params: { id: todo.id } });
  };
  return (
    <Screen
      form
      header={
        <Header back={todo ? 'arrow' : 'close'} title={t(todo ? 'todos.one' : 'todos.new')} />
      }
      footer={
        <Button
          kind="primary"
          label={t(todo ? 'common.save' : 'common.add')}
          disabled={!title.trim()}
          busy={create.isPending || update.isPending}
          onPress={save}
        />
      }
    >
      <Field
        label={t('todos.what')}
        value={title}
        onChangeText={setTitle}
        maxLength={200}
        autoFocus={!todo}
      />
      <Field
        label={`${t('todos.notes')} (${t('common.optional')})`}
        value={notes}
        onChangeText={setNotes}
        multiline
        maxLength={4_000}
      />
      <Labelled label={t('todos.priority')}>
        <Segmented
          label={t('todos.priority')}
          value={priority}
          onChange={setPriority}
          options={(['low', 'normal', 'high'] as const).map((value) => ({
            value,
            label: t(`todos.priorities.${value}`),
          }))}
        />
      </Labelled>
      <View style={styles.due}>
        <Section>
          <Toggle title={t('todos.hasDue')} value={hasDue} onChange={setHasDue} />
        </Section>
        {hasDue && (
          <>
            <DayPicker value={day} onChange={(next) => setDue([next, time])} />
            <TimePicker value={time} onChange={(next) => setDue([day, next])} />
          </>
        )}
      </View>
      <ProjectChooser value={project} onChange={setProject} />
      {todo && (
        <Button
          kind="danger"
          icon={Trash2}
          label={t('todos.delete')}
          busy={remove.isPending}
          onPress={() => void askRemove()}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({ due: { gap: space.sm } });
