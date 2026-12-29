// The harness of a run and the tools that Spotlight meters each say what they cost. What is the run worth in dollars?
//
//   harness $0.30, no metered calls    // → $0.30
//   harness $0.30, metered calls at $0.20    // → $0.50
//   harness €1, no metered calls    // → $0 known, and a part has no price
//   harness $0.30, metered calls without a price    // → $0.30 known, and a part has no price
import { RunPrice } from '@agents/domain/value-objects/run-price.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import type { Cost } from './agent-work-in-memory';
import { noting, saying, seen } from './histories';

// In millionths, as a model must not round.
const AMOUNTS = [0, 1, 200_000, 300_000, 1_200_000, 40_000_001];

interface Part {
  readonly micros: number;
  readonly currency: 'USD' | 'EUR';
}

const PARTS: readonly (Part | null)[] = [
  null,
  ...(['USD', 'EUR'] as const).flatMap((currency) =>
    AMOUNTS.map((micros) => ({ micros, currency })),
  ),
];

interface History {
  readonly harness: Part | null;
  readonly calls: number;
  readonly metered: Part | null;
}

const HISTORIES: readonly History[] = PARTS.flatMap((harness) => [
  { harness, calls: 0, metered: null },
  ...[1, 3].flatMap((calls) =>
    PARTS.map((metered) => ({ harness, calls, metered })),
  ),
]);

const named = (part: Part | null): string =>
  part ? `${part.micros / 1_000_000} ${part.currency}` : 'no price';

const costOf = (part: Part | null): Cost | null =>
  part && { amount: part.micros / 1_000_000, currency: part.currency };

const dollarsIn = (part: Part | null): number =>
  part?.currency === 'USD' ? part.micros : 0;

oracleProperty({
  id: 'agent-run-price',
  law: {
    statement:
      'A run is worth what its harness and its metered tools cost in US dollars together. Its price is complete when the harness and, where it made metered calls, those too have a price in US dollars. What costs another currency or has no price counts as unknown, never as free.',
    authority:
      "RunPrice: 'What a run cost in US dollars, as far as Spotlight knows', 'False when a part of it has no known price in US dollars.'",
    limits:
      'Amounts are kept to a millionth of a dollar. Two parts that both cost the same other currency are unknown too, as nothing is converted.',
  },
  owns: [
    'src/contexts/agents/domain/value-objects/run-price.vo.ts#RunPrice.of',
  ],
  histories: HISTORIES,
  label: ({ harness, calls, metered }) =>
    `harness ${named(harness)}, ${calls} metered calls${calls > 0 ? ` at ${named(metered)}` : ''}`,
  resolve: (history: History) => history,
  model: ({ harness, calls, metered }) => ({
    micros: dollarsIn(harness) + dollarsIn(metered),
    complete:
      harness?.currency === 'USD' &&
      (calls === 0 || metered?.currency === 'USD'),
  }),
  driver: noting(({ harness, calls, metered }, observe) => {
    const { dollars, complete } = RunPrice.of(costOf(harness), {
      calls,
      cost: costOf(metered),
    });

    observe('price', { micros: Math.round(dollars * 1_000_000), complete });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'price',
      'it is worth all that has a price in dollars',
      seen(observations, 'price'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'an unknown price is free',
      law: 'it is worth all that has a price in dollars',
      history: { enumerated: 0 },
      corrupt: saying('price', { micros: 0, complete: true }),
    },
  ],
});
