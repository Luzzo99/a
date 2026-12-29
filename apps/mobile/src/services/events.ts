import { API, type UserEvent } from '@jarvis/types';
import { AppState } from 'react-native';
import { showError } from '@/stores/feedback';
import { systemIsAsking } from './on-screen';
import { AGENDA, queryClient, refresh } from './query';
import { api } from './session';
import { onOwnModelChanged } from './voice/own-models';

const FIRST_RETRY_MS = 1_000;
const LAST_RETRY_MS = 30_000;
/** The server speaks as soon as a channel opens. */
const FIRST_SIGN_MS = 10_000;

const listeners = new Set<(event: UserEvent) => void>();
/** Each part of the app reacts to the events it knows. */
export function onUserEvent(listener: (event: UserEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const returns = new Set<() => void>();
/** Runs at each new connection: nobody repeats what happened while there was none. */
export function onReconnect(listener: () => void): void {
  returns.add(listener);
}

let held = false;
/**
 * True where something on the way delivers an answer only once it is complete, as some proxies do.
 * A stream says nothing there, so the app asks for how things are, again and again.
 */
export const streamsHeld = (): boolean => held;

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
    if (opened) {
      // Where streams are held back, nobody will say that this one is listening.
      if (held) void queryClient.invalidateQueries();
      returns.forEach((listener) => listener());
    }
    opened = true;
    const startedAt = Date.now();
    let silent = false;
    const impatience = setTimeout(() => {
      silent = true;
      attempt.abort();
    }, FIRST_SIGN_MS);
    const onOpen = () => {
      clearTimeout(impatience);
      held = false;
    };
    await api
      .stream(
        API.watchEvents,
        (event) => listeners.forEach((listener) => listener(event)),
        undefined,
        { signal: attempt.signal, onOpen },
      )
      .catch(() => undefined);
    clearTimeout(impatience);
    if (connection === attempt) connection = null;
    if (stopped || (attempt.signal.aborted && !silent)) return;
    if (silent) held = true;
    retryMs = silent || Date.now() - startedAt > LAST_RETRY_MS ? FIRST_RETRY_MS : retryMs;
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
    } else if (state === 'background' && !systemIsAsking()) {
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

/**
 * JARVIS can change anything while it works, and what it was asking goes away with it: what is on the
 * screen is read again.
 */
export const refreshAfterWork = () =>
  refresh(
    API.getDashboard,
    API.listActivities,
    API.listApprovals,
    API.listAutomations,
    API.listDocuments,
    API.listMemories,
    API.listProjects,
    API.listSearches,
    API.listSuggestions,
    API.listTodos,
    API.listTransactions,
    API.getFinanceSummary,
    API.listNotes,
    API.getNote,
    API.getAppointment,
    ...AGENDA,
  );

// Lists and details follow what happens on the server.
onUserEvent((event) => {
  switch (event.type) {
    case 'connected':
      void queryClient.invalidateQueries();
      break;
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
      if (event.status === 'running') refresh(API.getDashboard);
      else refreshAfterWork();
      break;
    case 'message.created':
      refresh(API.listConversations, API.getDashboard);
      break;
    case 'conversation.updated':
      refresh(API.listConversations, API.getConversation, API.listMemories, API.getDashboard);
      break;
    case 'notification.created':
      refresh(API.listNotifications, API.getDashboard);
      // A reminder that has rung is no longer waiting.
      if (event.notification.data.automationId) refresh(API.listAutomations, ...AGENDA);
      break;
    case 'document.updated':
      refresh(API.listDocuments);
      break;
    case 'computer.updated':
      refresh(API.listComputers, API.listComputerTasks, API.listIntegrations, API.listTools);
      break;
    case 'siri.updated':
      refresh(API.getSiri, API.getSecurity);
      break;
    case 'computer.task':
      refresh(API.listComputerTasks, API.getDashboard);
      if (event.task.finishedAt) refresh(API.listActivities);
      break;
    case 'lock.changed':
      refresh(API.getSecurity);
      refreshAfterWork();
      break;
    case 'voice.changed':
      void onOwnModelChanged(event.model).catch(showError);
      break;
    case 'device.command':
      break;
  }
});
