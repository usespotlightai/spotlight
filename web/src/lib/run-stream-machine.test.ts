import { describe, expect, it } from 'vitest';

import {
  FAILURE_LIMIT,
  type RunPhase,
  type RunWatch,
  phaseOf,
  RETRY_LIMIT_MS,
  RETRY_MS,
  retryDelayOf,
  type RunStream,
  type RunStreamEvent,
  runStreamMachine,
  streamingOf,
  streamOf,
} from '@/lib/run-stream-machine';

const streaming: RunStream = {
  state: 'streaming',
  runId: 'run_1',
  phase: 'working',
  retry: 2,
  failures: 2,
};
const waiting: RunStream = {
  state: 'waiting',
  runId: 'run_1',
  phase: 'working',
  retry: 2,
  failures: 3,
};
const gone: RunStream = { state: 'gone', runId: 'run_1', phase: 'working' };

const on = (
  type: RunStreamEvent['type'],
  runId = 'run_1',
  phase: RunPhase = 'working',
): RunStreamEvent => ({ type, runId, phase });

describe('runStreamMachine', () => {
  it('starts streaming a run with no failures', () => {
    expect(streamingOf({ runId: 'run_1', phase: 'working' })).toEqual({
      state: 'streaming',
      runId: 'run_1',
      phase: 'working',
      retry: 0,
      failures: 0,
    });
  });

  it('waits once the stream closed for good', () => {
    expect(runStreamMachine(streaming, on('failed'))).toEqual(waiting);
  });

  it('gives up once the stream failed too often without a word', () => {
    expect(
      runStreamMachine(
        { ...streaming, failures: FAILURE_LIMIT - 1 },
        on('failed'),
      ),
    ).toEqual(gone);
  });

  it('forgets its failures once it hears the run', () => {
    expect(runStreamMachine(streaming, on('heard'))).toEqual({
      ...streaming,
      failures: 0,
    });
  });

  it('streams again once the wait is over', () => {
    expect(runStreamMachine(waiting, on('due'))).toEqual({
      state: 'streaming',
      runId: 'run_1',
      phase: 'working',
      retry: 3,
      failures: 3,
    });
  });

  it.each<[RunStream, RunStreamEvent['type']]>([
    [streaming, 'due'],
    [streaming, 'watched'],
    [waiting, 'watched'],
    [{ ...streaming, failures: 0 }, 'heard'],
    [waiting, 'heard'],
    [waiting, 'failed'],
    [gone, 'heard'],
    [gone, 'failed'],
    [gone, 'due'],
  ])('refuses in %j the event %s', (from, type) => {
    expect(runStreamMachine(from, on(type))).toBe(from);
  });

  it('starts over for another run', () => {
    const other: RunWatch = { runId: 'run_2', phase: 'working' };

    expect(runStreamMachine(gone, on('due', 'run_2'))).toEqual(
      streamingOf(other),
    );
    expect(streamOf(waiting, other)).toEqual(streamingOf(other));
    expect(streamOf(waiting, { runId: 'run_1', phase: 'working' })).toBe(
      waiting,
    );
  });

  it('gives a stream that gave up another chance once it is watched again', () => {
    expect(runStreamMachine(gone, on('watched'))).toEqual(
      streamingOf({ runId: 'run_1', phase: 'working' }),
    );
  });

  it('starts over, even once gone, when the run moves to another phase', () => {
    expect(streamOf(gone, { runId: 'run_1', phase: 'queued' })).toEqual(
      streamingOf({ runId: 'run_1', phase: 'queued' }),
    );
  });
});

describe('retryDelayOf', () => {
  it('doubles the wait for each failure, up to the limit', () => {
    expect([1, 2, 3, 10].map(retryDelayOf)).toEqual([
      RETRY_MS,
      RETRY_MS * 2,
      RETRY_MS * 4,
      RETRY_LIMIT_MS,
    ]);
  });
});

describe('phaseOf', () => {
  it('puts a queued run apart from one that works', () => {
    expect(phaseOf('queued')).toBe('queued');
    expect(phaseOf('in-progress')).toBe('working');
    expect(phaseOf('stopping')).toBe('working');
    expect(phaseOf(null)).toBe('working');
  });
});
