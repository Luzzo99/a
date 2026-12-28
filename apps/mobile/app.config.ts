import type { ExpoConfig } from 'expo/config';
import { withEntitlementsPlist, type ConfigPlugin } from 'expo/config-plugins';
import { version } from './package.json';

/** `development` can be installed next to the store version, because its identifier differs. */
const production = process.env.APP_VARIANT === 'production';
const identifier = `${process.env.APP_IDENTIFIER ?? 'app.jarvisultimate'}${production ? '' : '.dev'}`;
const projectId = process.env.EAS_PROJECT_ID;

const microphonePermission = 'JARVIS usa il microfono quando parli con lui o detti un messaggio.';
const cameraPermission = 'JARVIS usa la fotocamera solo quando scatti una foto da inviargli.';

const config: ExpoConfig = {
  name: production ? 'JARVIS' : 'JARVIS Dev',
  slug: 'jarvis-ultimate',
  scheme: 'jarvis',
  version,
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  backgroundColor: '#03060C',
  icon: './assets/icon.png',
  runtimeVersion: { policy: 'fingerprint' },
  ...(projectId
    ? { updates: { url: `https://u.expo.dev/${projectId}` }, extra: { eas: { projectId } } }
    : {}),
  ios: {
    bundleIdentifier: identifier,
    supportsTablet: true,
    config: { usesNonExemptEncryption: false },
    infoPlist: {
      // A server at home answers on the local network, without a public certificate.
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      NSLocalNetworkUsageDescription:
        'JARVIS usa la rete locale solo se il tuo server si trova in casa.',
    },
  },
  android: {
    package: identifier,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-foreground.png',
      monochromeImage: './assets/adaptive-monochrome.png',
      backgroundColor: '#03060C',
    },
    // Everything lives on the server: there is nothing to copy to the cloud of the phone.
    allowBackup: false,
    permissions: [
      // Reminders that ring at the exact minute. The user can refuse it.
      'android.permission.SCHEDULE_EXACT_ALARM',
      // Wireless earphones during a call.
      'android.permission.BLUETOOTH_CONNECT',
    ],
    // Asked for by libraries, never used by the app.
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.WRITE_CONTACTS',
    ],
    // Push notifications on Android need the file of your own Firebase project.
    ...(process.env.GOOGLE_SERVICES_JSON
      ? { googleServicesFile: process.env.GOOGLE_SERVICES_JSON }
      : {}),
  },
  web: { bundler: 'metro', output: 'single', favicon: './assets/favicon.png' },
  plugins: [
    'expo-router',
    'expo-localization',
    'expo-background-task',
    'expo-secure-store',
    ['expo-build-properties', { android: { usesCleartextTraffic: !production } }],
    [
      'expo-splash-screen',
      { image: './assets/splash.png', imageWidth: 180, backgroundColor: '#03060C' },
    ],
    [
      'expo-notifications',
      { icon: './assets/notification.png', color: '#4FE3FF', defaultChannel: 'default' },
    ],
    [
      'expo-audio',
      {
        microphonePermission,
        // Voices are heard only while the app is on the screen.
        enableBackgroundPlayback: false,
      },
    ],
    ['@config-plugins/react-native-webrtc', { microphonePermission, cameraPermission }],
    [
      'expo-image-picker',
      {
        microphonePermission,
        cameraPermission,
        photosPermission: 'JARVIS riceve soltanto le foto che scegli.',
      },
    ],
    [
      'expo-calendar',
      {
        calendarPermission: 'JARVIS legge e crea eventi nel calendario solo quando glielo chiedi.',
        remindersPermission: false,
      },
    ],
    [
      'expo-contacts',
      { contactsPermission: 'JARVIS cerca nella rubrica solo quando glielo chiedi.' },
    ],
    [
      'expo-local-authentication',
      { faceIDPermission: 'JARVIS usa Face ID per confermare le azioni che approvi.' },
    ],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

/** Without push notifications the phone rings by itself for the reminders. */
const withoutPush: ConfigPlugin = (app) =>
  withEntitlementsPlist(app, (file) => {
    delete file.modResults['aps-environment'];
    return file;
  });

// A free Apple account cannot sign an app that receives push notifications.
export default process.env.APPLE_FREE_ACCOUNT ? withoutPush(config) : config;
