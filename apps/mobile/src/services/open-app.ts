import { Linking } from 'react-native';

/** Hands an address to the app of the phone that knows it. False when there is none. */
export const openApp = (address: string): Promise<boolean> =>
  Linking.openURL(address).then(
    () => true,
    () => false,
  );
