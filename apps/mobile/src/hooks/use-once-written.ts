import { useEffect, useEffectEvent, useState } from 'react';
import type { Dictation } from './use-dictation';

/**
 * For what uses a text that may be still being dictated. The function it returns does it at once or, if what
 * was said last is still to be written, when it has been. If it cannot be understood, nothing is done.
 */
export function useOnceWritten({ finish }: Dictation, act: () => void): () => void {
  /** How many times what was waited for has come. */
  const [times, setTimes] = useState(0);
  const onWritten = useEffectEvent(act);
  useEffect(() => {
    if (times > 0) onWritten();
  }, [times]);
  return () => {
    if (!finish(() => setTimes((before) => before + 1))) act();
  };
}
