import AsyncStorage from '@react-native-async-storage/async-storage';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

const KEY = 'server-url';
const DEFAULT_PORT = 3000;

/** Set for store builds, where every user has the same server. */
const BUILT_IN = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') || null;

/** During development the server runs on the computer that serves the app. */
function guess(): string {
  if (Platform.OS === 'web' && !__DEV__) return window.location.origin;
  const host = Constants.expoConfig?.hostUri?.split(':')[0];
  return `http://${host || 'localhost'}:${DEFAULT_PORT}`;
}

let current: string | null = null;

export const server = {
  /** False when the address is fixed: the app then hides the setting. */
  editable: !BUILT_IN && Platform.OS !== 'web',

  get url(): string {
    return BUILT_IN ?? current ?? guess();
  },

  async load(): Promise<void> {
    if (this.editable) current = await AsyncStorage.getItem(KEY);
  },

  async save(url: string): Promise<void> {
    current = url;
    await AsyncStorage.setItem(KEY, url);
  },
};

const PRIVATE_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|[\w-]+\.local|[\w-]+)$/;

/** Cleans what the user typed. Null when the password would travel in clear on the Internet. */
export function parseServerUrl(input: string): string | null {
  const text = input.trim().replace(/\/+$/, '');
  const local = PRIVATE_HOST.test(text.replace(/^https?:\/\//i, '').split(/[:/]/)[0] ?? '');
  try {
    const url = new URL(
      /^https?:\/\//i.test(text) ? text : `${local ? 'http' : 'https'}://${text}`,
    );
    if (url.protocol === 'http:' && !local) return null;
    return url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin;
  } catch {
    return null;
  }
}
