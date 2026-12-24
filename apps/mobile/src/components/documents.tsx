import type { Document } from '@jarvis/types';
import { useRouter } from 'expo-router';
import { CircleAlert, FileText } from '@/components/icons';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useTranslation } from '@/i18n';
import { formatAgo, formatSize } from '@/i18n/format';
import { uploadDocument } from '@/services/documents';
import { showError, showToast } from '@/stores/feedback';
import { colors } from '@/theme';
import { Divider, Row, Section } from './surface';

/** Chooses a file and sends it, with the state of the button that does it. */
export function useUpload(projectId: string | null) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const upload = async () => {
    setBusy(true);
    try {
      if (await uploadDocument(projectId)) showToast(t('documents.uploaded'));
    } catch (error) {
      showError(error);
    } finally {
      setBusy(false);
    }
  };
  return { busy, upload: () => void upload() };
}

export function DocumentRows({ items }: { items: Document[] }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <Section>
      {items.map((item, index) => (
        <View key={item.id}>
          {index > 0 && <Divider />}
          <Row
            icon={item.status === 'failed' ? CircleAlert : FileText}
            title={item.name}
            subtitle={
              item.status === 'ready'
                ? `${formatSize(item.size)} · ${formatAgo(item.createdAt)}`
                : t(`documents.status.${item.status}`)
            }
            {...(item.status === 'processing'
              ? { trailing: <ActivityIndicator color={colors.cyan} /> }
              : {})}
            onPress={() => router.push({ pathname: '/documents/[id]', params: { id: item.id } })}
          />
        </View>
      ))}
    </Section>
  );
}
