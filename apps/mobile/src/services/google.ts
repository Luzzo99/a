import { AppError } from '@jarvis/shared';
import { API, type Scope } from '@jarvis/types';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { t } from '@/i18n';
import { refresh } from './query';
import { api } from './session';

/** The answers already being completed: on Android the same one arrives here by two ways. */
const completions = new Map<string, Promise<boolean>>();

/** Uses the answer of Google. False when the user did not give the consent. */
export function completeGoogle(answer: {
  state?: string | null;
  code?: string | null;
  error?: string | null;
}): Promise<boolean> {
  const { state, code, error } = answer;
  if (!state || !code) {
    if (error === 'access_denied') return Promise.resolve(false);
    return Promise.reject(new AppError('integration_error', t('integrations.google.refused')));
  }
  let completion = completions.get(state);
  if (!completion) {
    completion = api.call(API.completeGoogle, { body: { state, code } }).then(() => {
      refresh(API.listIntegrations, API.listPermissions, API.listTools);
      return true;
    });
    completions.set(state, completion);
  }
  return completion;
}

/**
 * Google asks for the consent in the browser of the system, never inside the app. The answer
 * comes back here and is completed by the signed-in user: a link sent by somebody else cannot
 * attach their account to this profile.
 */
export async function connectGoogle(scopes: Scope[]): Promise<boolean> {
  const returnUrl = Linking.createURL('oauth/google');
  const { authorizeUrl } = await api.call(API.startGoogle, { body: { scopes, returnUrl } });
  const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, returnUrl);
  if (result.type !== 'success') return false;
  const params = new URL(result.url).searchParams;
  return completeGoogle({
    state: params.get('state'),
    code: params.get('code'),
    error: params.get('error'),
  });
}
