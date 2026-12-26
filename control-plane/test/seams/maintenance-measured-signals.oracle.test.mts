// Whether one run shows a pattern of cost or of a full context window, from what the run measured. A search compares its candidates on this.
//
//   it cost the bar of the pattern or more                          // → it shows
//   a replay cost clearly less than the live config on that task    // → it does not show, whatever the bar
//   the costs are in two currencies                                 // → nothing to tell
//   it overflowed its window                                        // → it shows, whatever was read last
import {
  referenceCostOf,
  type RunContextReading,
  showsSignal,
} from '@maintenance/domain/services/pattern-signal';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What a run measured ----

type Cost = readonly [amount: number, currency: 'USD' | 'EUR'] | null;

interface Costly {
  readonly about: 'cost';
  readonly cost: Cost;
  // How many times its usual cost the pattern was found at; not kept by older patterns, which were found at twice.
  readonly times: number | null;
  // What the live config cost on the same task, for a replay; null for a live run.
  readonly against: readonly Cost[] | null;
}

interface Full {
  readonly about: 'context';
  readonly reading: RunContextReading | null;
}

type History = Costly | Full;

const COSTS: readonly Cost[] = [
  null,
  [10, 'EUR'],
  [0, 'USD'],
  [5, 'USD'],
  [7, 'USD'],
  [8, 'USD'],
  [10, 'USD'],
  [15, 'USD'],
  [30, 'USD'],
];

const LIVE_COSTS: readonly Cost[] = [
  null,
  [0, 'USD'],
  [10, 'USD'],
  [20, 'USD'],
  [10, 'EUR'],
];

const HISTORIES: readonly History[] = [
  ...COSTS.flatMap((cost) =>
    [null, 1, 2, 4].flatMap((times) =>
      [null, ...sequences(LIVE_COSTS, 3)].map((against) => ({
        about: 'cost' as const,
        cost,
        times,
        against,
      })),
    ),
  ),
  { about: 'context', reading: null },
  ...[null, 0, 49, 50, 51, 100].flatMap((tokens) =>
    [null, 0, 100].flatMap((window) =>
      [false, true].map((overflowed) => ({
        about: 'context' as const,
        reading: { tokens, window, overflowed },
      })),
    ),
  ),
];

// ---- The model ----

const BAR_USD = 10;

const HALF_FULL = 0.5;

const costlyIn = ({ cost, times, against }: Costly): boolean | null => {
  if (cost === null || cost[1] !== 'USD') {
    return null;
  }

  const [amount] = cost;

  if (against === null) {
    return amount >= BAR_USD;
  }

  const priced = against.filter((each) => each !== null);
  const dollars = priced.filter((each) => each[1] === 'USD');

  if (dollars.length === 0 || dollars.length < priced.length) {
    return null;
  }

  const live = dollars.reduce((sum, [each]) => sum + each, 0) / dollars.length;

  // It must get half of the way back to the usual cost, on a scale of ratios: the square of the saving is the whole excess.
  return live === 0 ? null : amount * amount * (times ?? 2) > live * live;
};

const expectedOf = (history: History): boolean | null => {
  if (history.about === 'cost') {
    return costlyIn(history);
  }

  const { reading } = history;

  if (reading === null) {
    return null;
  }

  if (reading.overflowed) {
    return true;
  }

  return reading.tokens === null ||
    reading.window === null ||
    reading.window === 0
    ? null
    : reading.tokens >= reading.window * HALF_FULL;
};

// ---- The driver ----

const RUN = {
  runId: RunId.of('run_1'),
  taskId: TaskId.of('task_1'),
  beganAt: new Date('2026-12-01T10:00:00.000Z'),
};

const spent = (cost: Cost) => cost && { amount: cost[0], currency: cost[1] };

const shown = (history: History): boolean | null =>
  history.about === 'cost'
    ? showsSignal(
        {
          mode: 'cost-outlier',
          amount: BAR_USD,
          currency: 'USD',
          ...(history.times === null ? {} : { times: history.times }),
        },
        {
          run: RUN,
          digests: [],
          context: null,
          cost: spent(history.cost),
          ...(history.against === null
            ? {}
            : { reference: referenceCostOf(history.against.map(spent)) }),
        },
      )
    : showsSignal(
        { mode: 'context-pressure', share: HALF_FULL },
        { run: RUN, digests: [], context: history.reading, cost: null },
      );

const costText = (cost: Cost): string => cost?.join(' ') ?? 'unknown';

oracleProperty({
  id: 'maintenance-measured-signals',
  law: {
    statement:
      'A live run shows a pattern of cost when it costs the bar of the pattern or more. A replay is held to what the live config cost on the same task instead: it shows the pattern until it won back half of the excess that the pattern was found at, on a scale of ratios. Of several runs of the live config on that task, the average of those with a price counts. A run shows a pattern of a full context window when it overflowed, or used that share of its window. Without a price in the same currency, without a price of the live config above zero and in one currency to compare with, or without a reading of the window, the run tells nothing.',
    authority:
      "pattern-signal.spec.ts: 'measures context, setup and cost against the bar of the signal', 'holds a replay compared with the live config’s replay of its task to a share of that run’s cost, not the bar live runs set', 'tells nothing from a run it cannot read, nor a judged claim from the journal' and 'counts an overflowed run as full, and a run that changed nothing as no rediscovery evidence'.",
    limits:
      'At most three runs of the live config on the task. The patterns that Spotlight reads from the journal of a run are in pattern-signal.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/pattern-signal.ts#referenceCostOf',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#costShows',
    'src/contexts/maintenance/domain/services/pattern-signal.ts#contextShows',
  ],
  histories: HISTORIES,
  label: (history) =>
    history.about === 'cost'
      ? `the run cost ${costText(history.cost)}; the pattern was found at ${history.times ?? 'an unknown number of'} times; ${history.against === null ? 'a live run' : `the live config cost ${history.against.map(costText).join(', ') || 'nothing known'}`}`
      : `the window: ${JSON.stringify(history.reading)}`,
  model: expectedOf,
  driver: noting((history, observe) => {
    observe('shows', shown(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shows',
      'whether what the run measured shows the pattern',
      seen(observations, 'shows'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'a run without a price is cheap',
      law: 'whether what the run measured shows the pattern',
      history: { enumerated: 0 },
      corrupt: saying('shows', false),
    },
  ],
});
