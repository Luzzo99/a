import { useTranslation } from '@/i18n';
import { Labelled, Segmented } from './form';

/** As the server knows the titles, in whatever language they are then said. Empty stands for the name. */
export type Title = 'signore' | 'signora' | '';
const TITLES = ['signore', 'signora', ''] as const;

/** What JARVIS calls the person, from his first word. In the settings there is room for any other name. */
export function AddressChoice({
  value,
  onChange,
}: {
  value: Title;
  onChange: (value: Title) => void;
}) {
  const { t } = useTranslation();
  return (
    <Labelled label={t('auth.address')}>
      <Segmented
        label={t('auth.address')}
        value={value}
        onChange={onChange}
        options={TITLES.map((title) => ({
          value: title,
          label: t(`auth.addresses.${title || 'name'}`),
        }))}
      />
    </Labelled>
  );
}
