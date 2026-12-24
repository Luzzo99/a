import { API } from '@jarvis/types';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/button';
import { DayPicker } from '@/components/date-picker';
import { Field, Labelled, Segmented } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { Chip } from '@/components/surface';
import { useTranslation } from '@/i18n';
import { capitalized, dayOf } from '@/i18n/format';
import { parseAmount } from '@/services/amount';
import { useAction, useApi } from '@/services/query';
import { space } from '@/theme';

const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF'] as const;

export default function NewTransaction() {
  const { t } = useTranslation();
  const goBack = useBack();
  const [kind, setKind] = useState<'expense' | 'income'>('expense');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState<(typeof CURRENCIES)[number]>('EUR');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');
  const [occurredOn, setOccurredOn] = useState(() => dayOf(new Date()));
  const known = useApi(API.listTransactions, { query: { limit: 100 } }).data?.items ?? [];
  const suggestions = [
    ...new Set([
      ...known.filter((item) => item.kind === kind).map((item) => capitalized(item.category)),
      ...t(`finance.categories.${kind}`).split(', '),
    ]),
  ].slice(0, 10);
  const create = useAction(API.createTransaction, {
    refreshes: [API.listTransactions, API.getFinanceSummary, API.getDashboard],
    onSuccess: goBack,
  });
  const amountCents = parseAmount(amount);
  return (
    <Screen
      form
      header={<Header back="close" title={t('finance.new')} />}
      footer={
        <Button
          kind="primary"
          label={t('common.add')}
          disabled={!amountCents || !category.trim()}
          busy={create.isPending}
          onPress={() =>
            amountCents &&
            create.mutate({
              body: { kind, amountCents, currency, category, description, occurredOn },
            })
          }
        />
      }
    >
      <Segmented
        label={t('finance.kind')}
        value={kind}
        onChange={(next) => {
          setKind(next);
          setCategory('');
        }}
        options={[
          { value: 'expense', label: t('finance.expense') },
          { value: 'income', label: t('finance.income') },
        ]}
      />
      <Field
        label={t('finance.amount')}
        error={amount.trim() && !amountCents ? t('finance.amountInvalid') : null}
        value={amount}
        onChangeText={setAmount}
        inputMode="decimal"
        placeholder="0,00"
        autoFocus
        style={styles.amount}
      />
      <View style={styles.chips}>
        {CURRENCIES.map((value) => (
          <Chip
            key={value}
            label={value}
            selected={currency === value}
            onPress={() => setCurrency(value)}
          />
        ))}
      </View>
      <View style={styles.category}>
        <Field
          label={t('finance.category')}
          value={category}
          onChangeText={setCategory}
          maxLength={60}
        />
        <View style={styles.chips}>
          {suggestions.map((value) => (
            <Chip
              key={value}
              label={value}
              selected={category === value}
              onPress={() => setCategory(value)}
            />
          ))}
        </View>
      </View>
      <Field
        label={`${t('finance.description')} (${t('common.optional')})`}
        value={description}
        onChangeText={setDescription}
        maxLength={300}
      />
      <Labelled label={t('finance.when')}>
        <DayPicker value={occurredOn} onChange={setOccurredOn} />
      </Labelled>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  category: { gap: space.md },
  amount: { fontSize: 26 },
});
