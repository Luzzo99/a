/** Safari has it only since version 17.4. */
function any(signals: Iterable<AbortSignal>): AbortSignal {
  const controller = new AbortController();
  for (const signal of signals) {
    const abort = () => controller.abort(signal.reason);
    if (signal.aborted) abort();
    else signal.addEventListener('abort', abort, { once: true, signal: controller.signal });
  }
  return controller.signal;
}

if (!('any' in AbortSignal)) Object.assign(AbortSignal, { any });

/** For Node a timer is an object, and this says that nobody has to wait for it. */
Object.defineProperty(Number.prototype, 'unref', { value: () => undefined });

export {};
