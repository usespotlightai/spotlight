import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useRunStream } from '@/hooks/api/useRunStream';
import type { Progress } from '@/lib/run';
import {
  FAILURE_LIMIT,
  RETRY_LIMIT_MS,
  RETRY_MS,
} from '@/lib/run-stream-machine';

const opened: string[] = [];
const streams: Stream[] = [];
const closed: string[] = [];

class Stream {
  static readonly CLOSED = 2;
  onmessage: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = 1;
  readonly url: string;

  constructor(url: string) {
    this.url = url;
    opened.push(url);
    streams.push(this);
  }

  close() {
    closed.push(this.url);
  }
}

describe('useRunStream', () => {
  beforeEach(() => {
    opened.length = 0;
    streams.length = 0;
    closed.length = 0;
    vi.stubGlobal('EventSource', Stream);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('opens the stream again once a queued run is in progress', () => {
    const { rerender } = renderHook(
      ({ progress }: { progress: Progress | null }) =>
        useRunStream('run_1', true, progress, () => {}),
      { initialProps: { progress: 'queued' } },
    );

    rerender({ progress: 'in-progress' });

    expect(opened).toEqual([
      '/api/runs/run_1/stream',
      '/api/runs/run_1/stream',
    ]);
    expect(closed).toEqual(['/api/runs/run_1/stream']);
  });

  it('keeps the stream open when a working run starts to stop', () => {
    const { rerender } = renderHook(
      ({ progress }: { progress: Progress | null }) =>
        useRunStream('run_1', true, progress, () => {}),
      { initialProps: { progress: 'in-progress' } },
    );

    rerender({ progress: 'stopping' });

    expect(opened).toEqual(['/api/runs/run_1/stream']);
    expect(closed).toEqual([]);
  });

  it('refreshes and opens the stream again after it closed for good', () => {
    vi.useFakeTimers();
    const bump = vi.fn();
    renderHook(() => useRunStream('run_1', true, 'in-progress', bump));
    const [first] = streams;

    act(() => {
      first.readyState = Stream.CLOSED;
      first.onerror?.();
    });

    expect(bump).toHaveBeenCalledOnce();
    expect(closed).toEqual(['/api/runs/run_1/stream']);

    act(() => {
      vi.advanceTimersByTime(RETRY_MS);
    });

    expect(opened).toHaveLength(2);
    vi.useRealTimers();
  });

  it('stops opening the stream once it failed too often without a word', () => {
    vi.useFakeTimers();
    renderHook(() => useRunStream('run_1', true, 'in-progress', () => {}));

    for (let failure = 0; failure < FAILURE_LIMIT; failure += 1) {
      const latest = streams.at(-1);
      act(() => {
        if (latest) {
          latest.readyState = Stream.CLOSED;
          latest.onerror?.();
        }
      });
      act(() => {
        vi.advanceTimersByTime(RETRY_LIMIT_MS);
      });
    }

    expect(opened).toHaveLength(FAILURE_LIMIT);
    vi.useRealTimers();
  });

  it('leaves a stream that is only reconnecting to the browser', () => {
    const bump = vi.fn();
    renderHook(() => useRunStream('run_1', true, 'in-progress', bump));

    act(() => streams[0].onerror?.());

    expect(bump).not.toHaveBeenCalled();
    expect(closed).toEqual([]);
  });

  it('opens no stream while it is closed', () => {
    renderHook(() => useRunStream('run_1', false, null, () => {}));

    expect(opened).toEqual([]);
  });
});
