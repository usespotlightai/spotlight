// Traces laid out over a stretch of time.
//
//   30m: traces 29 and 1 minutes ago  // → one in the first bucket, one in the last
import { traceVolumeOf } from '@insights/domain/services/trace-volume';
import {
  TRACE_RANGES,
  TraceRange,
} from '@insights/domain/value-objects/trace-range.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const NOW = new Date(Date.UTC(2026, 8, 30, 12, 7));
// Where each trace is, in shares of the stretch, some outside it.
const PLACES = [-0.5, 0, 0.01, 0.5, 0.999, 1.5] as const;

oracleProperty({
  id: 'insights-trace-volumes',
  law: {
    statement:
      'The buckets cover the whole stretch without a gap, and each trace and its errors is in one of them: the one its moment falls in, or the nearest for a trace outside the stretch.',
    authority:
      "trace-volume.spec.ts: 'draws the whole stretch even where nothing ran', 'lays the traces where they fall in the window, not end to end', 'adds up every error in the stretch', and 'keeps a trace from outside the window at the near end'.",
    limits: 'At most three traces.',
  },
  owns: [
    'src/contexts/insights/domain/services/trace-volume.ts#traceVolumeOf',
    'src/contexts/insights/domain/value-objects/trace-range.vo.ts#TraceRange.of',
  ],
  histories: TRACE_RANGES.flatMap((name) =>
    sequences(PLACES, 3).map((places) => ({ name, places })),
  ),
  label: ({ name, places }) => `${name}: ${places.join(', ') || 'no traces'}`,
  resolve: (history) => history,
  model: ({ places }) => ({
    covers: true,
    misplaced: 0,
    traces: places.length,
    errors: places.reduce((sum: number, _, index) => sum + index + 1, 0),
  }),
  driver: noting(({ name, places }, observe) => {
    const range = TraceRange.of(name, NOW);
    const [from, to] = [range.from.getTime(), range.to.getTime()];
    const traces = places.map((place, index) => ({
      at: new Date(from + place * (to - from)),
      errors: index + 1,
    }));
    const buckets = traceVolumeOf(traces, range);
    const ends = buckets.map((each) => each.to.getTime());
    const starts = buckets.map((each) => each.from.getTime());

    observe('volume', {
      covers:
        starts[0] === from &&
        starts.slice(1).every((each, index) => each === ends[index]) &&
        (ends[ends.length - 1] ?? 0) >= to &&
        (starts[starts.length - 1] ?? to) < to,
      // A trace alone is in the bucket that holds its moment, moved into the stretch.
      misplaced: traces.filter((trace) => {
        const inside = Math.min(Math.max(trace.at.getTime(), from), to - 1);
        const alone = traceVolumeOf([trace], range).find(
          (each) => each.count > 0,
        );

        return !(
          alone &&
          alone.from.getTime() <= inside &&
          inside < alone.to.getTime()
        );
      }).length,
      traces: buckets.reduce((sum, each) => sum + each.count, 0),
      errors: buckets.reduce((sum, each) => sum + each.errors, 0),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'volume',
      'each trace in its bucket',
      seen(observations, 'volume'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each trace in its bucket',
      history: { enumerated: 1 },
      corrupt: saying('volume', 'nothing'),
    },
  ],
});
