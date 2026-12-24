import { API, type UserEvent } from '@jarvis/types';
import { AppState } from 'react-native';
import { queryClient, refresh } from './query';
import { api } from './session';

const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;

const listeners = new Set<(event: UserEvent) => void>();
/** Each part of the app reacts to the events it knows. */
export function onUserEvent(listener: (event: UserEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/**
 * Keeps the channel of the user open while the app is visible. The server closes it when the
 * access token expires, so ending is normal and it is opened again with a new one.
 */
export function followUserEvents(): () => void {
  let stopped = false;
  let connection: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryMs = FIRST_RETRY_MS;
  let opened = false;

  const connect = async () => {
    clearTimeout(timer);
    if (stopped || connection || AppState.currentState === 'background') return;
    const attempt = new AbortController();
    connection = attempt;
    // What happened while nobody was listening is not repeated.
    if (opened) void queryClient.invalidateQueries();
    opened = true;
    const startedAt = Date.now();
    await api
      .stream(
        API.watchEvents,
        (event) => listeners.forEach((listener) => listener(event)),
        undefined,
        { signal: attempt.signal },
      )
      .catch(() => undefined);
    if (connection === attempt) connection = null;
    if (stopped || attempt.signal.aborted) return;
    retryMs = Date.now() - startedAt > LAST_RETRY_MS ? FIRST_RETRY_MS : retryMs;
    timer = setTimeout(() => void connect(), retryMs);
    retryMs = Math.min(retryMs * 2, LAST_RETRY_MS);
  };
  const disconnect = () => {
    clearTimeout(timer);
    connection?.abort();
    connection = null;
  };

  const subscription = AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      retryMs = FIRST_RETRY_MS;
      void connect();
    } else if (state === 'background') {
      disconnect();
    }
  });
  void connect();
  return () => {
    stopped = true;
    subscription.remove();
    disconnect();
  };
}

/** JARVIS can change anything while it works: what is on the screen is read again. */
export const refreshAfterWork = () =>
  refresh(
    API.getDashboard,
    API.listAutomations,
    API.listDocuments,
    API.listMemories,
    API.listProjects,
    API.listTodos,
    API.listTransactions,
    API.getFinanceSummary,
  );

// Lists and details follow what happens on the server.
onUserEvent((event) => {
  switch (event.type) {
    case 'approval.created':
    case 'approval.resolved':
      refresh(API.listApprovals, API.getDashboard, API.getGoal, API.listPermissions);
      break;
    case 'goal.updated':
      refresh(API.listGoals, API.getGoal);
      refreshAfterWork();
      break;
    case 'run.updated':
      refresh(API.listConversations);
      if (event.status !== 'running') refreshAfterWork();
      break;
    case 'message.created':
      refresh(API.listConversations, API.getDashboard);
      break;
    case 'notification.created':
      refresh(API.listNotifications, API.getDashboard);
      break;
    case 'document.updated':
      refresh(API.listDocuments);
      break;
    case 'device.command':
      break;
  }
});
