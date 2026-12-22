// Which stations are worth improving, by the share of their runs that was sent back.
//
//   3 of 10 now, 1 of 10 before, 3 of 10 for the team  // → it rose, and does not trail
import { NO_RUNS, type TallyCounts } from '@insights/domain/services/run-tally';
import { stationsWorthImprovingFrom } from '@insights/domain/services/station-ranking';
import { firstOf } from '@shared-kernel/domain/item-at';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen } from './histories';

const sentBack = (count: number, runs: number): TallyCounts => ({
  ...NO_RUNS,
  runs,
  resolutions: { ...NO_RUNS.resolutions, sentBack: count },
});

// Of each hundred runs. Every pair is far from the line or on it.
const SHARES = [0, 1, 4, 5, 6, 20, 24, 25, 26, 40, 50] as const;
// A station of a hundred runs, and the smallest ones.
const STATIONS = [
  ...SHARES.map((now) => ({ runs: 100, now })),
  ...[2, 3].flatMap((runs) => [0, 100].map((now) => ({ runs, now }))),
];

const windowOf = (current: TallyCounts, previous: TallyCounts) => ({
  current,
  previous,
  byDay: new Map<string, TallyCounts>(),
});

// In hundredths, 25% worse and 5 points worse.
const lineOf = (than: number): number => Math.max(than * 1.25, than + 5);
const isWorse = (now: number, than: number | null): than is number =>
  than !== null && now > than * 1.25 && now >= lineOf(than);

oracleProperty({
  id: 'insights-stations-worth-improving',
  law: {
    statement:
      'A station with at least three runs is worth improving when its share sent back rose against the period before, or trails the team’s, by a quarter and at least 5 points. It says which, and the lower of the lines it crossed.',
    authority:
      'insights-overview.response.dto.ts, which the API documents: stations with at least three runs whose signals rose against the period before or trail the team; the line it crossed to be flagged is the lower of the period before and the team, each made 25% worse and, for a share, at least 5 points worse.',
    limits:
      'One station and one signal. Not cost per run: nothing says whether runs without a price count in it.',
  },
  owns: [
    'src/contexts/insights/domain/services/station-ranking.ts#stationsWorthImprovingFrom',
    'src/contexts/insights/domain/services/station-ranking.ts#worse',
    'src/contexts/insights/domain/services/station-ranking.ts#worseLineOf',
  ],
  histories: STATIONS.flatMap(({ runs, now }) =>
    [null, ...SHARES].flatMap((before) =>
      SHARES.map((team) => ({ runs, now, before, team })),
    ),
  ),
  label: ({ runs, now, before, team }) =>
    `${now}% of ${runs} runs, ${before ?? 'no runs'} before, team ${team}`,
  resolve: (history) => history,
  model: ({ runs, now, before, team }) => {
    const rose = isWorse(now, before);
    const trails = isWorse(now, team);
    const lines = [...(rose ? [before] : []), ...(trails ? [team] : [])].map(
      lineOf,
    );

    return runs < 3 || lines.length === 0
      ? null
      : { rose, trails, above: Math.round(Math.min(...lines) * 100) };
  },
  driver: noting(({ runs, now, before, team }, observe) => {
    const station = firstOf(
      stationsWorthImprovingFrom(
        {
          team: windowOf(sentBack(team, 100), NO_RUNS),
          stations: [
            {
              lineId: 'line_1',
              stationId: 'station_1',
              ...windowOf(
                sentBack((now * runs) / 100, runs),
                before === null ? NO_RUNS : sentBack(before, 100),
              ),
              runFailures: [],
            },
          ],
          failing: [],
        },
        [],
      ),
    );
    const signal = station?.signals.find((each) => each.signal === 'sent-back');

    observe(
      'signal',
      signal
        ? {
            rose: signal.rose,
            trails: signal.trails,
            above: Math.round(signal.flaggedAbove * 10_000),
          }
        : null,
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'signal',
      'a quarter and 5 points worse',
      seen(observations, 'signal'),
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
      law: 'a quarter and 5 points worse',
      history: { enumerated: 1 },
      corrupt: saying('signal', 'nothing'),
    },
  ],
});
