'use client';
import { useEffect, useSyncExternalStore } from 'react';

/** The "needs a quick look" count for the Activity badge. Only the dashboard
 * overview loads it, so it publishes the number while mounted; other pages
 * show no badge rather than adding a query to every page. */
let count = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(listener => listener());

export function useNeedsLookCount() {
  return useSyncExternalStore(
    listener => { listeners.add(listener); return () => listeners.delete(listener); },
    () => count,
    () => 0,
  );
}

export function usePublishNeedsLookCount(value: number) {
  useEffect(() => {
    count = value; emit();
    return () => { count = 0; emit(); };
  }, [value]);
}
