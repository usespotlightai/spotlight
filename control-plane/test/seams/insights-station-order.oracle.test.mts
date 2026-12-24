// Which stations are listed as worth improving, in which order, and what is said of each.
//
//   two signals four times worse, one signal ten times worse  // → the one with two signals first
import { NO_RUNS, type TallyCounts } from '@insights/domain/services/run-tally';
import { stationsWorthImprovingFrom } from '@insights/domain/services/station-ranking';
import { FailureOccurrence } from '@insights/domain/value-objects/failure-occurrence.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, orders, saying, seen } from './histories';

const AT = new Date(Date.UTC(2026, 8, 30));

interface Counts {
  readonly runs: number;
  readonly sentBack?: number;
  readonly failed?: number;
  readonly checksFailed?: number;
  readonly cost?: { readonly amount: number; readonly currency: string };
  readonly mixed?: boolean;
  readonly timedOut?: number;
}

const tallyOf = (counts: Counts): TallyCounts => ({
  ...NO_RUNS,
  runs: counts.runs,
  failed: counts.failed ?? 0,
  timedOut: counts.timedOut ?? 0,
  checksFailed: counts.checksFailed ?? 0,
  checksPassed: counts.runs - (counts.checksFailed ?? 0),
  resolutions: { ...NO_RUNS.resolutions, sentBack: counts.sentBack ?? 0 },
  cost: counts.cost ?? null,
  mixedCurrencies: counts.mixed ?? false,
});

// A tenth of the team's runs goes wrong in each way, and each costs a dollar.
const TEAM = tallyOf({
  runs: 1000,
  sentBack: 100,
  failed: 100,
  checksFailed: 100,
  cost: { amount: 1000, currency: 'USD' },
});
const TEAM_FAILURES = 100;

interface Station {
  readonly now: Counts;
  readonly before?: Counts;
  readonly failures?: { readonly now: number; readonly before: number };
  // What is said of it: each signal, and how many times worse the worst is.
  readonly signals: readonly string[];
  readonly worstBy: number;
}

// From the first to the last, in the order they are listed.
const STATIONS = {
  'three signals': {
    now: { runs: 10, sentBack: 4, failed: 4, checksFailed: 4, timedOut: 2 },
    signals: [
      'sent-back 0.4 against none and 0.1',
      'checks-failed 0.4 against none and 0.1',
      'run-failures 0.4 against none and 0.1',
    ],
    worstBy: 4,
  },
  'one, at most ten times': {
    now: { runs: 5, sentBack: 5 },
    before: { runs: 100, sentBack: 1 },
    signals: ['sent-back 1 against 0.01 and 0.1'],
    worstBy: 10,
  },
  'one, five times, more runs': {
    now: { runs: 20, sentBack: 10 },
    signals: ['sent-back 0.5 against none and 0.1'],
    worstBy: 5,
  },
  'one, five times': {
    now: { runs: 10, sentBack: 5, mixed: true },
    signals: ['sent-back 0.5 against none and 0.1'],
    worstBy: 5,
  },
  'fails its tasks': {
    now: { runs: 40 },
    before: { runs: 10 },
    failures: { now: 16, before: 1 },
    signals: ['task-failures 0.4 against 0.1 and 0.1'],
    worstBy: 4,
  },
  'costs three times as much': {
    now: { runs: 10, cost: { amount: 30, currency: 'USD' } },
    before: { runs: 10, cost: { amount: 1, currency: 'EUR' } },
    signals: ['cost 3 USD against none and 1'],
    worstBy: 3,
  },
  'costs more in euros': {
    now: { runs: 10, cost: { amount: 200, currency: 'EUR' } },
    before: { runs: 10, cost: { amount: 100, currency: 'EUR' }, mixed: true },
    signals: ['cost 20 EUR against 10 and none'],
    worstBy: 2,
  },
  'nothing wrong': { now: { runs: 10 }, signals: [], worstBy: 0 },
  'two runs': { now: { runs: 2, sentBack: 2 }, signals: [], worstBy: 0 },
} as const satisfies Record<string, Station>;

type Name = keyof typeof STATIONS;

const NAMES = [
  'three signals',
  'one, at most ten times',
  'one, five times, more runs',
  'one, five times',
  'fails its tasks',
  'costs three times as much',
  'costs more in euros',
  'nothing wrong',
  'two runs',
] as const satisfies readonly Name[];

const stationOf = (name: Name): Station => STATIONS[name];

const failuresAt = (station: string, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    taskId: `task_${index}`,
    lineId: 'line_1',
    occurrence: FailureOccurrence.of({
      stationId: StationId.of(station),
      runId: null,
      source: 'hook:notify',
      code: 'loop',
      occurrences: 1,
      at: AT,
    }),
  }));

oracleProperty({
  id: 'insights-station-order',
  law: {
    statement:
      'The stations worth improving are listed by how many signals they have, then by how many times worse the worst one is, at most 10, then by their runs. Each signal says what it is compared with, and cost only with spend in the same currency. A station with no signal or fewer than three runs is not listed.',
    authority:
      "insights-overview.response.dto.ts: 'Stations with at least three runs whose signals rose against the period before or trail the team, the most signals first', 'How many times worse its worst signal is than what it is compared with, at most 10', and 'Whether its priced runs, this period or the one before, came in more than one currency, so its cost was not compared'. The order past the number of signals is station-ranking.ts's own.",
    limits:
      'Every run has a price: nothing says whether runs without one count in the cost per run. Not two stations alike in all three.',
  },
  owns: [
    'src/contexts/insights/domain/services/station-ranking.ts#stationsWorthImprovingFrom',
    'src/contexts/insights/domain/services/station-ranking.ts#worseByOf',
    'src/contexts/insights/domain/services/station-ranking.ts#comparable',
    'src/contexts/insights/domain/services/station-ranking.ts#ratesOf',
  ],
  histories: orders(NAMES).filter((names) => names.length <= 4),
  label: (names) => names.join('; ') || 'no stations',
  resolve: (names) => names,
  model: (names) =>
    NAMES.filter(
      (each) => names.includes(each) && STATIONS[each].signals.length > 0,
    ).map((name) => {
      const { now, before, signals, worstBy } = stationOf(name);

      return {
        station: name,
        line: `line of ${name}`,
        runs: now.runs,
        timedOut: now.timedOut ?? 0,
        signals,
        worstBy,
        mixed: (now.mixed ?? false) || (before?.mixed ?? false),
      };
    }),
  driver: noting((names, observe) => {
    const failing = 'fails its tasks';
    const { now, before } = STATIONS[failing].failures;
    const listed = stationsWorthImprovingFrom(
      {
        team: { current: TEAM, previous: NO_RUNS, byDay: new Map() },
        stations: names.map((name) => {
          const station = stationOf(name);

          return {
            lineId: `line of ${name}`,
            stationId: name,
            current: tallyOf(station.now),
            previous: station.before ? tallyOf(station.before) : NO_RUNS,
            byDay: new Map(),
            runFailures: [],
          };
        }),
        failing: [
          ...failuresAt(failing, now),
          ...failuresAt('another station', TEAM_FAILURES - now),
        ],
      },
      [...failuresAt(failing, before), ...failuresAt('another station', 5)],
    );
    const said = (value: number | null) =>
      value === null ? 'none' : String(Number(value.toFixed(6)));

    observe(
      'stations',
      listed.map((each) => ({
        station: each.stationId,
        line: each.lineId,
        runs: each.runs,
        timedOut: each.timedOut,
        signals: each.signals.map((signal) =>
          [
            signal.signal,
            said(signal.now),
            ...(signal.currency === null ? [] : [signal.currency]),
            `against ${said(signal.before)} and ${said(signal.team)}`,
          ].join(' '),
        ),
        worstBy: Number(each.worstBy.toFixed(6)),
        mixed: each.mixedCurrencies,
      })),
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'stations',
      'most signals, then worst, then runs',
      seen(observations, 'stations'),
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
      law: 'most signals, then worst, then runs',
      history: { enumerated: 1 },
      corrupt: saying('stations', 'nothing'),
    },
  ],
});
