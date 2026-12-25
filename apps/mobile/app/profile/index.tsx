import { API, type Locale } from '@jarvis/types';
import { Check, Clock, MapPin, Search } from '@/components/icons';
import { useDeferredValue, useState } from 'react';
import { View } from 'react-native';
import { Button } from '@/components/button';
import { Field, Labelled, Segmented } from '@/components/form';
import { Header, Screen, useBack } from '@/components/screen';
import { SearchField } from '@/components/search-field';
import { Divider, Row, Section } from '@/components/surface';
import { Text } from '@/components/text';
import { UsageMeters } from '@/components/widgets';
import { useTranslation } from '@/i18n';
import { formatDate } from '@/i18n/format';
import { useStandalone } from '@/services/capabilities';
import { deviceTimezone } from '@/services/device';
import { useAction, useApi } from '@/services/query';
import { useSession } from '@/services/session';
import { showToast } from '@/stores/feedback';
import { colors } from '@/theme';

/** The names of the time zones, on the JavaScript engines that know them. */
const TIMEZONES: string[] =
  typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];

export default function Profile() {
  const { t } = useTranslation();
  const goBack = useBack();
  const user = useSession((state) => state.user);
  const standalone = useStandalone();
  const usage = useApi(API.getUsage);
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [locale, setLocale] = useState<Locale>(user?.locale ?? 'it');
  const [timezone, setTimezone] = useState(user?.timezone ?? deviceTimezone());
  const [choosing, setChoosing] = useState(false);
  const save = useAction(API.updateMe, {
    refreshes: [API.listIntegrations, API.listPermissions, API.listAgents, API.listTools],
    onSuccess: (user) => {
      useSession.setState({ user });
      showToast(t('common.saved'), { tone: 'success' });
      goBack();
    },
  });
  if (choosing) {
    return (
      <TimezoneChooser
        value={timezone}
        onChoose={(next) => {
          if (next) setTimezone(next);
          setChoosing(false);
        }}
      />
    );
  }
  return (
    <Screen
      form
      header={<Header title={t('profile.title')} />}
      footer={
        <Button
          kind="primary"
          label={t('common.save')}
          disabled={!displayName.trim()}
          busy={save.isPending}
          onPress={() => save.mutate({ body: { displayName, locale, timezone } })}
        />
      }
    >
      <Field
        label={t('auth.name')}
        value={displayName}
        onChangeText={setDisplayName}
        maxLength={80}
        autoComplete="name"
        autoCapitalize="words"
        autoCorrect={false}
      />
      <Labelled label={t('profile.language')}>
        <Segmented
          label={t('profile.language')}
          value={locale}
          onChange={setLocale}
          options={[
            { value: 'it', label: 'Italiano' },
            { value: 'en', label: 'English' },
          ]}
        />
      </Labelled>
      <Labelled label={t('profile.timezone')}>
        <Section>
          <Row
            icon={Clock}
            title={timezone.replaceAll('_', ' ')}
            subtitle={t('profile.timezoneText')}
            onPress={() => setChoosing(true)}
          />
        </Section>
      </Labelled>
      {usage.data && (
        <Labelled label={t('profile.usage')}>
          <UsageMeters usage={usage.data} />
        </Labelled>
      )}
      {user && !standalone && (
        <Text variant="caption" tone="faint">
          {t('profile.since', { email: user.email, date: formatDate(user.createdAt) })}
        </Text>
      )}
    </Screen>
  );
}

function TimezoneChooser({
  value,
  onChoose,
}: {
  value: string;
  onChoose: (timezone: string | null) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim().toLowerCase().replaceAll(' ', '_'));
  const here = deviceTimezone();
  const found = [...new Set([here, value, ...TIMEZONES])]
    .filter((zone) => zone.toLowerCase().includes(words))
    .slice(0, 40);
  return (
    <Screen
      form
      header={<Header back="close" title={t('profile.timezone')} onBack={() => onChoose(null)} />}
    >
      <SearchField
        icon={Search}
        label={t('profile.searchCity')}
        value={search}
        onChangeText={setSearch}
      />
      <Section>
        {found.map((zone, index) => (
          <View key={zone}>
            {index > 0 && <Divider />}
            <Row
              title={zone.replaceAll('_', ' ')}
              {...(zone === here ? { icon: MapPin, subtitle: t('profile.here') } : {})}
              trailing={zone === value ? <Check size={19} color={colors.cyan} /> : null}
              onPress={() => onChoose(zone)}
            />
          </View>
        ))}
      </Section>
    </Screen>
  );
}
