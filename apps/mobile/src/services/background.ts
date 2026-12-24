import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { syncReminders } from './reminders';
import { server } from './server';
import { onSessionEnd, restoreSession, useSession } from './session';

const TASK = 'jarvis-refresh';
/** A minimum: the system decides when, usually while the phone is charging. */
const EVERY_MINUTES = 6 * 60;

TaskManager.defineTask(TASK, async () => {
  try {
    if (useSession.getState().status === 'loading') {
      await server.load();
      await restoreSession();
    }
    if (useSession.getState().status === 'signedIn') await syncReminders();
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

/** Keeps the reminders of this phone up to date even when the app is not opened for days. */
export async function startBackgroundRefresh(): Promise<void> {
  const status = await BackgroundTask.getStatusAsync();
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) return;
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: EVERY_MINUTES });
}

onSessionEnd(() => {
  void BackgroundTask.unregisterTaskAsync(TASK).catch(() => undefined);
});
