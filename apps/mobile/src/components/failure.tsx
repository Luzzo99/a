import { StyleSheet, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { expectAnswer } from '@/services/speech';
import { discard, retry, type LiveRun, type Outgoing } from '@/stores/chat';
import { colors, radius, space } from '@/theme';
import { Button } from './button';
import { CircleAlert } from './icons';
import { Text } from './text';

/** Why a message did not leave or an answer did not arrive, and what can be done. */
export function Failure({
  conversationId,
  live,
  onEdit,
}: {
  conversationId: string;
  live: LiveRun;
  onEdit: (message: Outgoing) => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.failure} role="alert">
      <CircleAlert size={20} color={colors.danger} />
      <View style={styles.words}>
        <Text variant="label">{t(live.pending ? 'chat.notSent' : 'chat.failed')}</Text>
        <Text variant="caption" tone="muted">
          {live.error?.message}
        </Text>
        <View style={styles.actions}>
          <Button
            small
            label={t('common.retry')}
            onPress={() => {
              expectAnswer();
              void retry(conversationId);
            }}
          />
          {live.pending && (
            <Button
              small
              kind="ghost"
              // The words of a correction say little without the answer they are about.
              label={t(live.pending.correction ? 'common.cancel' : 'common.edit')}
              onPress={() => {
                const message = discard(conversationId);
                if (!live.pending?.correction) onEdit(message);
              }}
            />
          )}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  failure: {
    flexDirection: 'row',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.dangerSoft,
  },
  words: { flex: 1, gap: 2 },
  actions: { flexDirection: 'row', gap: space.sm, marginTop: space.sm },
});
