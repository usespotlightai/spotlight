import { useState } from 'react';

/** Whether what has this id was loaded once, so loading more of it hides nothing. */
export function useOnceLoaded(
  id: string | undefined,
  loading: boolean,
): boolean {
  const [loadedId, setLoadedId] = useState<string>();

  if (id !== undefined && !loading && loadedId !== id) {
    setLoadedId(id);
  }

  return id !== undefined && (loadedId === id || !loading);
}
