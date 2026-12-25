import type {
  IsolatedReply,
  IsolatedTask,
  IsolatedThread,
} from '../../../backend/src/core/isolated';

/** Takes the place of the threads of Node: a worker of the browser, thrown away after its task. */
export function startWorker(task: IsolatedTask): IsolatedThread {
  const worker = new Worker(new URL('isolated.js', import.meta.url), { type: 'module' });
  const reply = new Promise<IsolatedReply | null>((resolve) => {
    worker.addEventListener('message', ({ data }: MessageEvent<IsolatedReply | object>) => {
      // The reader of PDF files says hello too, to whoever started the worker it runs in.
      if ('ok' in data) resolve(data);
    });
    worker.addEventListener('error', () => resolve(null));
  });
  worker.postMessage(task);
  return { reply, end: async () => worker.terminate() };
}
