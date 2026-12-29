// What a station's runs cost, when it is worth improving for that. Runs without a price say nothing of it.
//
//   4, 4, 4 now; 4, 4, no price, no price before  // → no signal: each priced run cost the same
import { NO_RUNS, type TallyCounts } from '@insights/domain/services/run-tally';
import { stationsWorthImprovingFrom } from '@insights/domain/services/station-ranking';
import { firstOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// What each run cost, or none where its price is not known.
const COSTS = [4, 8, null] as const;

type Costs = readonly (number | null)[];

const pricedOf = (costs: Costs): readonly number[] =>
  costs.flatMap((each) => (each === null ? [] : [each]));

const sumOf = (amounts: readonly number[]): number =>
  amounts.reduce((sum, each) => sum + each, 0);

const tallyOf = (costs: Costs): TallyCounts => {
  const priced = pricedOf(costs);

  return {
    ...NO_RUNS,
    runs: costs.length,
    unpriced: costs.length - priced.length,
    cost: priced.length > 0 ? { amount: sumOf(priced), currency: 'USD' } : null,
  };
};

const windowOf = (current: Costs, previous: Costs) => ({
  current: tallyOf(current),
  previous: tallyOf(previous),
  byDay: new Map<string, TallyCounts>(),
});

const perPricedRun = (costs: Costs): number | null => {
  const priced = pricedOf(costs);

  return priced.length > 0 ? sumOf(priced) / priced.length : null;
};

// Exactly a quarter more is not over it, however its thirds round.
const isWorse = (now: number, than: number | null): than is number =>
  than !== null && now - than * 1.25 > 1e-6;

// The same runs in another order cost the same.
const inOrder = (costs: Costs): boolean =>
  costs.every(
    (each, index) => index === 0 || (costs[index - 1] ?? 99) <= (each ?? 99),
  );

const OTHERS: readonly Costs[] = sequences(COSTS, 3).filter(inOrder);

const rounded = (amount: number): number => Math.round(amount * 1000) / 1000;

oracleProperty({
  id: 'insights-ranking-costs',
  law: {
    statement:
      'A station’s cost per run, now, before and for its team, is what its priced runs cost over how many of them there are. It is worth improving for it when that is over a quarter more than before or than the team’s. With fewer than three priced runs now, its cost says nothing.',
    authority:
      'Decided on 2026-12-23: cost per run is priced spend over priced runs, for the station now, the station before and the team, with no cost signal under three priced runs now. station-measures.ts and agent-config-comparison.ts divide by priced runs too.',
    limits: 'One station and one currency. Not its other signals.',
  },
  owns: [
    'src/contexts/insights/domain/services/station-ranking.ts#stationsWorthImprovingFrom',
    'src/contexts/insights/domain/services/station-ranking.ts#ratesOf',
  ],
  histories: sequences(COSTS, 5)
    .filter(inOrder)
    .flatMap((now) =>
      OTHERS.flatMap((before) => OTHERS.map((team) => ({ now, before, team }))),
    ),
  label: ({ now, before, team }) =>
    [now, before, team]
      .map((costs) => costs.map((each) => each ?? 'no price').join(', '))
      .map((costs) => costs || 'no runs')
      .join(' | '),
  resolve: (history) => history,
  model: ({ now, before, team }) => {
    const cost = perPricedRun(now);
    const was = perPricedRun(before);
    const teams = perPricedRun(team);

    if (cost === null || pricedOf(now).length < 3) {
      return null;
    }

    const rose = isWorse(cost, was);
    const trails = isWorse(cost, teams);

    return rose || trails
      ? {
          now: rounded(cost),
          before: was === null ? null : rounded(was),
          team: teams === null ? null : rounded(teams),
          rose,
          trails,
        }
      : null;
  },
  driver: noting(({ now, before, team }, observe) => {
    const station = firstOf(
      stationsWorthImprovingFrom(
        {
          team: windowOf(team, []),
          stations: [
            {
              lineId: 'line_1',
              stationId: 'station_1',
              ...windowOf(now, before),
              runFailures: [],
            },
          ],
          failing: [],
        },
        [],
      ),
    );
    const signal = station?.signals.find((each) => each.signal === 'cost');

    observe(
      'cost',
      signal
        ? {
            now: rounded(signal.now),
            before: signal.before === null ? null : rounded(signal.before),
            team: signal.team === null ? null : rounded(signal.team),
            rose: signal.rose,
            trails: signal.trails,
          }
        : null,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'cost',
      'only priced runs count',
      seen(observations, 'cost'),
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
      name: 'a cost is told',
      law: 'only priced runs count',
      history: { enumerated: 1 },
      corrupt: saying('cost', 'something'),
    },
  ],
});
