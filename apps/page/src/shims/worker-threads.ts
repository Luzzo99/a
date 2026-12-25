/** The task is put here before the code that reads it is loaded: see `isolated-entry.ts`. */
export const workerData: unknown = (globalThis as { isolatedTask?: unknown }).isolatedTask;

export const parentPort = { postMessage: (message: unknown) => self.postMessage(message) };

/** The threads that the server starts are workers of the browser: see `isolated.ts`. */
export { default as Worker } from './unavailable';
