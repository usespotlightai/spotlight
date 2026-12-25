import { completeShape } from '@/lib/complete-shape';
import { DATA_SHAPE } from '@/lib/query-cache';
import { askWorker } from '@/lib/service-worker';

const REACHED_WITHIN_MS = 5_000;
const ANSWERED_WITHIN_MS = 5_000;

const isServerReachable = async (): Promise<boolean> => {
  try {
    const { status } = await fetch('/index.html', {
      method: 'HEAD',
      cache: 'no-cache',
      signal: AbortSignal.timeout(REACHED_WITHIN_MS),
    });

    return status < 500;
  } catch {
    return false;
  }
};

// A new version cannot read the data that a version with another API saved. When it starts without a
// connection, the version before it opens again with that data.
export const returnToSavedVersion = async (
  target: { readonly location: Pick<Location, 'reload'> } = window,
): Promise<void> => {
  const shape = completeShape();

  if (shape === null || shape === DATA_SHAPE || (await isServerReachable())) {
    return;
  }

  const answer = await askWorker(
    { type: 'return-to-shape', shape },
    ANSWERED_WITHIN_MS,
  );

  if (answer === 'returned') {
    target.location.reload();
  }
};
