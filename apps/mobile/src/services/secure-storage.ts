import * as SecureStore from 'expo-secure-store';

const options: SecureStore.SecureStoreOptions = {
  // Readable by the background task when the phone is locked, never copied to another device.
  keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
};

/** Keychain on iOS, Keystore on Android. */
export const secureStorage = {
  get: (key: string) => SecureStore.getItemAsync(key, options),
  set: (key: string, value: string) => SecureStore.setItemAsync(key, value, options),
  remove: (key: string) => SecureStore.deleteItemAsync(key, options),
};
