import { useSyncExternalStore } from 'react';

const watch = (watcher: () => void) => {
  window.addEventListener('online', watcher);
  window.addEventListener('offline', watcher);

  return () => {
    window.removeEventListener('online', watcher);
    window.removeEventListener('offline', watcher);
  };
};

const isOnline = () => navigator.onLine;

export function useOnline(): boolean {
  return useSyncExternalStore(watch, isOnline, () => true);
}
