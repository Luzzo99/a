import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

const MINUTE = 60_000;

/** The time, read again at every minute that begins. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const read = () => {
      setNow(new Date());
      wait();
    };
    const wait = () => {
      timer = setTimeout(read, MINUTE - (Date.now() % MINUTE) + 50);
    };
    wait();
    // A phone in a pocket stops the timers.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      clearTimeout(timer);
      read();
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return now;
}
