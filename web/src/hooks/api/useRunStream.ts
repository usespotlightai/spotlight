import { useEffect, useEffectEvent, useReducer } from 'react';

import { nonEmpty } from '@/lib/non-empty';
import type { Progress } from '@/lib/run';
import {
  phaseOf,
  retryDelayOf,
  runStreamMachine,
  streamingOf,
  streamOf,
} from '@/lib/run-stream-machine';

const EVERY_MS = 500;

export function useRunStream(
  runId: string | undefined,
  open: boolean,
  progress: Progress | null,
  onBump: () => void,
): void {
  const bump = useEffectEvent(onBump);
  const watched = runId ?? '';
  const phase = phaseOf(progress);
  const [kept, dispatch] = useReducer(
    runStreamMachine,
    { runId: watched, phase },
    streamingOf,
  );
  const stream = streamOf(kept, { runId: watched, phase });
  const streaming = stream.state === 'streaming';
  const retry = stream.state === 'gone' ? null : stream.retry;
  const delayMs =
    stream.state === 'waiting' ? retryDelayOf(stream.failures) : null;

  useEffect(() => {
    if (open) {
      dispatch({ type: 'watched', runId: watched, phase });
    }
  }, [open, watched, phase]);

  useEffect(() => {
    if (delayMs === null) {
      return;
    }

    const due = setTimeout(
      () => dispatch({ type: 'due', runId: watched, phase }),
      delayMs,
    );

    return () => clearTimeout(due);
  }, [delayMs, retry, watched, phase]);

  useEffect(() => {
    if (!nonEmpty(runId) || !open || !streaming) {
      return;
    }

    const source = new EventSource(
      `/api/runs/${encodeURIComponent(runId)}/stream`,
      {
        withCredentials: true,
      },
    );

    let pending = false;
    let heard = false;
    let ticker: ReturnType<typeof setInterval> | undefined;

    const flush = () => {
      pending = false;
      bump();
    };

    source.onmessage = () => {
      if (!heard) {
        heard = true;
        dispatch({ type: 'heard', runId, phase });
      }
      pending = true;

      if (ticker !== undefined) {
        return;
      }

      flush();
      ticker = setInterval(() => {
        if (pending) {
          flush();
        } else {
          clearInterval(ticker);
          ticker = undefined;
        }
      }, EVERY_MS);
    };

    source.onerror = () => {
      if (source.readyState === EventSource.CLOSED) {
        bump();
        dispatch({ type: 'failed', runId, phase });
      }
    };

    return () => {
      clearInterval(ticker);
      source.close();
    };
  }, [runId, open, phase, streaming, retry]);
}
