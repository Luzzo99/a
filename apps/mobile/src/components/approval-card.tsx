import { canRemember, scopeDefinition } from '@jarvis/permissions';
import { API, type Approval } from '@jarvis/types';
import { ShieldQuestion } from '@/components/icons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { useTranslation, i18n } from '@/i18n';
import { formatMoment } from '@/i18n/format';
import { confirmIdentity } from '@/services/biometrics';
import { useAction } from '@/services/query';
import { useSettings } from '@/services/settings';
import { resume } from '@/stores/chat';
import { showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { Button } from './button';
import { Toggle } from './form';
import { Card } from './surface';
import { Text } from './text';

const readable = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value);

/** What JARVIS wants to do, why it asks, and the answer of the user. */
export function ApprovalCard({ approval }: { approval: Approval }) {
  const { t } = useTranslation();
  const settings = useSettings();
  const [open, setOpen] = useState(false);
  const [remember, setRemember] = useState(false);
  const decide = useAction(API.decideApproval, {
    refreshes: [API.listApprovals, API.getDashboard, API.getGoal, API.listTools],
    onSuccess: ({ conversationId }) => {
      if (conversationId) void resume(conversationId);
    },
  });
  const answer = async (decision: 'approve' | 'deny') => {
    if (decision === 'approve' && settings.biometricApprovals && !(await confirmIdentity())) {
      return showToast(t('approvals.biometricFailed'), { tone: 'error' });
    }
    decide.mutate({ params: { id: approval.id }, body: { decision, remember } });
  };
  const args = Object.entries(approval.args).filter(([, value]) => value != null && value !== '');
  const scopes = approval.grantScopes.map(
    (scope) => scopeDefinition(scope).text[i18n.language === 'en' ? 'en' : 'it'].title,
  );
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <ShieldQuestion size={22} color={colors.warning} />
        <View style={styles.grow}>
          <Text variant="heading">{approval.toolTitle}</Text>
          <Text variant="caption" tone="muted">
            {t('approvals.expires', { when: formatMoment(approval.expiresAt).toLowerCase() })}
          </Text>
        </View>
      </View>
      <Text selectable>{approval.summary}</Text>
      <Text variant="caption" tone="warning">
        {t(`approvals.reasons.${approval.reason}`)}
      </Text>
      {scopes.length > 0 && (
        <Text variant="caption" tone="muted">
          {t('approvals.grants', { scopes: scopes.join(', ') })}
        </Text>
      )}
      {args.length > 0 && (
        <Pressable
          accessibilityRole="button"
          aria-expanded={open}
          onPress={() => setOpen(!open)}
          hitSlop={8}
        >
          <Text variant="label" tone="cyan">
            {t('approvals.details')}
          </Text>
        </Pressable>
      )}
      {open && (
        <View style={styles.details}>
          {args.map(([name, value]) => (
            <View key={name}>
              <Text variant="caption" tone="faint">
                {name}
              </Text>
              <Text variant="callout" selectable>
                {readable(value)}
              </Text>
            </View>
          ))}
        </View>
      )}
      {canRemember(approval.risk, approval.reason) && (
        <View style={styles.remember}>
          <Toggle title={t('approvals.remember')} value={remember} onChange={setRemember} />
        </View>
      )}
      <View style={styles.actions}>
        <Button
          label={t('approvals.deny')}
          disabled={decide.isPending}
          onPress={() => void answer('deny')}
          style={styles.grow}
        />
        <Button
          kind="primary"
          label={t('approvals.approve')}
          busy={decide.isPending}
          onPress={() => void answer('approve')}
          style={styles.grow}
        />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { borderColor: 'rgba(255, 190, 92, 0.35)' },
  head: { flexDirection: 'row', gap: space.md, alignItems: 'center' },
  grow: { flex: 1, minWidth: 0 },
  details: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.sm,
    backgroundColor: colors.background,
  },
  remember: { marginHorizontal: -space.lg, marginVertical: -space.sm },
  actions: { flexDirection: 'row', gap: space.md },
});
