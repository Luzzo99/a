import { isAppError, type AppError } from '@jarvis/shared';

/** Waits for a promise that must fail with an error of the application. */
export async function failure(promise: Promise<unknown>): Promise<AppError> {
  const outcome = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  if (isAppError(outcome)) return outcome;
  if (outcome === null) throw new Error('It was expected to fail');
  throw outcome as Error;
}

export async function codeOf(promise: Promise<unknown>): Promise<string> {
  return (await failure(promise)).code;
}

/** Repeats a check until it passes. For what happens a moment later. */
export async function eventually(check: () => unknown, timeoutMs = 5_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await check();
      return;
    } catch (error) {
      if (Date.now() > deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }
}
