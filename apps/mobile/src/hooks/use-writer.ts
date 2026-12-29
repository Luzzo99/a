import { useEffect, useRef, useState } from 'react';
import { newSpeaker } from '@/services/voice/floor';

/** No keyboard says that a dictation is over: it is so long after the last words. */
const PAUSE_MS = 4_000;

/**
 * Who writes `text` in a field may be dictating it with the microphone of the keyboard: JARVIS must not talk
 * over them. The function it returns is for when they touch the field: the first word comes some time later.
 */
export function useWriter(text: string | undefined): () => void {
  const [isWriting] = useState(newSpeaker);
  const last = useRef(text);
  useEffect(() => {
    if (text === last.current) return;
    last.current = text;
    // What was there has left: they have finished.
    isWriting(!!text, PAUSE_MS);
  }, [isWriting, text]);
  useEffect(() => () => isWriting(false), [isWriting]);
  return () => isWriting(true, PAUSE_MS);
}
