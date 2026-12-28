import type { DeviceInfo } from '@jarvis/types';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

/** How this device appears in the list of the sessions. */
export function deviceInfo(): DeviceInfo {
  const browser = [Device.osName, 'browser'].filter(Boolean).join(' · ');
  const phone = Device.deviceName ?? Device.modelName ?? Platform.OS;
  return {
    name: (Platform.OS === 'web' ? browser : phone).slice(0, 80),
    platform: Platform.OS === 'ios' || Platform.OS === 'android' ? Platform.OS : 'web',
    ...(Constants.expoConfig?.version ? { appVersion: Constants.expoConfig.version } : {}),
  };
}

/** An iPhone or an iPad, also when it is only its browser. */
export function isApplePhone(): boolean {
  if (Platform.OS !== 'web') return Platform.OS === 'ios';
  const { userAgent, maxTouchPoints } = navigator;
  // An iPad says it is a Mac, but no Mac has a touch screen.
  return /iPhone|iPad/.test(userAgent) || (/Mac/.test(userAgent) && maxTouchPoints > 1);
}

export const deviceTimezone = (): string =>
  new Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Rome';
