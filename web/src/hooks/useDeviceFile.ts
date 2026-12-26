import { useSyncExternalStore } from 'react';

import { deviceFile, watchDeviceFiles } from '@/lib/device-files';

export function useDeviceFile(id: string | null): File | null {
  return useSyncExternalStore(watchDeviceFiles, () =>
    id === null ? null : deviceFile(id),
  );
}
