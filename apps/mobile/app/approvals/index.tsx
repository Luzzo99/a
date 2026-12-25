import { API } from '@jarvis/types';
import { ShieldCheck } from '@/components/icons';
import { View } from 'react-native';
import { ApprovalCard } from '@/components/approval-card';
import { Button } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Divider, Row, Section } from '@/components/surface';
import { useShownHere } from '@/hooks/use-shown-here';
import { useTranslation } from '@/i18n';
import { formatAgo } from '@/i18n/format';
import { useApi, usePages } from '@/services/query';
import { space } from '@/theme';

export default function Approvals() {
  const { t } = useTranslation();
  useShownHere(({ data }) => data.screen === 'approvals');
  const pending = useApi(API.listApprovals, { query: { status: 'pending' } });
  const all = usePages(API.listApprovals, { query: {} });
  const decided = all.items.filter((approval) => approval.status !== 'pending');
  return (
    <Screen
      header={<Header title={t('approvals.title')} />}
      onRefresh={() => void Promise.all([pending.refetch(), all.refetch()])}
    >
      <Loaded query={pending}>
        {({ items }) =>
          items.length === 0 ? (
            <Empty
              icon={ShieldCheck}
              title={t('approvals.empty')}
              text={t('approvals.emptyText')}
            />
          ) : (
            <View style={{ gap: space.md }}>
              {items.map((approval) => (
                <ApprovalCard key={approval.id} approval={approval} />
              ))}
            </View>
          )
        }
      </Loaded>
      {decided.length > 0 && (
        <Section title={t('approvals.history')}>
          {decided.map((approval, index) => (
            <View key={approval.id}>
              {index > 0 && <Divider />}
              <Row
                title={approval.summary}
                subtitle={`${t(`approvals.status.${approval.status}`)} · ${formatAgo(approval.decidedAt ?? approval.createdAt)}`}
              />
            </View>
          ))}
        </Section>
      )}
      {all.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={all.isFetchingNextPage}
          onPress={() => void all.fetchNextPage()}
        />
      )}
    </Screen>
  );
}
