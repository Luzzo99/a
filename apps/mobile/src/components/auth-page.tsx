import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { colors, fonts, space } from '@/theme';
import { useUnderCaret } from './form';
import { Nucleus } from './nucleus';
import { Text } from './text';

/** The pages seen before signing in: the nucleus, a title and a form. */
export function AuthPage({
  title,
  text,
  children,
  busy = false,
}: {
  title: string;
  text?: string;
  children: ReactNode;
  busy?: boolean;
}) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAwareScrollView
      bottomOffset={useUnderCaret()}
      keyboardShouldPersistTaps="handled"
      style={styles.page}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.xl },
      ]}
    >
      <View style={styles.brand}>
        <Nucleus size={200} mood={busy ? 'thinking' : 'idle'} />
        <Text style={styles.name}>JARVIS</Text>
      </View>
      <View style={styles.head}>
        <Text variant="title" align="center">
          {title}
        </Text>
        {text && (
          <Text variant="callout" tone="muted" align="center">
            {text}
          </Text>
        )}
      </View>
      {children}
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  content: {
    flexGrow: 1,
    justifyContent: 'center',
    width: '100%',
    maxWidth: 440,
    alignSelf: 'center',
    paddingHorizontal: space.xl,
    gap: space.lg,
  },
  brand: { alignItems: 'center' },
  name: {
    fontFamily: fonts.light,
    fontSize: 24,
    lineHeight: 30,
    letterSpacing: 10,
    marginRight: -10,
    marginTop: -space.sm,
    color: colors.text,
  },
  head: { gap: space.xs, marginBottom: space.xs },
});
