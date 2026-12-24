import { API, type FinanceSummary, type Transaction } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight, Plus, Wallet } from '@/components/icons';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button, IconButton } from '@/components/button';
import { Empty, Loaded } from '@/components/feedback';
import { Header, Screen } from '@/components/screen';
import { Card, Divider, ProgressBar, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { i18n, useTranslation } from '@/i18n';
import { capitalized, dayOf, formatDay, formatMoney } from '@/i18n/format';
import { useAction, useApi, usePages } from '@/services/query';
import { choose } from '@/stores/feedback';
import { space } from '@/theme';

/** First and last day of a month written as `2026-05`. */
function daysOf(month: string) {
  const [year = 0, index = 1] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${last}` };
}

function nextMonth(month: string, step: number): string {
  const [year = 0, index = 1] = month.split('-').map(Number);
  return new Date(Date.UTC(year, index - 1 + step, 1)).toISOString().slice(0, 7);
}

export default function Finance() {
  const { t } = useTranslation();
  const router = useRouter();
  const thisMonth = dayOf(new Date()).slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const query = daysOf(month);
  const summary = useApi(API.getFinanceSummary, { query });
  const transactions = usePages(API.listTransactions, { query });
  const remove = useAction(API.deleteTransaction, {
    refreshes: [API.listTransactions, API.getFinanceSummary, API.getDashboard],
  });
  const manage = async (item: Transaction) => {
    const chosen = await choose({
      title: item.description || capitalized(item.category),
      message: `${formatMoney(item.amountCents, item.currency)} · ${formatDay(item.occurredOn)}`,
      choices: [{ value: 'delete', label: t('finance.delete'), destructive: true }],
    });
    if (chosen) remove.mutate({ params: { id: item.id } });
  };
  const add = () => router.push('/finance/new');
  return (
    <Screen
      header={
        <Header
          title={t('finance.title')}
          actions={<IconButton icon={Plus} size={25} label={t('finance.new')} onPress={add} />}
        />
      }
    >
      <View style={styles.month}>
        <IconButton
          icon={ChevronLeft}
          label={t('dates.previousMonth')}
          onPress={() => setMonth(nextMonth(month, -1))}
        />
        <Text variant="heading" align="center" style={styles.grow}>
          {new Intl.DateTimeFormat(i18n.language, {
            month: 'long',
            year: 'numeric',
            timeZone: 'UTC',
          }).format(new Date(`${month}-01T00:00:00Z`))}
        </Text>
        <IconButton
          icon={ChevronRight}
          label={t('dates.nextMonth')}
          disabled={month >= thisMonth}
          onPress={() => setMonth(nextMonth(month, 1))}
        />
      </View>
      <Loaded query={summary}>
        {({ items }) =>
          items.map((currency) => <Summary key={currency.currency} summary={currency} />)
        }
      </Loaded>
      <Loaded query={transactions}>
        {() =>
          transactions.items.length === 0 ? (
            <Empty
              icon={Wallet}
              title={t('finance.empty')}
              text={t('finance.emptyText')}
              action={<Button kind="primary" label={t('finance.new')} onPress={add} />}
            />
          ) : (
            <Section title={t('finance.transactions')}>
              {transactions.items.map((item, index) => (
                <View key={item.id}>
                  {index > 0 && <Divider />}
                  <Row
                    title={item.description || capitalized(item.category)}
                    subtitle={
                      item.description
                        ? `${capitalized(item.category)} · ${formatDay(item.occurredOn)}`
                        : formatDay(item.occurredOn)
                    }
                    trailing={
                      <Text variant="callout" tone={item.kind === 'income' ? 'success' : 'text'}>
                        {item.kind === 'income' ? '+' : '−'}
                        {formatMoney(item.amountCents, item.currency)}
                      </Text>
                    }
                    onPress={() => void manage(item)}
                  />
                </View>
              ))}
            </Section>
          )
        }
      </Loaded>
      {transactions.hasNextPage && (
        <Button
          small
          label={t('common.loadMore')}
          busy={transactions.isFetchingNextPage}
          onPress={() => void transactions.fetchNextPage()}
        />
      )}
    </Screen>
  );
}

function Summary({ summary }: { summary: FinanceSummary }) {
  const { t } = useTranslation();
  const { currency, incomeCents, expenseCents } = summary;
  const expenses = summary.byCategory
    .filter((item) => item.kind === 'expense')
    .sort((a, b) => b.totalCents - a.totalCents);
  return (
    <Card>
      <View style={styles.figures}>
        <View style={styles.grow}>
          <Text variant="caption" tone="muted">
            {t('widgets.income')}
          </Text>
          <Text variant="figure" tone="success" numberOfLines={1} adjustsFontSizeToFit>
            {formatMoney(incomeCents, currency)}
          </Text>
        </View>
        <View style={styles.grow}>
          <Text variant="caption" tone="muted">
            {t('widgets.expenses')}
          </Text>
          <Text variant="figure" numberOfLines={1} adjustsFontSizeToFit>
            {formatMoney(expenseCents, currency)}
          </Text>
        </View>
      </View>
      <Text variant="callout" tone="muted">
        {t('finance.balance', { amount: formatMoney(incomeCents - expenseCents, currency) })}
      </Text>
      {expenses.slice(0, 8).map((item) => (
        <View key={item.category} style={styles.category}>
          <View style={styles.between}>
            <Text variant="callout" numberOfLines={1} style={styles.grow}>
              {capitalized(item.category)}
            </Text>
            <Text variant="callout" tone="muted">
              {formatMoney(item.totalCents, currency)}
            </Text>
          </View>
          <ProgressBar
            value={expenseCents ? item.totalCents / expenseCents : 0}
            label={item.category}
          />
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  month: { flexDirection: 'row', alignItems: 'center' },
  figures: { flexDirection: 'row', gap: space.lg },
  category: { gap: space.xs },
  between: { flexDirection: 'row', justifyContent: 'space-between', gap: space.md },
});
