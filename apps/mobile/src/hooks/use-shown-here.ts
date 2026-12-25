import type { Notification } from '@jarvis/types';
import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';

type Shows = (notice: Pick<Notification, 'kind' | 'data'>) => boolean;

const inFront = new Set<Shows>();

/** Says which notices would only repeat what this page already shows, while it is in front. */
export function useShownHere(shows: Shows): void {
  useFocusEffect(
    useCallback(() => {
      inFront.add(shows);
      return () => inFront.delete(shows);
    }, [shows]),
  );
}

export const isShown: Shows = (notice) => [...inFront].some((shows) => shows(notice));
