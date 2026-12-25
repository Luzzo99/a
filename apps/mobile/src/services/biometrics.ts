import * as LocalAuthentication from 'expo-local-authentication';
import { Platform } from 'react-native';
import { t } from '@/i18n';
import { askSystem } from './on-screen';

/** False on the web and on phones without a code, a finger or a face registered. */
export async function canConfirmIdentity(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  return level !== LocalAuthentication.SecurityLevel.NONE;
}

/** Asks for the face, the finger or the code of the phone. */
export async function confirmIdentity(): Promise<boolean> {
  // In the browser this protection does not exist: the setting says so.
  if (Platform.OS === 'web') return true;
  const { success } = await askSystem(() =>
    LocalAuthentication.authenticateAsync({
      promptMessage: t('approvals.biometric'),
      cancelLabel: t('common.cancel'),
    }),
  );
  return success;
}
