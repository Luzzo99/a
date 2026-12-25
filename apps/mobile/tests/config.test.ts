import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { Platform } from 'react-native';

/** What the app built with these variables asks Apple for. */
function entitlements(variables: Record<string, string>): Record<string, unknown> {
  const answer = execFileSync(
    process.execPath,
    [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'],
    {
      cwd: join(__dirname, '..'),
      env: { ...process.env, CI: '1', EXPO_NO_TELEMETRY: '1', ...variables },
      encoding: 'utf8',
    },
  );
  const { ios } = JSON.parse(answer) as { ios: { entitlements: Record<string, unknown> } };
  return ios.entitlements;
}

const forApple = Platform.OS === 'ios' ? it : it.skip;

forApple('receives push notifications, unless a free Apple account has to sign the app', () => {
  expect(entitlements({ APPLE_FREE_ACCOUNT: '' })).toHaveProperty('aps-environment');
  // Apple refuses to sign for free an app that asks for anything here.
  expect(entitlements({ APPLE_FREE_ACCOUNT: '1' })).toEqual({});
});
