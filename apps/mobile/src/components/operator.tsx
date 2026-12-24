import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { Linking, StyleSheet, View } from 'react-native';
import { FileText, LifeBuoy, Scale, type LucideIcon } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { useCapabilities } from '@/services/capabilities';
import { showToast } from '@/stores/feedback';
import { Button } from './button';
import { Divider, Row, Section } from './surface';

interface OperatorLink {
  label: string;
  icon: LucideIcon;
  open: () => void;
}

/** The pages and the address of whoever runs the server, when they have given them. */
function useOperatorLinks(): { pages: OperatorLink[]; support: OperatorLink | null } {
  const { t } = useTranslation();
  const { privacyUrl, termsUrl, supportEmail } = useCapabilities() ?? {};
  const page = (url: string | null | undefined, label: string, icon: LucideIcon) =>
    url ? [{ label, icon, open: () => void WebBrowser.openBrowserAsync(url) }] : [];
  /** A device without a program for the mail still has to give the address. */
  const write = (address: string) =>
    Linking.openURL(`mailto:${address}`).catch(async () => {
      await Clipboard.setStringAsync(address);
      showToast(t('operator.copied', { address }));
    });
  return {
    pages: [
      ...page(privacyUrl, t('operator.privacy'), FileText),
      ...page(termsUrl, t('operator.terms'), Scale),
    ],
    support: supportEmail
      ? { label: t('operator.support'), icon: LifeBuoy, open: () => void write(supportEmail) }
      : null,
  };
}

/** Who to write to and what rules apply, as a group of rows. */
export function OperatorSection() {
  const { t } = useTranslation();
  const { pages, support } = useOperatorLinks();
  const links = support ? [support, ...pages] : pages;
  if (links.length === 0) return null;
  return (
    <Section title={t('operator.title')}>
      {links.map(({ label, icon, open }, index) => (
        <View key={label}>
          {index > 0 && <Divider />}
          <Row icon={icon} title={label} onPress={open} />
        </View>
      ))}
    </Section>
  );
}

/** The pages alone, under what they are about. */
export function OperatorPages() {
  const { pages } = useOperatorLinks();
  if (pages.length === 0) return null;
  return (
    <View style={styles.pages}>
      {pages.map(({ label, open }) => (
        <Button
          key={label}
          small
          kind="ghost"
          accessibilityRole="link"
          label={label}
          onPress={open}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pages: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' },
});
