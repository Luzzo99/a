import type { AnswerReference } from '@jarvis/types';
import { useState } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { FilePlus } from '@/components/icons';
import { useTranslation } from '@/i18n';
import { saveAnswer } from '@/services/answers';
import { colors } from '@/theme';
import { IconButton } from './button';

export function SaveAnswer({
  kind,
  id,
  style,
}: AnswerReference & { style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  // A second touch would save it twice.
  const [saving, setSaving] = useState(false);
  return (
    <IconButton
      icon={FilePlus}
      size={17}
      color={colors.faint}
      label={t('documents.saveAnswer')}
      disabled={saving}
      onPress={() => {
        setSaving(true);
        void saveAnswer({ kind, id }).finally(() => setSaving(false));
      }}
      style={style}
    />
  );
}
