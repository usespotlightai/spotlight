export type UnlessStopped<T> =
  | { readonly kind: 'done'; readonly value: T }
  | { readonly kind: 'left' };

/**
 * Waits for the work, but no longer than until the process is asked to stop. Work that is left runs on for as long as the process does, and nobody hears how it ends: only for work that is safe to cut off anywhere, and that is found and done again later.
 */
export const unlessStopped = async <T>(
  work: Promise<T>,
  stopping: AbortSignal | undefined,
): Promise<UnlessStopped<T>> => {
  const done = work.then((value) => ({ kind: 'done', value }) as const);

  if (!stopping) {
    return done;
  }

  let leave = (): void => {};
  const left = new Promise<UnlessStopped<T>>((resolve) => {
    leave = () => resolve({ kind: 'left' });
  });

  stopping.addEventListener('abort', leave, { once: true });

  if (stopping.aborted) {
    leave();
  }

  try {
    return await Promise.race([done, left]);
  } finally {
    stopping.removeEventListener('abort', leave);
  }
};
