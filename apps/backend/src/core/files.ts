import { rename, rm } from 'node:fs/promises';
import { retry } from '@jarvis/shared';

/** On Windows an antivirus that is reading a file keeps everybody else away for a moment. */
const PATIENCE = { attempts: 8 };
/** It takes longer when the file is big. */
export const FOR_BIG_FILES = { attempts: 20 };

function patiently<T>(task: () => Promise<T>, { attempts }: { attempts: number }): Promise<T> {
  return retry(task, {
    attempts,
    baseDelayMs: 100,
    maxDelayMs: 2_000,
    shouldRetry: (error) =>
      ['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes((error as { code?: string }).code ?? ''),
  });
}

export const move = (from: string, to: string, patience = PATIENCE): Promise<void> =>
  patiently(() => rename(from, to), patience);

/** A file or a whole folder, if it is there. */
export const remove = (path: string, patience = PATIENCE): Promise<void> =>
  patiently(() => rm(path, { recursive: true, force: true }), patience);
