import * as Clipboard from 'expo-clipboard';
import { Copy } from '@/components/icons';
import { useRef } from 'react';
import {
  Platform,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type ScrollViewInstance,
} from 'react-native';
import { useTranslation } from '@/i18n';
import { showToast } from '@/stores/feedback';
import { colors, radius, space } from '@/theme';
import { IconButton } from './button';
import { Text } from './text';

export const mono = Platform.select({ ios: 'Menlo', default: 'monospace' });

function CopyText({ text }: { text: string }) {
  const { t } = useTranslation();
  return (
    <IconButton
      icon={Copy}
      size={16}
      color={colors.muted}
      label={t('common.copy')}
      style={styles.copy}
      onPress={() => {
        void Clipboard.setStringAsync(text);
        showToast(t('common.copied'));
      }}
    />
  );
}

/** A text to be taken as it is. Its lines scroll sideways or, with `wrap`, are all in sight. */
export function Code({ text, wrap = false }: { text: string; wrap?: boolean }) {
  const words = (
    <Text selectable style={styles.text}>
      {text}
    </Text>
  );
  return (
    <View style={styles.block}>
      {wrap ? (
        <View style={styles.content}>{words}</View>
      ) : (
        <ScrollView horizontal contentContainerStyle={styles.content}>
          {words}
        </ScrollView>
      )}
      <CopyText text={text} />
    </View>
  );
}

/** Enough to read back: a phone takes long to draw more than this. */
const SHOWN = 20_000;
const NEAR_THE_END = 40;

/** What a program writes, with the last lines in sight unless somebody is reading those before. */
export function Output({ text, label }: { text: string; label: string }) {
  const view = useRef<ScrollViewInstance>(null);
  const follows = useRef(true);
  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
    follows.current =
      contentOffset.y + layoutMeasurement.height >= contentSize.height - NEAR_THE_END;
  };
  return (
    <View style={styles.block}>
      <ScrollView
        ref={view}
        nestedScrollEnabled
        style={styles.output}
        contentContainerStyle={styles.content}
        scrollEventThrottle={100}
        onScroll={onScroll}
        onContentSizeChange={() => {
          if (follows.current) view.current?.scrollToEnd({ animated: false });
        }}
        role="log"
        aria-label={label}
        tabIndex={0}
      >
        <Text selectable style={styles.text}>
          {text.trimEnd().slice(-SHOWN)}
        </Text>
      </ScrollView>
      <CopyText text={text} />
    </View>
  );
}

const styles = StyleSheet.create({
  block: {
    borderRadius: radius.sm,
    backgroundColor: '#080E1B',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.line,
  },
  content: { padding: space.md, paddingRight: 48 },
  output: { maxHeight: 320 },
  text: { fontFamily: mono, fontSize: 13.5, lineHeight: 20, color: '#CFE3FF' },
  copy: { position: 'absolute', top: 0, right: 0 },
});
