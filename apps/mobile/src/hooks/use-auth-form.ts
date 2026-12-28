import { PASSWORD_MIN_LENGTH, EmailSchema } from '@jarvis/types';
import { useState } from 'react';
import { useTranslation } from '@/i18n';
import { describeError } from '@/services/errors';

/** Sends a form and keeps what the user has to know about it. */
export function useAuthForm() {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [checked, setChecked] = useState(false);
  return {
    busy,
    error,
    /** Problems of the single fields appear only after the first attempt. */
    emailError: (email: string) =>
      checked && !EmailSchema.safeParse(email).success ? t('auth.emailInvalid') : null,
    passwordError: (password: string) =>
      checked && password.length < PASSWORD_MIN_LENGTH
        ? t('auth.passwordShort', { count: PASSWORD_MIN_LENGTH })
        : null,
    /** One that exists already is not judged: it only has to be there. */
    passwordMissing: (password: string) =>
      checked && !password ? t('auth.passwordMissing') : null,
    nameError: (name: string) => (checked && !name.trim() ? t('auth.nameMissing') : null),
    clear: () => setError(null),
    async submit(valid: boolean, send: () => Promise<void>): Promise<void> {
      setChecked(true);
      setError(null);
      if (!valid || busy) return;
      setBusy(true);
      try {
        await send();
      } catch (failure) {
        setError(describeError(failure));
      } finally {
        setBusy(false);
      }
    },
  };
}
