/** Does one task, like the threads of the server. The task is the first message it receives. */
self.addEventListener(
  'message',
  ({ data }: MessageEvent<unknown>) => {
    Object.assign(globalThis, { isolatedTask: data });
    void import('../../../backend/src/core/isolated-worker');
  },
  { once: true },
);
