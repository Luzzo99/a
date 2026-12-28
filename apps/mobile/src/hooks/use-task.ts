import type { ComputerTask, ComputerTaskEvent } from '@jarvis/types';
import { useCallback, useEffect, useState } from 'react';
import { followTask } from '@/services/computers';
import { onUserEvent } from '@/services/events';

/** What the server keeps too. */
const KEPT_OUTPUT = 60_000;

export interface FollowedTask {
  task: ComputerTask;
  /** What it has written so far. */
  output: string;
}

function after(known: FollowedTask | null, event: ComputerTaskEvent): FollowedTask | null {
  if (event.type === 'task') {
    return { task: event.task, output: event.output ?? known?.output ?? '' };
  }
  if (!known) return null;
  if (event.type === 'output') {
    return { ...known, output: (known.output + event.text).slice(-KEPT_OUTPUT) };
  }
  return { ...known, task: { ...known.task, status: 'running', step: event.step } };
}

/** A task on a computer, with what it writes while it writes it. */
export function useTask(id: string) {
  const [data, setData] = useState<FollowedTask | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [round, setRound] = useState(0);
  const refetch = useCallback(() => setRound((count) => count + 1), []);

  useEffect(() => {
    const leaving = new AbortController();
    const onEvent = (event: ComputerTaskEvent) => {
      setError(null);
      setData((known) => after(known, event));
    };
    followTask(id, onEvent, leaving.signal).catch((problem: unknown) => {
      if (!leaving.signal.aborted) setError(problem);
    });
    return () => leaving.abort();
  }, [id, round]);

  // Once it is over nobody follows it, but its changes can still be undone from elsewhere.
  useEffect(
    () =>
      onUserEvent((event) => {
        if (event.type !== 'computer.task' || event.task.id !== id) return;
        if (event.task.undone) refetch();
      }),
    [id, refetch],
  );
  return { data, error, isPending: data === null && error === null, refetch };
}
