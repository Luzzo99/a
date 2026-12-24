import { Sora_300Light } from '@expo-google-fonts/sora/300Light';
import { Sora_400Regular } from '@expo-google-fonts/sora/400Regular';
import { Sora_600SemiBold } from '@expo-google-fonts/sora/600SemiBold';
import NetInfo from '@react-native-community/netinfo';
import { QueryClientProvider, focusManager, onlineManager } from '@tanstack/react-query';
import { DarkTheme, Stack, ThemeProvider, type ErrorBoundaryProps } from 'expo-router';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, Platform, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Button } from '@/components/button';
import { DialogHost, Empty, ToastHost } from '@/components/feedback';
import { SignedIn } from '@/components/signed-in';
import { i18n, t } from '@/i18n';
import { queryClient } from '@/services/query';
import { server } from '@/services/server';
import { restoreSession, useSession } from '@/services/session';
import { colors } from '@/theme';
import { TriangleAlert } from '@/components/icons';

void SplashScreen.preventAutoHideAsync();

/** Screens that need an account. A screen missing from this list would be open to everybody. */
export const PRIVATE_SCREENS = [
  '(tabs)',
  'agents/[id]',
  'agents/index',
  'approvals/index',
  'automations/[id]',
  'chat/[id]',
  'documents/[id]',
  'documents/index',
  'finance/index',
  'finance/new',
  'goals/[id]',
  'memory/[id]',
  'memory/index',
  'notifications/index',
  'oauth/google',
  'profile/index',
  'projects/[id]',
  'projects/index',
  'settings/audit',
  'settings/autonomy',
  'settings/dashboard',
  'settings/integrations/[provider]',
  'settings/integrations/index',
  'settings/notifications',
  'settings/password',
  'settings/privacy',
  'settings/security',
  'settings/tools',
  'settings/voice',
  'todos/[id]',
] as const;

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: colors.background, primary: colors.cyan },
};

// The state of the connection is enough: this would also keep asking a page of Google.
NetInfo.configure({ reachabilityShouldRun: () => false });
onlineManager.setEventListener((setOnline) =>
  NetInfo.addEventListener(({ isConnected }) => setOnline(isConnected !== false)),
);

export default function RootLayout() {
  const [fontsLoaded, fontsFailed] = useFonts({ Sora_300Light, Sora_400Regular, Sora_600SemiBold });
  const [started, setStarted] = useState(false);
  const { status, user } = useSession();

  useEffect(() => {
    void server
      .load()
      .catch(() => undefined)
      .then(restoreSession)
      .finally(() => setStarted(true));
    const subscription = AppState.addEventListener('change', (state) => {
      if (Platform.OS !== 'web') focusManager.setFocused(state === 'active');
    });
    return () => subscription.remove();
  }, []);

  useEffect(() => {
    if (user && user.locale !== i18n.language) void i18n.changeLanguage(user.locale);
  }, [user]);

  const ready = started && (fontsLoaded || fontsFailed != null);
  useEffect(() => {
    if (ready) SplashScreen.hide();
  }, [ready]);
  if (!ready) return null;

  const signedIn = status === 'signedIn';
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: colors.background }}>
      <SafeAreaProvider>
        <KeyboardProvider>
          <QueryClientProvider client={queryClient}>
            <ThemeProvider value={theme}>
              <StatusBar style="light" />
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: colors.background },
                }}
              >
                <Stack.Protected guard={signedIn}>
                  {PRIVATE_SCREENS.map((name) => (
                    <Stack.Screen key={name} name={name} />
                  ))}
                  <Stack.Screen
                    name="voice/index"
                    options={{ presentation: 'fullScreenModal', animation: 'fade' }}
                  />
                </Stack.Protected>
                <Stack.Protected guard={!signedIn}>
                  <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
                </Stack.Protected>
                <Stack.Screen name="reset-password" />
              </Stack>
              {signedIn && <SignedIn />}
              <ToastHost />
              <DialogHost />
            </ThemeProvider>
          </QueryClientProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export function ErrorBoundary({ retry }: ErrorBoundaryProps) {
  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <Empty
        icon={TriangleAlert}
        title={t('errors.screen')}
        text={t('errors.unknown')}
        action={<Button label={t('common.retry')} onPress={() => void retry()} />}
      />
    </View>
  );
}
