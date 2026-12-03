import type { Progress } from '@/lib/run';

export const RETRY_MS = 1_000;
export const RETRY_LIMIT_MS = 30_000;
export const FAILURE_LIMIT = 5;

export type RunStream =
  | {
      readonly state: 'streaming';
      readonly runId: string;
      readonly phase: RunPhase;
      readonly retry: number;
      readonly failures: number;
    }
  | {
      readonly state: 'waiting';
      readonly runId: string;
      readonly phase: RunPhase;
      readonly retry: number;
      readonly failures: number;
    }
  | {
      readonly state: 'gone';
      readonly runId: string;
      readonly phase: RunPhase;
    };

export type RunPhase = 'queued' | 'working';

export type RunWatch = { readonly runId: string; readonly phase: RunPhase };

export type RunStreamEvent = RunWatch & {
  readonly type: 'watched' | 'heard' | 'failed' | 'due';
};

export const streamingOf = ({ runId, phase }: RunWatch): RunStream => ({
  state: 'streaming',
  runId,
  phase,
  retry: 0,
  failures: 0,
});

export const streamOf = (stream: RunStream, watch: RunWatch): RunStream =>
  stream.runId === watch.runId && stream.phase === watch.phase
    ? stream
    : streamingOf(watch);

export const retryDelayOf = (failures: number): number =>
  Math.min(RETRY_MS * 2 ** Math.max(failures - 1, 0), RETRY_LIMIT_MS);

export const runStreamMachine = (
  stream: RunStream,
  event: RunStreamEvent,
): RunStream => {
  const current = streamOf(stream, event);

  if (event.type === 'watched') {
    return current.state === 'gone' ? streamingOf(event) : current;
  }

  switch (current.state) {
    case 'streaming':
      if (event.type === 'failed') {
        return current.failures + 1 >= FAILURE_LIMIT
          ? { state: 'gone', runId: current.runId, phase: current.phase }
          : {
              state: 'waiting',
              runId: current.runId,
              phase: current.phase,
              retry: current.retry,
              failures: current.failures + 1,
            };
      }
      return event.type === 'heard' && current.failures > 0
        ? { ...current, failures: 0 }
        : current;
    case 'waiting':
      return event.type === 'due'
        ? {
            state: 'streaming',
            runId: current.runId,
            phase: current.phase,
            retry: current.retry + 1,
            failures: current.failures,
          }
        : current;
    case 'gone':
      return current;
  }
};

export const phaseOf = (progress: Progress | null): RunPhase =>
  progress === 'queued' ? 'queued' : 'working';
