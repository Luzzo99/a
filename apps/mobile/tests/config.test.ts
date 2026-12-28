import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Platform } from 'react-native';

interface NativeConfig {
  ios: { entitlements: Record<string, unknown>; infoPlist: Record<string, unknown> };
  _internal: {
    modResults: {
      android: {
        manifest: { manifest: { 'uses-permission': { $: Record<string, string> }[] } };
      };
    };
  };
}

/** What the app built with these variables declares to Apple and to Google. */
const declared = (variables: Record<string, string> = {}) =>
  JSON.parse(
    execFileSync(
      process.execPath,
      [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'],
      {
        cwd: join(__dirname, '..'),
        env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', ...variables },
        encoding: 'utf8',
      },
    ),
  ) as NativeConfig;

const forApple = Platform.OS === 'ios' ? it : it.skip;
const forGoogle = Platform.OS === 'android' ? it : it.skip;

forApple('receives push notifications, unless a free Apple account has to sign the app', () => {
  const { entitlements, infoPlist } = declared({ APPLE_FREE_ACCOUNT: '' }).ios;
  expect(entitlements).toHaveProperty('aps-environment');
  // Three libraries write these texts: the last one must not say something else.
  expect(infoPlist).toMatchObject({
    NSCameraUsageDescription: expect.stringContaining('quando scatti una foto'),
    NSMicrophoneUsageDescription: expect.stringContaining('quando parli con lui'),
    NSPhotoLibraryUsageDescription: expect.stringContaining('le foto che scegli'),
  });
  // Apple refuses to sign for free an app that asks for anything here.
  expect(declared({ APPLE_FREE_ACCOUNT: '1' }).ios.entitlements).toEqual({});
});

forGoogle('asks for the camera and the microphone, never for all the files of the phone', () => {
  const { manifest } = declared()._internal.modResults.android.manifest;
  const asked = manifest['uses-permission']
    .filter(({ $ }) => $['tools:node'] !== 'remove')
    .map(({ $ }) => $['android:name']?.replace('android.permission.', '') ?? '');
  expect(asked).toEqual(expect.arrayContaining(['CAMERA', 'RECORD_AUDIO']));
  expect(asked.filter((name) => /STORAGE|MEDIA_|ALERT_WINDOW/.test(name))).toEqual([]);
});
