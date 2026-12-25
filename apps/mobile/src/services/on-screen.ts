import { AppState } from 'react-native';

/** Resolves when the app is visible: at once, or when it comes back. */
export function onScreen(): Promise<void> {
  return new Promise((resolve) => {
    if (AppState.currentState !== 'background') return resolve();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      subscription.remove();
      resolve();
    });
  });
}

let questions = 0;
/**
 * True while the system asks something for the app, such as a permission or the code of the phone.
 * Android may hide the app meanwhile, but the user has not left.
 */
export const systemIsAsking = (): boolean => questions > 0;

/** Asks something with a window of the system, and answers when the app is visible again. */
export async function askSystem<T>(question: () => Promise<T>): Promise<T> {
  questions += 1;
  try {
    const answer = await question();
    await onScreen();
    return answer;
  } finally {
    questions -= 1;
  }
}
