import { API, type Todo } from '@jarvis/types';
import { Circle, CircleCheckBig } from '@/components/icons';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { formatMoment, isPast } from '@/i18n/format';
import { AGENDA, useAction } from '@/services/query';
import { colors, space } from '@/theme';
import { Choice } from './button';
import { Text } from './text';

/** Completes a thing to do, or opens it again. The answer is shown at once, before the server's. */
export function useCompletion(id: string, completed: boolean) {
  const update = useAction(API.updateTodo, {
    refreshes: [API.listTodos, API.getDashboard, API.listProjects, ...AGENDA],
  });
  const done = update.isPending ? update.variables.body.completed === true : completed;
  return {
    done,
    toggle: () => update.mutate({ params: { id }, body: { completed: !done } }),
  };
}

export function TodoBox({
  title,
  done,
  urgent,
  onToggle,
}: {
  title: string;
  done: boolean;
  urgent: boolean;
  onToggle: () => void;
}) {
  return (
    <Choice
      accessibilityRole="checkbox"
      accessibilityLabel={title}
      aria-checked={done}
      hitSlop={10}
      onPress={onToggle}
    >
      {done ? (
        <CircleCheckBig size={23} color={colors.success} />
      ) : (
        <Circle size={23} color={urgent ? colors.warning : colors.faint} />
      )}
    </Choice>
  );
}

/** A thing to do, with the box that completes it. */
export function TodoRow({ todo, onPress }: { todo: Todo; onPress?: () => void }) {
  const { t } = useTranslation();
  const { done, toggle } = useCompletion(todo.id, todo.completedAt !== null);
  const late = !done && todo.dueAt !== null && isPast(todo.dueAt);
  return (
    <View style={styles.row}>
      <TodoBox title={todo.title} done={done} urgent={todo.priority === 'high'} onToggle={toggle} />
      <Pressable
        accessibilityRole={onPress ? 'button' : undefined}
        onPress={onPress}
        disabled={!onPress}
        style={styles.words}
      >
        <Text variant="callout" style={[styles.title, done && styles.done]} numberOfLines={3}>
          {todo.title}
        </Text>
        {todo.dueAt && (
          <Text variant="caption" tone={late ? 'warning' : 'muted'}>
            {t(late ? 'todos.late' : 'todos.due', { when: formatMoment(todo.dueAt) })}
          </Text>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 54,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  words: { flex: 1, minWidth: 0 },
  title: { fontWeight: '500' },
  done: { color: colors.faint, textDecorationLine: 'line-through' },
});
