import { API, type Suggestion, type SuggestionKind } from '@jarvis/types';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { keyOf, queryClient, refresh, useAction, useApi } from '@/services/query';
import { canFollow, followSuggestion } from '@/services/suggestions';
import { showError } from '@/stores/feedback';
import { colors, space } from '@/theme';
import { Button } from './button';
import { CircleAlert, Lightbulb, Repeat, RotateCw, type LucideIcon } from './icons';
import { Card, Section } from './surface';
import { Text } from './text';

/** The others are one press away. */
const FEW = 2;

const ICONS: Record<SuggestionKind, [LucideIcon, string]> = {
  problem: [CircleAlert, colors.warning],
  resume: [RotateCw, colors.cyan],
  habit: [Repeat, colors.cyan],
  discover: [Lightbulb, colors.cyan],
};

/** What JARVIS proposes by itself. With nothing to propose, there is nothing to show. */
export function Suggestions() {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const { data } = useApi(API.listSuggestions);
  // Almost anything done in the other pages can settle one of them.
  useFocusEffect(
    useCallback(() => {
      if (queryClient.getQueryData(keyOf(API.listSuggestions))) refresh(API.listSuggestions);
    }, []),
  );
  const items = data?.items.filter(canFollow) ?? [];
  if (items.length === 0) return null;
  const more = all ? 0 : items.length - FEW;
  return (
    <Section title={t('widgets.suggestions')} plain>
      {items.slice(0, all ? undefined : FEW).map((item) => (
        <Proposal key={item.key} suggestion={item} />
      ))}
      {more > 0 && (
        <Button
          small
          kind="ghost"
          label={t('suggestions.more', { count: more })}
          onPress={() => setAll(true)}
        />
      )}
    </Section>
  );
}

function Proposal({ suggestion }: { suggestion: Suggestion }) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const dismiss = useAction(API.dismissSuggestion, { refreshes: [API.listSuggestions] });
  const { key, kind, title, text, action } = suggestion;
  const [Icon, color] = ICONS[kind];
  const follow = async () => {
    setBusy(true);
    try {
      await followSuggestion(suggestion);
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Icon size={20} color={color} style={styles.icon} />
        <View style={styles.words}>
          <Text variant="callout" style={styles.medium}>
            {title}
          </Text>
          <Text variant="caption" tone="muted">
            {text}
          </Text>
        </View>
      </View>
      <View style={styles.actions}>
        <Button
          small
          kind="ghost"
          label={t('suggestions.later')}
          disabled={busy || dismiss.isPending}
          onPress={() => dismiss.mutate({ body: { key } })}
        />
        <Button
          small
          label={action.label}
          busy={busy}
          disabled={dismiss.isPending}
          onPress={() => void follow()}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space.md },
  head: { flexDirection: 'row', gap: space.md },
  icon: { marginTop: 1 },
  words: { flex: 1, minWidth: 0, gap: 2 },
  medium: { fontWeight: '500' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: space.sm },
});
